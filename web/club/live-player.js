export const TRACK_FADE_SECONDS = 4;

export function fadeGain(param, destination, time, seconds) {
  const origin = param.value;
  if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(time);
  else param.cancelScheduledValues(time);
  param.setValueAtTime(seconds ? origin : destination, time);
  if (!seconds) return;
  // Sine and cosine gain curves keep the center of a crossfade from dipping.
  for (let step = 1; step <= 12; step++) {
    const progress = step / 12;
    const mix = Math.sin(progress * Math.PI / 2) ** 2;
    const gain = Math.sqrt(origin ** 2 * (1 - mix) + destination ** 2 * mix);
    param.linearRampToValueAtTime(gain, time + seconds * progress);
  }
}


async function request(action, payload) {
  const options = { cache: "no-store" };
  if (payload) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(payload);
  }
  const response = await fetch("/api/club/" + action, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not load the live session.");
  return result;
}

export const liveConfig = () => request("config");

export class LivePlayer {
  constructor(context, output, level, artists, minutes, update) {
    this.ctx = context;
    this.level = level;
    this.artists = artists;
    this.minutes = minutes;
    this.update = update;
    this.index = 0;
    this.previousSeconds = 0;
    this.gain = context.createGain();
    this.gain.gain.value = level;
    this.gain.connect(output);
    this.envelope = context.createGain();
    this.envelope.gain.value = 0;
    this.envelope.connect(this.gain);
    this.needsFadeIn = true;
  }

  get duration() { return this.current?.segment.seconds || 0; }
  get playing() { return Boolean(this.wanted && this.current && !this.current.media.paused && !this.current.media.ended); }
  get position() { return this.current?.media.currentTime || 0; }
  get elapsed() { return this.previousSeconds + this.position; }

  setLevel(level, seconds = .07) {
    this.level = level;
    this.gain.gain.setTargetAtTime(level, this.ctx.currentTime, Math.max(.005, seconds / 3));
  }

  setBuffer() {} // Saved previews use the original player.

  attach(segment) {
    const media = new Audio();
    media.preload = "auto";
    media.src = segment.url;
    const node = this.ctx.createMediaElementSource(media);
    node.connect(this.envelope);
    return { media, node, segment };
  }

  release(slot) {
    if (!slot) return;
    slot.media.pause();
    slot.media.removeAttribute("src");
    slot.media.load();
    slot.node.disconnect();
  }

  async getSegment(index, active) {
    while (!this.disposed && active()) {
      const state = await request("status?id=" + encodeURIComponent(this.id));
      if (state.state === "stopped") return null;
      if (state.segments[index]) return state.segments[index];
      if (state.state === "error") throw new Error(state.error || "Unable to generate the next segment.");
      await new Promise((resolve) => setTimeout(resolve, 1400));
    }
    return null;
  }

  async play() {
    this.wanted = true;
    clearTimeout(this.pauseTimer);
    if (this.current && !this.current.media.ended) {
      await this.startCurrent();
      return;
    }
    if (this.opening) return await this.opening;
    this.opening = this.resumeSegment().finally(() => { this.opening = null; });
    return await this.opening;
  }

  async resumeSegment() {
    if (!this.id) {
      const state = await request("start", { artists: this.artists, minutes: this.minutes });
      this.id = state.id;
      this.total = state.total;
      if (this.disposed) {
        await request("stop", { id: this.id });
        return;
      }
    }
    if (this.index >= this.total) return;
    const next = this.prefetched;
    const segment = next?.segment ?? await this.getSegment(this.index, () => this.wanted);
    if (!segment || !this.wanted || this.disposed) return;
    this.release(this.current);
    const slot = next || this.attach(segment);
    this.current = slot;
    this.prefetched = null;
    slot.media.onended = () => {
      if (this.current !== slot) return;
      this.previousSeconds += segment.seconds;
      this.index++;
      this.current = null;
      this.release(slot);
      if (this.index === this.total) {
        this.update({ ended: true });
      } else if (this.wanted) {
        if (!this.prefetched) this.needsFadeIn = true;
        this.update({ waiting: true });
        this.play().catch((error) => this.update({ error: error.message }));
      }
    };
    await this.startCurrent();
  }

  async startCurrent() {
    const slot = this.current;
    await slot.media.play();
    if (this.disposed || slot !== this.current || !this.wanted) return;
    if (this.needsFadeIn) {
      fadeGain(this.envelope.gain, 1, this.ctx.currentTime, TRACK_FADE_SECONDS);
      this.needsFadeIn = false;
    }
    this.update();
    if (slot.acknowledged) return;
    slot.acknowledged = true;
    this.prefetch(this.index).catch((error) => {
      if (!this.disposed && slot === this.current) this.update({ error: error.message });
    });
  }

  async prefetch(index) {
    await request("played", { id: this.id, index });
    if (index + 1 >= this.total) return;
    const segment = await this.getSegment(index + 1, () => this.index === index);
    if (segment && this.index === index && !this.disposed) this.prefetched = this.attach(segment);
  }

  pause(seconds = 0) {
    this.wanted = false;
    this.needsFadeIn = true;
    clearTimeout(this.pauseTimer);
    const slot = this.current;
    if (!slot) return;
    fadeGain(this.envelope.gain, 0, this.ctx.currentTime, seconds);
    if (!seconds || slot.media.paused) {
      slot.media.pause();
      return;
    }
    this.pauseTimer = setTimeout(() => slot.media.pause(), seconds * 1000);
  }

  seek(seconds) {
    if (this.current) this.current.media.currentTime = Math.min(seconds, Math.max(0, this.duration - .01));
  }

  dispose() {
    this.disposed = true;
    this.pause();
    this.release(this.current);
    this.release(this.prefetched);
    this.current = this.prefetched = null;
    this.envelope.disconnect();
    this.gain.disconnect();
    if (this.id) request("stop", { id: this.id }).catch(() => {});
  }

  abandon() {
    if (this.id) navigator.sendBeacon("/api/club/stop",
      new Blob([JSON.stringify({ id: this.id })], { type: "application/json" }));
  }
}
