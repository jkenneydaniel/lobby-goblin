// Keep both caches scoped to one controller generation. An invalidated
// request can finish for its caller but cannot publish into a new generation.
export class StatusCache {
  constructor(read, query, now = Date.now) {
    this.read = read;
    this.query = query;
    this.now = now;
    this.clear();
  }

  clear() {
    this.sample = null;
    this.pending = null;
    this.metadata = null;
  }

  recent(maxAge = 10000) {
    return this.sample && this.now() - this.sample.at < maxAge
      ? this.sample.value
      : null;
  }

  async get() {
    const recent = this.recent(3000);
    if (recent) return recent;
    if (this.pending) return this.pending;

    let metadata = this.metadata;
    const telemetry = async (server, world) => {
      const key = JSON.stringify([
        server.Id, server.Image || server.Config?.Image, server.State.StartedAt, world,
      ]);
      const full = metadata?.key !== key || this.now() - metadata.at >= 30000;
      const result = await this.query(server, full);
      if (full) {
        metadata = {key, at: this.now(), seed: result.seed, version: result.version};
      }
      return {...result, seed: metadata.seed, version: metadata.version};
    };

    const pending = this.read(telemetry);
    this.pending = pending;
    try {
      const value = await pending;
      if (this.pending === pending) {
        this.sample = {value, at: this.now()};
        this.metadata = value.ready ? metadata : null;
      }
      return value;
    } finally {
      if (this.pending === pending) this.pending = null;
    }
  }
}
