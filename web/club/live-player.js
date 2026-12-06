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
  constructor(context, level, artists, minutes, update) {
    this.ctx = context;
    this.level = level;
    this.artists = artists;
    this.minutes = minutes;
    this.update = update;
    this.index = 0;
    this.previousSeconds = 0;
    this.gain = context.createGain();
    this.gain.gain.value = level;
    this.gain.connect(context.destination);
  }

  get duration() { return this.current?.segment.seconds || 0; }
  get playing() { return Boolean(this.current && !this.current.media.paused && !this.current.media.ended); }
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
    node.connect(this.gain);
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
      if (state.state === "error") throw new Error(state.error || "Unable to generate the next segment.");
      if (state.state === "stopped") return null;
      if (state.segments[index]) return state.segments[index];
      await new Promise((resolve) => setTimeout(resolve, 1400));
    }
    return null;
  }

  async play() {
    this.wanted = true;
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
    this.current = next || this.attach(segment);
    this.prefetched = null;
    this.current.media.onended = () => {
      this.previousSeconds += this.duration;
      this.index++;
      this.release(this.current);
      this.current = null;
      if (this.index === this.total) {
        this.update({ ended: true });
      } else if (this.wanted) {
        this.update({ waiting: true });
        this.play().catch((error) => this.update({ error: error.message }));
      }
    };
    await this.startCurrent();
  }

  async startCurrent() {
    const slot = this.current;
    await slot.media.play();
    if (this.disposed || slot !== this.current) return;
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

  pause() {
    this.wanted = false;
    this.current?.media.pause();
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
    this.gain.disconnect();
    if (this.id) request("stop", { id: this.id }).catch(() => {});
  }

  abandon() {
    if (this.id) navigator.sendBeacon("/api/club/stop",
      new Blob([JSON.stringify({ id: this.id })], { type: "application/json" }));
  }
}
