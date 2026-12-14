/**
 * Límit de peticions per finestra fixa, en memòria. Suficient per a una sola instància de l'API;
 * amb diverses instàncies, cal posar el límit també al proxy invers (vegeu docs/seguretat.md).
 */
export interface RateLimitOptions {
  /** Peticions permeses per finestra. */
  max: number;
  windowMs: number;
}

export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = 0;

  constructor(private readonly opts: RateLimitOptions, private readonly now: () => number = Date.now) {}

  /** Retorna els segons que cal esperar si se supera el límit, o 0 si la petició es permet. */
  hit(key: string): number {
    const t = this.now();
    if (t - this.lastSweep > this.opts.windowMs) this.sweep(t);
    const e = this.hits.get(key);
    if (!e || e.resetAt <= t) {
      this.hits.set(key, { count: 1, resetAt: t + this.opts.windowMs });
      return 0;
    }
    e.count += 1;
    return e.count > this.opts.max ? Math.ceil((e.resetAt - t) / 1000) : 0;
  }

  /** Indica si la clau ja ha superat el límit, sense comptar cap petició. */
  blocked(key: string): number {
    const e = this.hits.get(key);
    const t = this.now();
    return e && e.resetAt > t && e.count >= this.opts.max ? Math.ceil((e.resetAt - t) / 1000) : 0;
  }

  private sweep(t: number): void {
    this.lastSweep = t;
    for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
  }
}
