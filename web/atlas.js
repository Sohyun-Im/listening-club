const $ = (id) => document.getElementById(id);
const canvas = $("map");
const ctx = canvas.getContext("2d");
const blank = () => ({ rhythm: [], harmony_mood: [], texture: [] });
const get = async (url, data) => {
  const options = data && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
  const response = await fetch(url, options);
  const value = await response.json();
  if (!response.ok) throw Error(value.error || response.statusText);
  return value;
};
const node = (type, text, cls) => {
  const element = document.createElement(type);
  element.textContent = text ?? "";
  if (cls) element.className = cls;
  return element;
};
const button = (text, cls, click) => {
  const element = node("button", text, cls);
  element.addEventListener("click", click);
  return element;
};
let artists = [], id, detail, primary, harmony, pickingHarmony = false, request = 0;
let graph = "cultural", facet = "rhythm", assigned = blank(), suggested = blank();
let extents, width, height, fit, center = [0, 0], scale = 1, offset = [0, 0], drag, drawn;
const lenses = {
  cultural: ["Cultural neighbors", "#eec073"],
  harmonic: ["Chord-profile neighbors", "#c5d88c"],
  contrast: ["Within-genre contrasts", "#d2a6e3"],
};
const screen = (a) => [width / 2 + offset[0] + (a[1] - center[0]) * fit * scale, height / 2 + offset[1] - (a[2] - center[1]) * fit * scale];
function queueDraw() {
  if (drawn) return;
  drawn = requestAnimationFrame(() => {
    drawn = 0;
    draw();
  });
}
function draw() {
  if (!artists.length || !width) return;
  ctx.clearRect(0, 0, width, height);
  const colors = ["#806c4d60", "#b18d5f85", "#dfb87ca0"];
  for (let band = 0; band < 3; band++) {
    const size = Math.min(3.2, (0.8 + band * 0.4) * Math.sqrt(scale));
    ctx.fillStyle = colors[band];
    artists.forEach((a) => {
      if ((a[3] > 2 ? 2 : a[3] > 0.7 ? 1 : 0) !== band) return;
      const [x, y] = screen(a);
      if (x > 0 && y > 0 && x < width && y < height) ctx.fillRect(x, y, size, size);
    });
  }
  if (id == null) return;
  const [x, y] = screen(artists[id]);
  const color = lenses[graph][1];
  const edges = detail?.neighbors ?? [];
  ctx.lineWidth = 1;
  ctx.strokeStyle = color + "75";
  ctx.fillStyle = color;
  ctx.font = "11px system-ui";
  for (const [other, name] of edges) {
    const [a, b] = screen(artists[other]);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(a, b); ctx.stroke();
    ctx.beginPath(); ctx.arc(a, b, 2.6, 0, Math.PI * 2); ctx.fill();
  }
  for (const [other, name] of edges.slice(0, 5)) {
    const [a, b] = screen(artists[other]);
    ctx.strokeStyle = "#201c15"; ctx.lineWidth = 3;
    ctx.strokeText(name, a + 6, b - 5); ctx.fillText(name, a + 6, b - 5);
  }
  ctx.strokeStyle = color; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
  ctx.font = "bold 13px system-ui";
  ctx.strokeStyle = "#201c15"; ctx.lineWidth = 4;
  ctx.strokeText(artists[id][0], x + 14, y + 4); ctx.fillText(artists[id][0], x + 14, y + 4);
}
function resize() {
  const box = canvas.getBoundingClientRect();
  width = box.width; height = box.height;
  const pixels = Math.min(devicePixelRatio || 1, 2);
  canvas.width = width * pixels; canvas.height = height * pixels;
  ctx.setTransform(pixels, 0, 0, pixels, 0, 0);
  if (artists.length) fit = Math.min((width - 40) / extents[0], (height - 130) / extents[1]);
  queueDraw();
}
function zoom(x, y, factor) {
  const next = Math.max(0.7, Math.min(24, scale * factor));
  const ratio = next / scale;
  offset = [x - width / 2 - (x - width / 2 - offset[0]) * ratio,
            y - height / 2 - (y - height / 2 - offset[1]) * ratio];
  scale = next; queueDraw();
}
function focus(anArtist) {
  scale = 2;
  const [, x, y] = artists[anArtist];
  offset = [(center[0] - x) * fit * scale, (y - center[1]) * fit * scale];
}
function keywordControls() {
  const keywords = (detail?.tags ?? "").split(",").map((text) => text.trim()).filter(Boolean);
  $("tag-count").textContent = keywords.length ? keywords.length : "";
  $("keywords").replaceChildren(...keywords.map((word) => {
    const prior = Object.keys(assigned).find((lane) => assigned[lane].includes(word));
    const chip = button(word, "keyword", () => {
      if (prior) assigned[prior] = assigned[prior].filter((entry) => entry !== word);
      if (prior !== facet && assigned[facet].length < 8) assigned[facet].push(word);
      keywordControls();
    });
    chip.setAttribute("aria-pressed", Boolean(prior));
    chip.setAttribute("aria-label", prior ? word + ", assigned to " + prior.replace("_mood", "") : word);
    if (prior) chip.dataset.facet = prior;
    return chip;
  }));
  if (!keywords.length) $("keywords").append(node("span", "No WASABI keywords for this artist.", "neighbor"));
  for (const patch of document.querySelectorAll(".patch")) {
    const lane = patch.dataset.facet;
    patch.setAttribute("aria-pressed", facet === lane);
    const terms = assigned[lane].length ? assigned[lane] : suggested[lane];
    patch.querySelector("small").textContent = terms.join(" · ") || "—";
  }
}
function sources() {
  $("sources").hidden = harmony == null;
  $("pin").hidden = id == null;
  $("pin").textContent = pickingHarmony ? "Cancel harmony pick" : harmony == null ? "Pick harmony source" : "Change harmony source";
  if (harmony == null) return;
  $("primary").textContent = "Culture · " + artists[primary][0];
  $("harmonic").textContent = "Harmony · " + artists[harmony][0];
}
async function select(artistId, { recenter = false, keep = false } = {}) {
  if (artistId == null || !artists[artistId]) return;
  id = artistId;
  if (pickingHarmony && artistId !== primary) {
    harmony = artistId;
    pickingHarmony = false;
    $("status").textContent = "Harmony source set. Enhance to combine both artists.";
  } else if (primary == null || (!keep && harmony == null && !pickingHarmony)) {
    if (primary !== artistId) {
      assigned = blank();
      suggested = blank();
      $("prompt").value = "";
    }
    primary = artistId;
  }
  if (recenter) focus(id);
  $("artist").textContent = artists[id][0];
  $("enhance").disabled = false;
  $("results").hidden = true;
  sources();
  detail = undefined;
  const token = ++request;
  queueDraw();
  try {
    const payload = await get("/api/artist?id=" + id + "&kind=" + graph);
    if (token !== request) return;
    detail = payload;
    $("neighbors").replaceChildren(...detail.neighbors.slice(0, 7).map(([other, name, , genre]) => {
      const b = button(name, "neighbor", () => select(other, { recenter: true }));
      if (genre) b.title = genre;
      return b;
    }));
    if (!detail.neighbors.length) $("neighbors").append(node("span", "No links in this graph.", "neighbor"));
    if (id === primary && !$("prompt").value && detail.tags) {
      $("prompt").value = "TrackType: Music, VocalType: Instrumental. " + detail.tags.split(",").slice(0, 5).join(", ") + ".";
    }
    keywordControls(); queueDraw();
  } catch (error) {
    if (token === request) $("status").textContent = error.message;
  }
}
$("search").addEventListener("input", () => {
  const value = $("search").value.trim().toLowerCase();
  const matches = [];
  if (value) artists.forEach((a, i) => {
    const name = a[0]?.toLowerCase() ?? "";
    const at = name.indexOf(value);
    if (at !== -1) matches.push([i, name === value ? 0 : at === 0 ? 1 : 2]);
  });
  matches.sort((a, b) => a[1] - b[1] || artists[b[0]][3] - artists[a[0]][3]);
  $("results").replaceChildren(...matches.slice(0, 10).map(([i]) => button(artists[i][0], "", () => {
    $("search").value = artists[i][0]; select(i, { recenter: true });
  })));
  $("results").hidden = !matches.length;
});
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("results").hidden = true;
  if (e.key === "Enter" && !$("results").hidden) $("results").firstElementChild?.click();
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".search")) $("results").hidden = true;
});
$("graphs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-graph]");
  if (!b) return;
  graph = b.dataset.graph;
  $("graph-label").textContent = lenses[graph][0];
  for (const item of $("graphs").children) item.setAttribute("aria-pressed", item === b);
  select(id, { keep: true });
});
$("patches").addEventListener("click", (e) => {
  const patch = e.target.closest("[data-facet]");
  if (!patch) return;
  facet = patch.dataset.facet; keywordControls();
});
$("pin").addEventListener("click", () => {
  pickingHarmony = !pickingHarmony;
  $("status").textContent = pickingHarmony ? "Choose an artist on the map or in search." : "";
  sources();
});
$("primary").addEventListener("click", () => select(primary, { recenter: true, keep: true }));
$("harmonic").addEventListener("click", () => select(harmony, { recenter: true, keep: true }));
$("unpin").addEventListener("click", () => { harmony = undefined; pickingHarmony = false; sources(); });
$("home").addEventListener("click", () => { scale = 1; offset = [0, 0]; queueDraw(); });
canvas.addEventListener("wheel", (e) => {
  e.preventDefault(); zoom(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0017));
}, { passive: false });
canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, origin: [...offset] };
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  offset = [drag.origin[0] + e.clientX - drag.x, drag.origin[1] + e.clientY - drag.y]; queueDraw();
});
canvas.addEventListener("pointerup", (e) => {
  if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) {
    let winner, distance = 100;
    artists.forEach((a, i) => {
      const [x, y] = screen(a);
      const d = (x - e.offsetX) ** 2 + (y - e.offsetY) ** 2;
      if (d < distance) { distance = d; winner = i; }
    });
    select(winner);
  }
  drag = undefined;
});
canvas.addEventListener("pointercancel", () => { drag = undefined; });
$("enhance").addEventListener("click", async () => {
  $("enhance").disabled = true;
  $('status').textContent = "Enhancing prompt…";
  try {
    const data = await get("/api/enhance", { artist: primary, harmony, direction: $("prompt").value, key: $("key").value });
    $("prompt").value = data.prompt;
    suggested = data.cues;
    keywordControls(); $("status").textContent = "Enhanced prompt ready.";
  } catch (error) {
    $("status").textContent = error.message;
    if (error.message.includes("API key")) $("settings").open = true;
  } finally {
    $("enhance").disabled = false;
  }
});
const labels = { baseline: "No boost", proposed: "Proposed", swapped: "Swapped" };
async function follow(job, seed) {
  const base = "/renders/" + job + "/";
  const done = new Set();
  for (;;) {
    const result = await get(base + "status.json?t=" + Date.now());
    for (const route of result.complete ?? []) {
      if (done.has(route)) continue;
      done.add(route);
      const row = node("div");
      const audio = node("audio");
      audio.controls = true; audio.preload = "none"; audio.src = base + route + ".wav";
      row.append(node("span", labels[route]), audio);
      $("takes").append(row);
    }
    if (result.state === "error") throw Error(result.error);
    if (result.state === "done") {
      $("status").textContent = "Seed " + seed;
      return;
    }
    $("status").textContent = result.current ? "Rendering " + labels[result.current] + "…" : "Queued…";
    await new Promise((resolve) => setTimeout(resolve, 1300));
  }
}
$("render").addEventListener("click", async () => {
  $("render").disabled = true;
  $("status").textContent = "Preparing…";
  try {
    const cues = Object.fromEntries(Object.keys(assigned).map((lane) => [lane, assigned[lane].length ? assigned[lane] : suggested[lane]]));
    const recipe = { prompt: $("prompt").value, cues, strength: Number($("strength").value), route: $("route").value };
    const job = await get("/api/render", recipe);
    $("takes").replaceChildren();
    await follow(job.job, job.seed);
  } catch (error) {
    $("status").textContent = error.message;
  } finally {
    $("render").disabled = false;
  }
});
new ResizeObserver(resize).observe(canvas);
try {
  artists = await get("/api/map");
  const bounds = [1, 2].map((d) => artists.reduce(([min, max], a) => [Math.min(min, a[d]), Math.max(max, a[d])], [Infinity, -Infinity]));
  center = bounds.map(([a, b]) => (a + b) / 2);
  extents = bounds.map(([a, b]) => b - a);
  $("coverage").textContent = artists.length.toLocaleString() + " artists";
  resize();
  const bill = artists.findIndex((a) => a[0] === "Bill Evans" && a[4]);
  if (bill >= 0) select(bill, { recenter: true });
} catch (error) { $("status").textContent = "Could not load atlas. " + error.message; }
