"""Reuse Stability's MLX CLI, with local cross-attention routing."""
import json
import math
import os
import re
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
RUNTIME = Path(os.environ.get("SA3_MLX_RUNTIME", Path.home() / "development/sa3-looper/.local-runtime/mlx"))
sys.path[:0] = [str(RUNTIME / "scripts"), str(RUNTIME), str(RUNTIME.parent / "python-deps")]

import mlx.core as mx
import numpy as np
import sa3_mlx
from models.defs import dit_mlx_medium as dit

ROUTES = {
    "full_recipe": {
        "rhythm": range(9, 12),
        "instruments": range(11, 14),
        "harmony": range(12, 15),
        "mood": range(12, 15),
        "era": range(15, 18),
        "texture": range(20, 23),
    },
    "instruments": {"instruments": range(11, 14)},
    "proposed": {"rhythm": range(9, 12), "harmony_mood": range(12, 15), "texture": range(20, 23)},
    "swapped": {"rhythm": range(20, 23), "harmony_mood": range(9, 12), "texture": range(12, 15)},
}

def local_weight(relative):
    existing = RUNTIME / relative
    path = existing if existing.exists() else ROOT / "data" / existing.name
    if not path.exists():
        raise FileNotFoundError(f"Local model weights are missing: {path.name}")
    return path

def install_route(prompt, cues, routing, strength):
    masks = {}
    original_encode = sa3_mlx.T5Gemma.encode
    original_load = sa3_mlx.load_dit
    original_attention = dit.DifferentialCrossAttention.__call__
    by_module = {}

    def encode(encoder, texts, max_len=256):
        if texts == [prompt]:
            offsets = encoder.tokenizer.EncodeAsOffsetMapping(prompt)["offsets"]
            bias_by_block = {}
            for facet, layers in ROUTES[routing].items():
                for phrase in cues.get(facet, []):
                    match = re.search(re.escape(phrase), prompt, flags=re.IGNORECASE)
                    if match is None:
                        raise ValueError(f"{facet} cue is absent from the prompt: {phrase!r}")
                    start, end = match.span()
                    tokens = [i for i, (begin, stop) in enumerate(offsets) if stop > start and begin < end]
                    if not tokens or max(tokens) >= max_len:
                        raise ValueError(f"{facet} cue exceeds the model's text window.")
                    for layer in layers:
                        if layer not in bias_by_block:
                            bias_by_block[layer] = np.zeros(max_len + 1, dtype=np.float32)
                        bias_by_block[layer][tokens] = math.log(strength)
                    print(f"Boost {phrase!r}: tokens {tokens}, blocks {list(layers)}, odds ×{strength}.")
            for layer, bias in bias_by_block.items():
                masks[layer] = mx.array(bias).reshape(1, 1, 1, -1)
        return original_encode(encoder, texts, max_len)

    def load(*args, **kwargs):
        model, path = original_load(*args, **kwargs)
        for block, mask in masks.items():
            by_module[id(model.transformer.layers[block].cross_attn)] = mask
        return model, path

    def attention(module, x, context):
        mask = by_module.get(id(module))
        if mask is None:
            return original_attention(module, x, context)
        batch, query_length, _ = x.shape
        heads, width = dit.NUM_HEADS, dit.HEAD_DIM

        def split_heads(array):
            return array.reshape(batch, -1, heads, width).transpose(0, 2, 1, 3)

        q1, q2 = (module.q_norm(split_heads(q)) for q in mx.split(module.to_q(x), 2, axis=-1))
        k1, k2, value = (split_heads(k) for k in mx.split(module.to_kv(context), 3, axis=-1))
        bias = mask.astype(q1.dtype)
        main = mx.fast.scaled_dot_product_attention(q1, module.k_norm(k1), value, scale=module.scale, mask=bias)
        diff = mx.fast.scaled_dot_product_attention(q2, module.k_norm(k2), value, scale=module.scale, mask=bias)
        return module.to_out((main - diff).transpose(0, 2, 1, 3).reshape(batch, query_length, dit.EMBED_DIM))

    sa3_mlx.T5Gemma.encode = encode
    sa3_mlx.load_dit = load
    dit.DifferentialCrossAttention.__call__ = attention

def install_instrument_activation(prompt, reference_prompt, strength):
    """Add an online trumpet-vs-reference direction at selected cross-attention outputs."""
    original_encode = sa3_mlx.T5Gemma.encode
    original_pad = sa3_mlx.apply_prompt_padding
    original_dit = dit.DiT.__call__
    original_attention = dit.DifferentialCrossAttention.__call__
    layers = ROUTES["instruments"]["instruments"]
    contrast = {}
    module_to_layer = {}
    directions = {}
    captures = {}
    mode = "capture"

    def encode(encoder, texts, max_len=256):
        if texts == [prompt]:
            contrast["encoded"] = original_encode(encoder, [prompt, reference_prompt], max_len)
        return original_encode(encoder, texts, max_len)

    def pad(embeddings, mask, padding_embedding):
        if "encoded" in contrast:
            embeddings_pair, mask_pair = contrast.pop("encoded")
            contrast["padded"] = original_pad(embeddings_pair.astype(embeddings.dtype), mask_pair, padding_embedding)
            mx.eval(contrast["padded"])
        return original_pad(embeddings, mask, padding_embedding)

    def attention(module, x, context):
        output = original_attention(module, x, context)
        layer = module_to_layer.get(id(module))
        if layer is None:
            return output
        if mode == "capture":
            mean = output[:, dit.NUM_MEMORY_TOKENS:, :].astype(mx.float32).mean(axis=1, keepdims=True)
            captures[layer] = mean[0:1] - mean[1:2]
            return output
        return output + (directions[layer] * strength).astype(output.dtype)

    def forward(model, x, t, condition, global_condition, local_add_cond=None):
        nonlocal mode
        if not module_to_layer:
            module_to_layer.update({id(model.transformer.layers[i].cross_attn): i for i in layers})
        duration = mx.repeat(condition[:, -1:, :], 2, axis=0)
        paired_condition = mx.concatenate([contrast["padded"], duration], axis=1)
        paired_local = None if local_add_cond is None else mx.repeat(local_add_cond, 2, axis=0)
        captures.clear()
        mode = "capture"
        original_dit(model, mx.repeat(x, 2, axis=0), mx.repeat(t, 2, axis=0),
                     paired_condition, mx.repeat(global_condition, 2, axis=0), paired_local)
        directions.update(captures)
        mx.eval(*directions.values())
        levels = {i: round(float(mx.sqrt(mx.mean(v ** 2)).item()), 5) for i, v in directions.items()}
        print(f"Activation delta RMS by block: {levels}")
        mode = "apply"
        return original_dit(model, x, t, condition, global_condition, local_add_cond)

    sa3_mlx.T5Gemma.encode = encode
    sa3_mlx.apply_prompt_padding = pad
    dit.DifferentialCrossAttention.__call__ = attention
    dit.DiT.__call__ = forward


def main():
    source, output, route = sys.argv[1:]
    recipe = json.loads(Path(source).read_text())
    prompt = recipe["prompt"]
    sa3_mlx.ensure_local = local_weight
    sa3_mlx.is_present = lambda relative: bool(local_weight(relative))
    if route in ROUTES:
        install_route(prompt, recipe["cues"], route, recipe["strength"])
    elif route == "instrument_activation":
        install_instrument_activation(prompt, recipe["reference_prompt"], recipe["activation_strength"])
    sys.argv = ["sa3_mlx", "--prompt", prompt, "--dit", "medium", "--decoder", "same-l",
                "--seconds", "20", "--steps", "8", "--cfg", "1", "--seed",
                str(recipe["seed"]), "--out", output]
    sa3_mlx.main()

if __name__ == "__main__":
    main()
