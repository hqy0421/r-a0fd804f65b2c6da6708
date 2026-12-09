const initialPeriod = 1000 / 60;

export const BUDGET_LIMITS = Object.freeze({
  cap: { min: 1, max: 22 },
  reserve: { min: 0, max: 12 },
  maxSlices: { min: 1, max: 64 }
});

export function validateBudgetConfig({ cap, reserve } = {}) {
  if (!Number.isFinite(cap) || cap < BUDGET_LIMITS.cap.min || cap > BUDGET_LIMITS.cap.max) {
    throw new RangeError("Frame work cap must be 1–22 ms");
  }
  if (!Number.isFinite(reserve) || reserve < BUDGET_LIMITS.reserve.min || reserve > BUDGET_LIMITS.reserve.max) {
    throw new RangeError("Paint reserve must be 0–12 ms");
  }
  return { cap, reserve };
}

export class Cadence {
  constructor() {
    this.previous = null;
    this.samples = [];
  }

  observe(stamp) {
    const gap = this.previous === null ? null : stamp - this.previous;
    this.previous = stamp;
    if (gap !== null && gap >= 6 && gap <= 25) {
      this.samples.push(gap);
      if (this.samples.length > 36) this.samples.shift();
    }
    const period = this.period;
    const missed = gap === null || gap <= period * 1.5
      ? 0
      : Math.max(0, Math.round(gap / period) - 1);
    return { gap, missed, period };
  }

  get period() {
    if (this.samples.length < 4) return initialPeriod;
    const sorted = this.samples.slice().sort((a, b) => a - b);
    return sorted[Math.floor((sorted.length - 1) * 0.35)];
  }

  reset() {
    this.previous = null;
    this.samples.length = 0;
  }

  markIdle() {
    this.previous = null;
  }
}

export class FrameBudget {
  constructor(config = {}) {
    this.predictions = new Map();
    this.configure(config);
  }

  configure({ cap = 8, reserve = 3 } = {}) {
    validateBudgetConfig({ cap, reserve });
    this.cap = cap;
    this.reserve = reserve;
  }

  open(period, start) {
    const limit = Math.min(this.cap, Math.max(0.75, period - this.reserve));
    return { start, limit, deadline: start + limit };
  }

  allows(window, now, ticket, steps) {
    const free = window.deadline - now;
    if (steps === 0) return free > 0;
    return free >= this.predict(ticket.kind);
  }

  predict(kind) {
    return this.predictions.get(kind) ?? (kind === "commit" ? 1.25 : 0.55);
  }

  observe(kind, elapsed) {
    const sample = Math.max(0.05, elapsed);
    const previous = this.predict(kind);
    const next = previous * 0.66 + sample * 0.34;
    this.predictions.set(kind, Math.max(sample * 0.52, next));
  }
}
