"""Run a single parent or composable offspring on the tested Medium sampler."""
import contextlib
import inspect
import math
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import textwrap

import mlx.core as mx
import numpy as np
from models.defs import dit_mlx_medium as medium
from models.defs.sa3_pipeline import (
    apply_prompt_padding, build_pingpong_schedule, load_conditioner_from_npz,
    patched_decode, sample_flow_pingpong,
)
from models.defs.t5gemma_mlx import T5Gemma
from scripts import sa3_mlx as runtime

ROOT = Path(os.environ.get("ATLAS_MODEL_ROOT") or
            os.environ.get("ATLAS_REMOTE_MODEL_DIR", "/workspace/sa3/genre_harmony_medium"))
DTYPE = mx.float16
SECONDS = 20


@contextlib.contextmanager
def route_attention(model, tokenizer, prompt, routing):
    """Apply additive logit biases to both branches of Medium cross-attention."""
    if routing is None:
        yield
        return
    offsets = tokenizer.EncodeAsOffsetMapping(prompt)["offsets"]
    biases = {}
    for facet, cue in routing["cues"].items():
        for phrase in cue["phrases"]:
            spans = [match.span() for match in re.finditer(re.escape(phrase), prompt, re.IGNORECASE)]
            occurrences = [
                [i for i, (begin, end) in enumerate(offsets) if begin < stop and end > start]
                for start, stop in spans
            ]
            tokens = sorted({i for occurrence in occurrences if occurrence and occurrence[-1] < 256
                             for i in occurrence})
            if not tokens:
                raise ValueError(f"Steering phrase is outside the text window: {phrase}")
            for block in cue["blocks"]:
                bias = biases.setdefault(block, np.zeros(257, dtype=np.float32))
                bias[tokens] = math.log(routing["odds"])
            print(f"{facet}: {phrase!r} → blocks {cue['blocks']}, text tokens {tokens}", flush=True)

    original = medium.DifferentialCrossAttention.__call__
    source = textwrap.dedent(inspect.getsource(original))
    if source.count("scale=self.scale)") != 2:
        raise RuntimeError("Unexpected Medium attention implementation.")
    patched = compile(
        source.replace("scale=self.scale)", "scale=self.scale, mask=layer_bias.astype(q.dtype))"),
        "<parent cross-attention steering>", "exec",
    )
    implementations = {}
    counts = {block: 0 for block in biases}
    for block, bias in biases.items():
        namespace = {**vars(medium), "layer_bias": mx.array(bias).reshape(1, 1, 1, -1)}
        exec(patched, namespace)
        module = model.transformer.layers[block].cross_attn
        implementations[id(module)] = (block, namespace["__call__"])

    def attend(module, x, context):
        implementation = implementations.get(id(module))
        if implementation is None:
            return original(module, x, context)
        block, masked_attention = implementation
        counts[block] += 1
        return masked_attention(module, x, context)

    medium.DifferentialCrossAttention.__call__ = attend
    try:
        yield
    finally:
        medium.DifferentialCrossAttention.__call__ = original
    if any(count != 8 for count in counts.values()):
        raise RuntimeError(f"Expected layer steering at all eight steps, got {counts}.")
    print(f"Layer steering calls by block: {counts}", flush=True)


def generate(recipe, output):
    is_cross = recipe["kind"] == "cross"
    prompts = ["", *recipe["prompts"]] if is_cross else recipe["prompts"]
    slots = math.ceil(SECONDS * runtime.SAMPLE_RATE / runtime.SAMPLES_PER_LATENT)

    def checkpoint(relative, *_args, **_kwargs):
        path = Path(relative)
        local_data = os.environ.get("ATLAS_LOCAL_MODEL_DATA")
        if local_data:
            original = ROOT / path
            if original.is_file() and original.stat().st_size:
                return original
            fallback = Path(local_data) / path.name
            if fallback.is_file() and fallback.stat().st_size:
                return fallback
            raise FileNotFoundError(f"Local Medium checkpoint missing: {path.name}")
        if path.name in {"dit_medium_f16.npz", "same_l_decoder_f32.npz"}:
            original = ROOT / "models" / path.name
        else:
            original = ROOT / path
        cached = Path("/root/sa3-club-weight-cache") / path.name
        if cached.is_file():
            source_stat, cache_stat = original.stat(), cached.stat()
            if (source_stat.st_size, source_stat.st_mtime) == (cache_stat.st_size, cache_stat.st_mtime):
                return cached
        return original

    runtime.ensure_local = checkpoint
    encoder = T5Gemma.from_npz(str(checkpoint("models/mlx/t5gemma_f16.npz")))
    padding, length = load_conditioner_from_npz(str(checkpoint("models/dit_medium_f16.npz")), prefix="cond.")
    duration = length(SECONDS).astype(DTYPE)
    embeddings, mask = encoder.encode(prompts, max_len=256)
    contexts = mx.concatenate([
        apply_prompt_padding(embeddings.astype(DTYPE), mask, padding.astype(DTYPE)),
        mx.repeat(duration, len(prompts), axis=0),
    ], axis=1)
    mx.eval(contexts, duration)
    tokenizer = encoder.tokenizer
    del encoder
    mx.clear_cache()
    model, _ = runtime.load_dit("medium", T_lat=slots, dtype=DTYPE)
    seconds = duration[:, 0, :]

    def compose(x, t, _context, _duration):
        empty, parent_a, parent_b = (
            model(x, t, context, seconds).astype(mx.float32)
            for context in mx.split(contexts, 3)
        )
        return (parent_a + parent_b - empty).astype(x.dtype)

    denoiser = compose if is_cross else model
    start = mx.random.normal((1, 256, slots), dtype=DTYPE, key=mx.random.key(recipe["seed"]))
    schedule = build_pingpong_schedule(8, sigma_max=1, use_logsnr_shift=True)
    with route_attention(model, tokenizer, prompts[0], recipe.get("steering")):
        latent = sample_flow_pingpong(
            lambda x, t: denoiser(x, t, contexts[:1], seconds), start, schedule, seed=recipe["seed"] + 1,
        )
    del model
    mx.clear_cache()
    decoder, chunked, _ = runtime.load_decoder("same-l", mx.float32)
    audio = np.asarray(patched_decode(chunked(decoder, latent.astype(mx.float32), 128, 8)))
    audio = audio[0, :, :SECONDS * runtime.SAMPLE_RATE]
    if audio.shape != (2, SECONDS * runtime.SAMPLE_RATE) or not np.isfinite(audio).all():
        raise RuntimeError("Invalid model output")
    runtime.save_wav(str(output), audio)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        output = Path(folder) / "track.wav"
        with contextlib.redirect_stdout(sys.stderr):
            generate(RECIPE, output)
        with output.open("rb") as stream:
            shutil.copyfileobj(stream, sys.stdout.buffer)
