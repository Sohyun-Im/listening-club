const byId = (id) => document.getElementById(id);
const get = (root, selector) => root.querySelector(selector);
const normalize = (text) => text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
const FACETS = {
  rhythm: "Rhythm", instruments: "Instruments", harmony: "Harmony",
  mood: "Mood", era: "Era", texture: "Texture",
};
const STORAGE = "wasabi-crossbreed-v1";
const SESSION_SEED = crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
const catalog = fetch("/artists.json")
  .then((response) => {
    if (!response.ok) throw new Error("Artist catalog unavailable");
    return response.json();
  })
  .then((names) => [...new Set(names)].map((name) => ({ name, key: normalize(name) })));
catalog.catch(() => {});

let saved;
try { saved = JSON.parse(sessionStorage.getItem(STORAGE)); } catch { saved = null; }
const seed = saved?.seed ?? SESSION_SEED;
const crossButton = byId("cross");
const claudeForm = byId("claude-connection");
const keyInput = byId("claude-key");
let claudeConfigured = false;
let claudeKey = "";
const offspring = {
  status: byId("cross-status"), audio: byId("offspring-audio"), signal: byId("waveform"),
  job: saved?.cross ?? null,
};

function persist() {
  try {
    sessionStorage.setItem(STORAGE, JSON.stringify({
      seed, cross: offspring.job,
      parents: slots.map((slot) => ({
        artist: slot.artist, prompt: slot.text.value, source: slot.source.textContent,
        job: slot.job, steered: slot.toggle.checked, promptReady: slot.promptReady,
        cues: slot.cuesLoaded ? readCues(slot) : null,
      })),
    }));
  } catch { /* Playback and rendering work without session storage. */ }
}

function readCues(slot) {
  return Object.fromEntries(Object.entries(slot.fields).map(([facet, field]) =>
    [facet, field.value.split("\n").map((phrase) => phrase.trim()).filter(Boolean)]));
}

function setCues(slot, cues) {
  for (const [facet, field] of Object.entries(slot.fields)) {
    field.value = (cues[facet] || []).join("\n");
  }
}

function showSteering(slot) {
  slot.cueFields.hidden = !slot.toggle.checked;
  if (slot.toggle.checked) slot.details.open = true;
}

function setStatus(track, text, isError = false) {
  track.status.textContent = text;
  track.status.toggleAttribute("data-error", isError);
}

function waveform(track, peaks) {
  track.signal.replaceChildren(...peaks.map((peak) => {
    const bar = document.createElement("i");
    bar.style.setProperty("--height", String(peak * 100) + "%");
    return bar;
  }));
}

function clearTrack(track) {
  track.job = null;
  track.ready = false;
  track.busy = false;
  track.audio.pause();
  track.audio.removeAttribute("src");
  track.audio.hidden = true;
  waveform(track, []);
  setStatus(track, "");
}

function update() {
  for (const slot of slots) {
    const steered = slot.toggle.checked;
    const hasCues = !steered || Object.values(readCues(slot)).some((phrases) => phrases.length);
    slot.generate.disabled = !slot.promptReady || slot.text.value.trim().length < 10 || !hasCues
      || slot.loading || slot.busy || offspring.busy;
    slot.writePrompt.hidden = !slot.artist || slot.promptReady || Boolean(slot.loading);
    slot.writePrompt.disabled = Boolean(slot.busy || offspring.busy);
    slot.generate.textContent = steered ? "Generate steered" : slot.ready ? "Regenerate" : "Generate";
    slot.search.disabled = Boolean(slot.busy || offspring.busy);
    slot.text.disabled = slot.search.disabled;
    slot.toggle.disabled = slot.search.disabled || Boolean(slot.loading);
    slot.cueFields.disabled = slot.search.disabled;
  }
  const [a, b] = slots;
  const distinct = a.artist && b.artist && a.artist !== b.artist;
  crossButton.disabled = !distinct || !a.ready || !b.ready || offspring.busy;
  crossButton.textContent = offspring.ready ? "Blend again" : "Blend";
  byId("lineage").textContent = distinct
    ? a.artist + " × " + b.artist
    : a.artist && b.artist ? "Choose two different artists" : "Choose two artists";
}

async function json(url, options) {
  const response = await fetch(url, { cache: "no-store", ...options });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details.error || "The server could not complete the request.");
  }
  return response.json();
}

async function follow(track) {
  const job = track.job;
  while (track.job === job) {
    const state = await json("/renders/" + job + "/status.json");
    if (track.job !== job) return;
    if (state.state === "error") throw new Error(state.error || "Render failed.");
    if (state.state === "done") {
      track.audio.src = "/renders/" + job + "/track.wav";
      track.audio.hidden = false;
      waveform(track, state.peaks);
      setStatus(track, state.steered ? "Ready · Layer steered" : "Ready");
      track.ready = true;
      return;
    }
    setStatus(track, state.state === "queued" ? "Queued" : "Rendering on RunPod");
    await new Promise((resolve) => setTimeout(resolve, 1400));
  }
}

async function render(track, recipe = null) {
  track.busy = true;
  setStatus(track, "Queued");
  update();
  try {
    if (recipe) {
      const reply = await json("/api/breed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(recipe),
      });
      track.job = reply.job;
      persist();
    }
    await follow(track);
  } catch (error) {
    track.job = null;
    setStatus(track, error.message, true);
  } finally {
    track.busy = false;
    persist();
    update();
  }
}

function refreshParent(slot) {
  clearTrack(slot);
  clearTrack(offspring);
  persist();
  update();
}

async function writeWithClaude(slot) {
  if (slot.loading || !slot.artist) return;
  if (!claudeConfigured && !claudeKey) {
    claudeForm.hidden = false;
    setStatus(slot, "Connect Claude to write the prompt");
    return;
  }
  const request = ++slot.promptRequest;
  slot.loading = true;
  setStatus(slot, "Claude is writing the prompt");
  update();
  try {
    const headers = { "Content-Type": "application/json" };
    if (claudeKey) headers["X-Claude-Key"] = claudeKey;
    const traits = await json("/api/genome", {
      method: "POST", headers, body: JSON.stringify({ artist: slot.artist }),
    });
    if (slot.promptRequest !== request) return;
    slot.text.value = traits.prompt;
    slot.source.textContent = traits.source;
    slot.details.hidden = false;
    slot.steering.hidden = false;
    slot.promptReady = true;
    setCues(slot, traits.cues);
    slot.cuesLoaded = true;
    setStatus(slot, slot.ready ? "Preview ready · New prompt loaded" : "");
    if (!claudeConfigured) {
      keyInput.value = "";
      claudeForm.hidden = true;
    }
  } catch (error) {
    if (slot.promptRequest !== request) return;
    if (!claudeConfigured && /HTTP (401|403)/.test(error.message)) {
      claudeKey = "";
      claudeForm.hidden = false;
    }
    setStatus(slot, error.message, true);
  } finally {
    if (slot.promptRequest === request) {
      slot.loading = false;
      persist();
      update();
    }
  }
}

function select(slot, artist) {
  slot.search.value = artist;
  slot.suggestions.hidden = true;
  if (slot.artist === artist && (slot.promptReady || slot.loading)) return;
  slot.promptRequest++;
  slot.artist = artist;
  slot.promptReady = false;
  slot.loading = false;
  slot.details.hidden = true;
  slot.steering.hidden = true;
  slot.toggle.checked = false;
  slot.cuesLoaded = false;
  setCues(slot, {});
  showSteering(slot);
  slot.text.value = "";
  slot.source.textContent = "";
  refreshParent(slot);
  writeWithClaude(slot);
}

async function suggest(slot) {
  const query = normalize(slot.search.value.trim());
  if (!query) {
    slot.suggestions.hidden = true;
    return;
  }
  try {
    const artists = await catalog;
    if (normalize(slot.search.value.trim()) !== query) return;
    const matches = [];
    for (const test of [(key) => key === query, (key) => key !== query && key.startsWith(query),
      (key) => !key.startsWith(query) && key.includes(query)]) {
      for (const artist of artists) {
        if (matches.length === 10) break;
        if (test(artist.key)) matches.push(artist);
      }
    }
    if (!matches.length) {
      const message = document.createElement("p");
      message.textContent = "No matching artists";
      slot.suggestions.replaceChildren(message);
    } else {
      slot.suggestions.replaceChildren(...matches.map(({ name }) => {
        const option = document.createElement("button");
        option.type = "button";
        option.textContent = name;
        option.addEventListener("click", () => {
          select(slot, name);
          slot.search.focus();
        });
        return option;
      }));
    }
    slot.suggestions.hidden = false;
  } catch (error) {
    setStatus(slot, error.message, true);
  }
}

function makeSlot(label, restore) {
  const root = byId("parent-template").content.firstElementChild.cloneNode(true);
  get(root, "h2").textContent = label;
  const slot = {
    root, search: get(root, ".artist-search"), suggestions: get(root, ".suggestions"),
    text: get(root, "textarea"), source: get(root, ".source"), details: get(root, ".traits"),
    generate: get(root, ".generate"), writePrompt: get(root, ".write-prompt"),
    audio: get(root, "audio"), status: get(root, ".status"),
    signal: get(root, ".signal"), artist: restore?.artist ?? "", job: restore?.job ?? null,
    steering: get(root, ".steering"), toggle: get(root, ".steering input"),
    cueFields: get(root, ".cue-fields"), cuesLoaded: Boolean(restore?.cues),
    promptReady: Boolean(restore?.promptReady), promptRequest: 0,
  };
  slot.search.value = slot.artist;
  slot.text.value = restore?.prompt ?? "";
  slot.source.textContent = restore?.source ?? "";
  slot.details.hidden = !slot.text.value;
  slot.steering.hidden = !slot.text.value;
  slot.toggle.checked = Boolean(restore?.steered);
  slot.toggle.setAttribute("aria-label", label + " layer steering");
  slot.fields = Object.fromEntries(Object.entries(FACETS).map(([facet, title]) => {
    const wrapper = document.createElement("label");
    wrapper.textContent = title;
    const field = document.createElement("textarea");
    field.rows = 2;
    field.maxLength = 484;
    wrapper.append(field);
    get(slot.cueFields, ".cue-grid").append(wrapper);
    field.addEventListener("input", () => { slot.cuesLoaded = true; persist(); update(); });
    return [facet, field];
  }));
  setCues(slot, restore?.cues || {});
  showSteering(slot);
  slot.audio.setAttribute("aria-label", label + " track");
  slot.search.setAttribute("aria-label", label + " artist");
  slot.text.setAttribute("aria-label", label + " generation prompt");
  slot.generate.setAttribute("aria-label", "Generate " + label.toLowerCase());

  slot.search.addEventListener("input", () => {
    if (slot.artist && slot.search.value !== slot.artist) {
      slot.artist = "";
      slot.promptRequest++;
      slot.promptReady = false;
      slot.loading = false;
      slot.details.hidden = true;
      slot.steering.hidden = true;
      slot.toggle.checked = false;
      slot.cuesLoaded = false;
      setCues(slot, {});
      showSteering(slot);
      slot.text.value = "";
      slot.source.textContent = "";
      refreshParent(slot);
    }
    suggest(slot);
  });
  slot.search.addEventListener("keydown", (event) => {
    if (slot.suggestions.hidden) return;
    if (event.key === "Enter" || event.key === "ArrowDown") {
      event.preventDefault();
      const first = get(slot.suggestions, "button");
      if (event.key === "Enter") first?.click();
      else first?.focus();
    } else if (event.key === "Escape") {
      slot.suggestions.hidden = true;
    }
  });
  root.addEventListener("focusout", (event) => {
    if (!get(root, ".picker").contains(event.relatedTarget)) slot.suggestions.hidden = true;
  });
  slot.text.addEventListener("input", () => {
    slot.source.textContent = "Edited";
    refreshParent(slot);
  });
  slot.toggle.addEventListener("change", () => {
    showSteering(slot);
    persist();
    update();
  });
  slot.writePrompt.addEventListener("click", () => {
    if (!claudeConfigured && !claudeKey) keyInput.focus();
    writeWithClaude(slot);
  });
  slot.generate.addEventListener("click", () => {
    clearTrack(slot);
    clearTrack(offspring);
    const steering = slot.toggle.checked ? readCues(slot) : null;
    render(slot, { kind: "parent", artist: slot.artist, prompt: slot.text.value.trim(), seed, steering });
  });
  get(document, ".parents").append(root);
  return slot;
}

const slots = ["Parent A", "Parent B"].map((label, index) => makeSlot(label, saved?.parents?.[index]));
crossButton.addEventListener("click", () => {
  clearTrack(offspring);
  render(offspring, { kind: "cross", parents: slots.map((slot) => slot.job) });
});
for (const track of [...slots, offspring]) {
  track.audio.addEventListener("play", () => {
    for (const other of [...slots, offspring]) {
      if (other !== track) other.audio.pause();
    }
  });
  if (track.job) render(track);
}
update();

claudeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  claudeKey = keyInput.value.trim();
  if (!claudeKey) return;
  keyInput.value = "";
  claudeForm.hidden = true;
  for (const slot of slots) {
    if (slot.artist && !slot.promptReady) writeWithClaude(slot);
  }
});
json("/api/claude").then((status) => {
  claudeConfigured = status.configured;
  claudeForm.hidden = claudeConfigured || Boolean(claudeKey);
}).catch(() => { claudeForm.hidden = false; });
