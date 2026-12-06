import { mountWall } from "./wall.js?v=cocktail-wall";
import { buildSleeveCatalog, sleeveColor, sleeveRecord, stageName } from "./sleeve-catalog.js?v=stage-names";
import { LivePlayer, fadeGain, liveConfig, TRACK_FADE_SECONDS } from "./live-player.js?v=radio";
import { createRadio } from "./radio.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const byId = (id) => document.getElementById(id);
const sessionKey = "listening-club:session-minutes";
const presets = [15, 30, 45, 60, 80, 120];
const openerMinutes = 3;
const batchMinutes = 15;
const handoffSeconds = 1.2;
const seekSeconds = 0.025;
const roomLevel = 0.194; // About -29 LUFS for the lobby bed.

let context;
let mix;
let radio;
let liveEnabled = false;
let audibleDeck = null;

function canPlay(deck) {
  return Boolean(deck.record && (deck.record.audio || liveEnabled));
}

const audioCache = new Map();

function audioContext() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!context) {
    context = new AudioContext();
    mix = context.createGain();
    mix.connect(context.destination);
    radio = createRadio(context, mix, announce);
  }
  return context;
}

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("The catalog could not load.");
  return response.json();
}

function clip(url) {
  if (!audioCache.has(url)) {
    const request = fetch(url)
      .then((result) => {
        if (!result.ok) throw new Error("The clip could not load.");
        return result.arrayBuffer();
      })
      .then((data) => audioContext().decodeAudioData(data));
    audioCache.set(url, request);
    request.catch(() => audioCache.delete(url));
  }
  return audioCache.get(url);
}

function releaseVoice(voice, time, seconds) {
  fadeGain(voice.envelope.gain, 0, time, seconds);
  voice.ends = time + seconds;
  voice.source.stop(voice.ends);
}

class Player {
  constructor(level) {
    this.level = level;
    this.offset = 0;
    this.played = 0;
  }

  get duration() { return this.buffer?.duration ?? 0; }
  get playing() { return Boolean(this.voice); }
  get sinceStart() { return this.playing ? audioContext().currentTime - this.started : 0; }
  get position() { return this.duration ? (this.offset + this.sinceStart) % this.duration : 0; }
  get elapsed() { return this.played + this.sinceStart; }

  setBuffer(buffer) {
    this.pause();
    this.buffer = buffer;
    this.offset = 0;
    this.played = 0;
  }

  setLevel(level, seconds = 0.07) {
    if (this.level === level) return;
    this.level = level;
    if (this.gain) fadeGain(this.gain.gain, level, audioContext().currentTime, seconds);
  }

  play(seconds = handoffSeconds) {
    if (!this.buffer || this.playing) return;
    const ctx = audioContext();
    const time = ctx.currentTime;
    if (this.releasing?.ends > time + seekSeconds) releaseVoice(this.releasing, time, seekSeconds);
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.gain.value = this.level;
      this.gain.connect(mix);
    }
    const source = ctx.createBufferSource();
    source.buffer = this.buffer;
    source.loop = true;
    const envelope = ctx.createGain();
    envelope.gain.value = 0;
    fadeGain(envelope.gain, 1, time, seconds);
    source.connect(envelope).connect(this.gain);
    const voice = { source, envelope };
    source.onended = () => {
      source.disconnect();
      envelope.disconnect();
      if (this.releasing === voice) this.releasing = null;
    };
    this.started = time;
    this.voice = voice;
    source.start(time, this.offset);
  }

  pause(seconds = handoffSeconds) {
    if (!this.playing) return;
    const time = audioContext().currentTime;
    this.offset = this.position;
    this.played = this.elapsed;
    this.releasing = this.voice;
    this.voice = null;
    releaseVoice(this.releasing, time, seconds);
  }

  seek(seconds) {
    const wasPlaying = this.playing;
    this.pause(seekSeconds);
    this.offset = Math.min(seconds, Math.max(0, this.duration - 0.015));
    if (wasPlaying) this.play(seekSeconds);
  }
}

function knobLevel(value) {
  return 0.68 * (Number(value) / 100) ** 1.65;
}

function clock(seconds) {
  const time = Math.max(0, Math.floor(seconds));
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
}

function selectedMinutes() {
  try {
    const value = Number(localStorage.getItem(sessionKey));
    if (Number.isInteger(value) && value >= openerMinutes && value <= 480) return value;
  } catch { /* The session can still be changed in this tab. */ }
  return 80;
}

function sessionParts(minutes) {
  const parts = [openerMinutes];
  for (let remaining = minutes - openerMinutes; remaining > 0; remaining -= batchMinutes) {
    parts.push(Math.min(remaining, batchMinutes));
  }
  return parts;
}

function searchKey(value) {
  return value.normalize("NFKD").replace(/\p{Mark}/gu, "").toLowerCase().trim();
}

function initials(name) {
  return name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase();
}

function paintSleeve(container, record) {
  container.replaceChildren();
  const cover = document.createElement("span");
  cover.className = "generated-sleeve";
  cover.style.setProperty("--sleeve-color", sleeveColor(record.artist));
  const text = document.createElement("span");
  text.className = "sleeve-name";
  text.textContent = record.artist;
  cover.append(text);
  container.append(cover);
}

function paintBlend(container, pair) {
  const art = document.createElement("div");
  art.className = "blend-art";
  for (const record of pair) {
    const half = document.createElement("div");
    half.style.backgroundColor = sleeveColor(record.artist);
    const marker = document.createElement("span");
    marker.textContent = initials(record.artist);
    half.append(marker);
    art.append(half);
  }
  container.replaceChildren(art);
}

let records = [];
let catalogue;
let wallView;
let blendClips = [];
let chosenRecord;
let minutes = selectedMinutes();
const room = { enabled: true, requested: false, pending: false, player: new Player(0) };
const tape = { seated: false, pending: false, player: new Player(0) };
let walkView;
let loadingRoom;
let wallFromRoom = false;
let requestedWallBin;

function setRange(range, value, max = Number(range.max)) {
  range.value = value;
  range.style.setProperty("--position", `${max ? 100 * value / max : 0}%`);
}

function announce(text) {
  byId("announcement").textContent = text;
}

function makeDeck(label, style) {
  const fragment = byId("deck-template").content.cloneNode(true);
  const view = $(".deck", fragment);
  view.classList.add(`deck-${style}`);
  const deck = {
    label,
    view,
    art: $(".deck-label", view),
    status: $(".deck-status", view),
    title: $(".track-title", view),
    artist: $(".track-artist", view),
    clock: $(".track-clock", view),
    transport: $(".transport", view),
    eject: $(".eject", view),
    gain: $(".volume", view),
    seek: $(".seek", view),
    player: new Player(knobLevel(76)),
    version: 0,
  };
  $(".deck-name", view).textContent = label;
  deck.transport.addEventListener("click", () => toggleDeck(deck));
  deck.eject.addEventListener("click", () => {
    if (deck === blend) resetBlend();
    else cue(deck, null);
  });
  deck.eject.setAttribute("aria-label", `Eject ${label}`);
  deck.seek.setAttribute("aria-label", `Seek in ${label}`);
  deck.gain.setAttribute("aria-label", `Volume for ${label}`);
  setRange(deck.gain, 76);
  deck.gain.addEventListener("input", () => {
    setRange(deck.gain, Number(deck.gain.value));
    deck.player.setLevel(knobLevel(deck.gain.value));
    syncRoom();
  });
  deck.seek.addEventListener("input", () => {
    deck.player.seek(Number(deck.seek.value));
    updateTime(deck);
  });
  return deck;
}

const decks = [makeDeck("Deck A", "a"), makeDeck("Deck B", "b")];
const blend = makeDeck("Blend preview", "blend");
byId("decks").append(...decks.map((deck) => deck.view));
byId("blend-result").append(blend.view);

for (const [index, deck] of decks.entries()) {
  const lane = document.createElement("div");
  lane.className = "dock-deck";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-button dock-transport";
  const icon = document.createElement("span");
  icon.setAttribute("aria-hidden", "true");
  button.append(icon);
  button.addEventListener("click", () => toggleDeck(deck));
  const title = document.createElement("span");
  title.className = "dock-title";
  lane.append(button, title);
  byId("transport-dock").append(lane);
  deck.dock = { button, title, label: index ? "B" : "A" };
}
const boothLink = document.createElement("a");
boothLink.href = "#booth";
boothLink.textContent = "To the booth →";
boothLink.className = "dock-booth";
byId("transport-dock").append(boothLink);

function updateWalkDecks() {
  walkView?.updateDecks(decks.map(({ record, player }) => ({ record, playing: player.playing })));
}

const foleySamples = { sleeve: 6, needle: 7 };

function foley(effect) {
  const sample = foleySamples[effect];
  if (sample === undefined || !context || context.state !== "running") return;
  clip("assets/audio/club-foley.wav").then((buffer) => {
    if (context.state !== "running") return;
    const source = context.createBufferSource();
    const volume = context.createGain();
    source.buffer = buffer;
    volume.gain.value = .63;
    source.connect(volume).connect(context.destination);
    source.onended = () => { source.disconnect(); volume.disconnect(); };
    source.start(context.currentTime, sample * .48, .465);
  }).catch(() => {});
}

function roomGesture() {
  wakeRoom().then(() => clip("assets/audio/club-foley.wav")).catch(() => {});
}

function openWalkthrough() {
  if (walkView) {
    walkView.setActive(true);
    return;
  }
  if (loadingRoom || !catalogue) return;
  loadingRoom = import("./room.js?v=two-sleeves").then(({ mountRoom }) => {
    walkView = mountRoom({
      viewport: byId("room-viewport"),
      catalogue,
      onBrowse: (binId) => {
        wallFromRoom = true;
        requestedWallBin = { id: binId };
        location.hash = "wall";
      },
      onBooth: () => { location.hash = "booth"; },
      onPlace: (index, record) => {
        cue(decks[index], record, false);
        if (record.audio) clip(record.audio).catch(() => {});
      },
      onSeat: (record) => {
        tape.seated = true;
        if (record && !audibleDeck?.player.playing
          && decks[0].record === record && canPlay(decks[0])) {
          foley("needle");
          playDeck(decks[0], 255);
        }
        syncRoom();
      },
      onStand: () => { tape.seated = false; syncRoom(); },
      onGesture: roomGesture,
      sound: foley,
      availableDeck: (queued = []) => {
        const indices = [0, 1];
        const open = indices.filter((index) => !queued[index] || queued[index] !== decks[index].record);
        const candidates = open.length ? open : indices;
        return candidates.find((index) => !decks[index].record)
          ?? candidates.find((index) => !decks[index].player.playing)
          ?? candidates[0];
      },
    });
    byId("room-panel").hidden = false;
    updateWalkDecks();
    if (document.body.dataset.scene === "room") walkView.setActive(true);
  }).catch((error) => {
    byId("room-fallback").hidden = false;
    console.warn("The first-person room could not open.", error);
  });
}

function showScene() {
  const scene = location.hash === "#booth" ? "booth" : location.hash === "#wall" ? "wall" : "room";
  const previous = document.body.dataset.scene;
  if (scene === "wall" && previous === "room" && walkView) wallFromRoom = true;
  if (scene !== "wall") wallFromRoom = false;
  document.body.dataset.scene = scene;
  byId("record-wall").hidden = scene !== "wall";
  byId("booth").hidden = scene !== "booth";
  byId("room").hidden = scene !== "room";
  byId("transport-dock").hidden = scene !== "wall";
  if (scene === "room") openWalkthrough();
  else walkView?.setActive(false);
  if (scene === "wall") {
    if (requestedWallBin) {
      wallView?.openCollection(requestedWallBin.id);
      requestedWallBin = undefined;
    } else wallView?.refresh();
  }
  if (scene !== previous) window.scrollTo(0, 0);
}

window.addEventListener("hashchange", showScene);
showScene();

function updateTime(deck) {
  const { player } = deck;
  deck.seek.max = player.duration || 1;
  setRange(deck.seek, player.position);
  const label = `${clock(player.position)} / ${clock(player.duration || deck.record?.seconds || 0)}`;
  if (deck.clock.textContent !== label) deck.clock.textContent = label;
}

function updateDeck(deck) {
  const { player, record } = deck;
  deck.view.dataset.state = !record ? "empty" : player.playing ? "playing" : deck.loading ? "cueing" : "idle";
  deck.title.textContent = record?.title ?? "No record cued";
  deck.artist.textContent = record?.pair ? record.artist : record ? "Stable Audio · Generated track" : "";
  deck.artist.hidden = !deck.artist.textContent;
  if (deck.shown !== record) {
    deck.shown = record;
    deck.art.replaceChildren();
    if (record?.pair) paintBlend(deck.art, record.pair);
    else if (record) paintSleeve(deck.art, record);
  }

  if (!record) deck.status.textContent = "Empty";
  else if (deck.loading) deck.status.textContent = liveEnabled ? "Generating…" : "Cueing…";
  else if (deck.error) deck.status.textContent = typeof deck.error === "string" ? deck.error
    : player.playing ? "Playing · Next segment unavailable" : "Audio unavailable";
  else if (deck.ended) deck.status.textContent = "Session ended";
  else if (player.playing) deck.status.textContent = player instanceof LivePlayer ? "Playing · Live" : "Playing · Loop";
  else if (liveEnabled) deck.status.textContent = player.duration ? "Paused" : "Ready to generate";
  else deck.status.textContent = record.audio ? "Preview ready" : "No saved preview";

  deck.eject.disabled = !record;
  deck.seek.disabled = !player.duration || Boolean(deck.loading);
  deck.gain.disabled = !canPlay(deck);
  const action = deck.loading && player instanceof LivePlayer ? "Cancel" : player.playing ? "Pause" : "Play";
  const transportLabel = `${action} ${deck.label}`;
  const disabled = !canPlay(deck) || Boolean(deck.loading && !(player instanceof LivePlayer));
  function updateTransport(button) {
    button.disabled = disabled;
    button.setAttribute("aria-label", transportLabel);
    button.setAttribute("aria-pressed", String(player.playing));
  }
  updateTransport(deck.transport);
  if (deck.dock) {
    updateTransport(deck.dock.button);
    deck.dock.title.textContent = `${deck.dock.label} · ${record?.title ?? "Empty"}`;
  }
  updateTime(deck);
  if (deck !== blend) updateWalkDecks();
}

function assign(deck, record) {
  deck.version++;
  if (audibleDeck === deck) audibleDeck = null;
  if (deck.player instanceof LivePlayer) {
    const level = deck.player.level;
    deck.player.dispose();
    deck.player = new Player(level);
  }
  deck.record = record;
  deck.loading = false;
  deck.error = false;
  deck.ended = false;
  deck.player.setBuffer(null);
  updateDeck(deck);
  syncRoom();
}

function pauseDeck(deck, seconds = handoffSeconds) {
  deck.player.pause(seconds);
  updateDeck(deck);
}

function activateDeck(deck) {
  if (audibleDeck === deck) return;
  const previous = audibleDeck;
  audibleDeck = deck;
  radio?.start();
  for (const other of [...decks, blend]) {
    if (other === deck || (!other.player.playing && !(other === previous && other.loading))) continue;
    other.loading = false;
    pauseDeck(other, TRACK_FADE_SECONDS);
  }
}

function cancelPending(deck) {
  deck.version++;
  if (deck.player instanceof LivePlayer) {
    deck.player.dispose();
    deck.player = new Player(knobLevel(deck.gain.value));
  }
  deck.loading = false;
  updateDeck(deck);
}

function syncTape(deckIsAudible) {
  const active = tape.seated && deckIsAudible;
  if (tape.player.buffer) {
    if (active) tape.player.play(seekSeconds);
    tape.player.setLevel(active ? .16 : 0, .67);
  } else if (active && !tape.pending) {
    tape.pending = true;
    clip("assets/audio/tape-hiss.wav").then((buffer) => {
      tape.player.setBuffer(buffer);
      syncRoom();
    }).catch(() => {}).finally(() => { tape.pending = false; });
  }
}

function syncRoom() {
  const active = room.enabled && room.requested;
  const deckIsAudible = [...decks, blend].some((deck) => deck.player.playing && deck.player.level > 0);
  syncTape(deckIsAudible);
  const button = byId("room-switch");
  button.setAttribute("aria-pressed", String(active));
  button.dataset.ducked = String(deckIsAudible);
  if (room.player.buffer) {
    if (active) room.player.play(seekSeconds);
    room.player.setLevel(active && !deckIsAudible ? roomLevel : 0, handoffSeconds);
    return;
  }
  if (!active) return;
  if (!room.pending) {
    room.pending = true;
    clip("assets/audio/lobby-jazz.mp3").then((buffer) => {
      room.player.setBuffer(buffer);
      syncRoom();
    }).catch(() => {
      room.requested = false;
      byId("room-switch").setAttribute("aria-pressed", "false");
      announce("Room sound could not load.");
    }).finally(() => { room.pending = false; });
  }
}

async function wakeRoom() {
  const ctx = audioContext();
  if (ctx.state !== "running") await ctx.resume();
  room.requested = true;
  syncRoom();
}

async function playLiveDeck(deck) {
  const revision = deck.version;
  const record = deck.record;
  try {
    await wakeRoom();
    if (deck.version !== revision) return;
    if (deck.ended || !(deck.player instanceof LivePlayer)) {
      if (deck.player instanceof LivePlayer) deck.player.dispose();
      const names = record.pair ? record.pair.map((source) => source.sourceArtist) : [record.sourceArtist];
      deck.player = new LivePlayer(audioContext(), mix, knobLevel(deck.gain.value), names, minutes,
        ({ ended = false, error = "", waiting = false } = {}) => {
          if (deck.version !== revision) return;
          deck.loading = waiting;
          deck.error = error || false;
          deck.ended = ended;
          if (error) announce(error);
          if (deck.player.playing) activateDeck(deck);
          updateDeck(deck);
          syncRoom();
        });
    }
    deck.ended = false;
    deck.error = false;
    deck.loading = !deck.player.duration;
    updateDeck(deck);
    await deck.player.play();
  } catch (error) {
    if (deck.version === revision) {
      deck.loading = false;
      deck.error = error.message;
      if (deck.player instanceof LivePlayer && !deck.player.duration) {
        deck.player.dispose();
        deck.player = new Player(knobLevel(deck.gain.value));
      }
      announce(error.message);
      updateDeck(deck);
      syncRoom();
    }
  }
}

async function playDeck(deck, hold = 0) {
  if (!canPlay(deck) || deck.loading || deck.player.playing) return;
  for (const other of [...decks, blend]) {
    if (other !== deck && other !== audibleDeck && other.loading) cancelPending(other);
  }
  if (liveEnabled) return playLiveDeck(deck);
  const revision = ++deck.version;
  const source = deck.record.audio;
  deck.error = false;
  if (deck.ended) deck.player.setBuffer(deck.player.buffer);
  deck.ended = false;
  deck.loading = !deck.player.duration;
  updateDeck(deck);
  try {
    await wakeRoom();
    if (revision !== deck.version) return;
    if (!deck.player.duration) {
      const [buffer] = await Promise.all([
        clip(source),
        new Promise((resolve) => setTimeout(resolve, hold)),
      ]);
      if (revision !== deck.version) return;
      deck.player.setBuffer(buffer);
    }
    deck.player.play(TRACK_FADE_SECONDS);
    activateDeck(deck);
  } catch {
    if (revision === deck.version) {
      deck.error = true;
      announce(`Audio could not load for ${deck.label}.`);
    }
  } finally {
    if (revision === deck.version) {
      deck.loading = false;
      updateDeck(deck);
      syncRoom();
    }
  }
}

function toggleDeck(deck) {
  if (deck.loading && deck.player instanceof LivePlayer) {
    cancelPending(deck);
    syncRoom();
    return;
  }
  if (deck.player.playing) {
    pauseDeck(deck);
    syncRoom();
  } else {
    playDeck(deck, 700);
  }
}

function resetBlend({ preservePlaying = false } = {}) {
  if (!preservePlaying || (!blend.player.playing && !blend.loading)) {
    assign(blend, null);
    byId("blend-result").hidden = true;
  }
  const [first, second] = decks.map((deck) => deck.record);
  const [a, b] = [first?.artist, second?.artist];
  byId("blend-button").disabled = !a || !b || (liveEnabled && first.sourceArtist === second.sourceArtist);
  byId("blend-summary").textContent = a && b ? `${a} × ${b}` : "Cue a record on each deck";
}

function markCues() {
  for (const card of $$(".record-card")) {
    const cues = $(".card-cues", card);
    cues.replaceChildren();
    decks.forEach((deck, index) => {
      if (deck.record?.id !== card.dataset.record) return;
      const badge = document.createElement("span");
      badge.className = index ? "on-b" : "on-a";
      badge.textContent = index ? "B" : "A";
      badge.setAttribute("aria-label", deck.label);
      cues.append(badge);
    });
  }
}

function cue(deck, record, autoplay = deck === decks[0]) {
  assign(deck, record);
  resetBlend({ preservePlaying: true });
  markCues();
  if (!record) {
    announce(`${deck.label} cleared.`);
    return;
  }
  announce(`${record.title} cued on ${deck.label}.`);
  if (autoplay && canPlay(deck)) playDeck(deck, 760);
  else wakeRoom().catch(() => {});
}

function showRecord(record) {
  chosenRecord = record;
  paintSleeve(byId("detail-art"), record);
  byId("record-dialog-title").textContent = record.title;
  byId("detail-meta").textContent = record.genre || "Artist inspiration";
  byId("detail-audio").textContent = liveEnabled ? "Generate on play"
    : record.audio ? "Saved Stable Audio generation" : "No saved generated preview";
  byId("room-pick-up").hidden = !wallFromRoom;
  for (const button of $$("[data-cue]")) button.hidden = wallFromRoom;
  byId("record-dialog").showModal();
}

function durationDescription(value) {
  if (!Number.isInteger(value) || value < openerMinutes || value > 480) return "";
  const fullBatches = Math.floor((value - openerMinutes) / batchMinutes);
  const tail = (value - openerMinutes) % batchMinutes;
  return [
    `${openerMinutes} min opening`,
    fullBatches ? `${fullBatches} × ${batchMinutes} min` : "",
    tail ? `${tail} min finish` : "",
  ].filter(Boolean).join(" · ");
}

function renderPlan() {
  byId("session-length").textContent = `${minutes} min`;
  byId("plan-time").textContent = clock(minutes * 60);
  byId("plan-caption").textContent = durationDescription(minutes);
  const blocks = sessionParts(minutes).map((size) => {
    const part = document.createElement("span");
    part.style.flex = `${size} 0 3px`;
    return part;
  });
  byId("plan-strip").replaceChildren(...blocks);
}

function updateDurationDialog() {
  const value = Number(byId("duration-input").value);
  byId("duration-description").textContent = durationDescription(value);
  for (const button of $$("#duration-presets button")) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.minutes) === value));
  }
}

for (const preset of presets) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button";
  button.textContent = `${preset} min`;
  button.dataset.minutes = preset;
  button.addEventListener("click", () => {
    byId("duration-input").value = preset;
    updateDurationDialog();
  });
  byId("duration-presets").append(button);
}

byId("session-button").addEventListener("click", () => {
  byId("duration-input").value = minutes;
  updateDurationDialog();
  byId("session-dialog").showModal();
});
byId("duration-input").addEventListener("input", updateDurationDialog);
byId("session-form").addEventListener("submit", (event) => {
  event.preventDefault();
  minutes = Number(byId("duration-input").value);
  try { localStorage.setItem(sessionKey, String(minutes)); } catch { /* Keep the in-tab value. */ }
  renderPlan();
  byId("session-dialog").close();
  announce(`Session set to ${minutes} minutes.`);
});
for (const dialog of $$("dialog")) {
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}

for (const button of $$("[data-cue]")) {
  button.addEventListener("click", () => {
    byId("record-dialog").close();
    cue(decks[Number(button.dataset.cue)], chosenRecord);
  });
}

byId("room-pick-up").addEventListener("click", () => {
  if (!walkView || !chosenRecord) return;
  byId("record-dialog").close();
  roomGesture();
  walkView.pick(chosenRecord);
  location.hash = "room";
});

document.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("#room-switch")) return;
  if (!room.requested) wakeRoom().catch(() => {});
}, { capture: true, once: true });

byId("room-switch").addEventListener("click", () => {
  room.enabled = !(room.requested && room.enabled);
  wakeRoom().catch(() => announce("Room sound could not start."));
});

byId("blend-button").addEventListener("click", () => {
  const pair = decks.map((deck) => deck.record);
  if (pair.some((record) => !record)) return;
  const names = pair.map((record) => record.sourceArtist).sort();
  const match = blendClips.find((entry) => [...entry.artists].sort().every((name, index) => name === names[index]));
  const example = match ?? blendClips[0];
  if (!liveEnabled && !example) return;
  const record = {
    pair,
    title: pair.map((source) => source.title).join(" × "),
    artist: liveEnabled ? "Live composable blend"
      : match ? "Saved generated blend" : `Example generated blend · ${example.artists.map(stageName).join(" × ")}`,
    audio: liveEnabled ? null : example.audio,
    seconds: liveEnabled ? 0 : example.seconds,
  };
  assign(blend, record);
  byId("blend-result").hidden = false;
  playDeck(blend, 900);
});

setInterval(() => {
  for (const deck of [...decks, blend]) {
    if (!deck.player.playing) continue;
    if (deck.player.elapsed >= minutes * 60) {
      deck.ended = true;
      pauseDeck(deck);
      syncRoom();
    } else {
      updateTime(deck);
    }
  }
}, 125);

decks.forEach(updateDeck);
renderPlan();
liveConfig().then((settings) => {
  liveEnabled = settings.enabled;
  for (const label of $$("[data-session-mode]")) {
    label.textContent = !liveEnabled ? "Local preview"
      : settings.seed_backend === "local" ? "Live generation · Local Medium" : "Live generation";
  }
  decks.forEach(updateDeck);
  if (liveEnabled) resetBlend();
}).catch(() => { /* Local preview remains available. */ });
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    for (const deck of [...decks, blend]) deck.player.abandon?.();
  }
});

Promise.all([json("catalog.json"), json("artist-bins.json").catch(() => null)]).then(([catalog, index]) => {
  records = catalog.records.map(sleeveRecord);
  blendClips = catalog.blends;
  assign(decks[0], records.find((record) => record.id === "dummy"));
  assign(decks[1], records.find((record) => record.id === "kind-of-blue"));
  resetBlend();
  catalogue = buildSleeveCatalog(index, records, searchKey);
  wallView = mountWall({ catalogue, searchKey, paintSleeve, openSleeve: showRecord, markCues });
  if (document.body.dataset.scene === "room") openWalkthrough();
}).catch(() => {
  byId("wall-message").textContent = "The Record Wall could not load. Refresh to try again.";
  byId("wall-message").hidden = false;
});
