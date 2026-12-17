export interface ProbeCacheOptions {
  positiveMs: number;
  negativeMs: number;
  now?: () => number;
}

/** Caches an async probe, expiring negative results sooner than positive ones. */
export class ProbeCache<T> {
  private entry: { value: T; positive: boolean; at: number } | undefined;
  private inFlight: Promise<T> | undefined;
  private generation = 0;

  constructor(private readonly options: ProbeCacheOptions) {}

  async get(probe: () => Promise<T>, isPositive: (value: T) => boolean): Promise<T> {
    const now = this.options.now ?? Date.now;
    const cached = this.entry;
    if (cached && now() - cached.at < (cached.positive ? this.options.positiveMs : this.options.negativeMs)) {
      return cached.value;
    }
    if (this.inFlight) return this.inFlight;

    const generation = this.generation;
    const pending = probe().then(value => {
      if (generation === this.generation) {
        this.entry = { value, positive: isPositive(value), at: now() };
      }
      return value;
    }).finally(() => {
      if (this.inFlight === pending) this.inFlight = undefined;
    });
    this.inFlight = pending;
    return pending;
  }

  clear(): void {
    this.generation += 1;
    this.entry = undefined;
    this.inFlight = undefined;
  }
}
