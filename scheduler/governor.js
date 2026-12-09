import { validateBudgetConfig } from "./budget.js";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const round2 = value => Math.round(value * 100) / 100;

/**
 * The ordinary frame quota every proof returns to once simple proofs are
 * mounted again. `maxSlices` is the per-frame cooperative slice ceiling; the
 * driver's historical safety limit is 64.
 */
export const NORMAL_QUOTA = Object.freeze({ cap: 8, reserve: 3, maxSlices: 64 });

/**
 * Pressure profiles. Reserve grows with the measured proof draw so the browser
 * keeps painting time; cap and the same-frame slice ceiling shrink so layout
 * work stops抢占ing the frame while a complex proof is on screen.
 */
export const PRESSURE_LEVELS = Object.freeze({
  normal: { rank: 0, capDelta: 0, reserveDelta: 0, maxSlices: 64, label: "Normal budget" },
  elevated: { rank: 1, capDelta: -1, reserveDelta: 2, maxSlices: 6, label: "Measured proof draw above normal" },
  heavy: { rank: 2, capDelta: -2, reserveDelta: 5, maxSlices: 4, label: "Complex proof draw · fewer same-frame slices" },
  critical: { rank: 3, capDelta: -3, reserveDelta: 8, maxSlices: 2, label: "Sustained heavy proof draw · minimal preemption" }
});

export const LEVEL_ORDER = ["normal", "elevated", "heavy", "critical"];

/**
 * Duration bands in milliseconds of the *measured* proof-page mount. The EMA
 * smooths repeated mounts; entry/exit thresholds differ to add hysteresis so a
 * single cheap page does not immediately restore the budget mid-sequence.
 */
export const DEFAULT_POLICY = Object.freeze({
  emaWeight: 0.6,
  riseStreakBoost: 2,
  enter: { elevated: 1.6, heavy: 3.8, critical: 7.5 },
  exit: { elevated: 1.1, heavy: 2.7, critical: 5.6 }
});

function escalate(level) {
  const index = LEVEL_ORDER.indexOf(level);
  return LEVEL_ORDER[Math.min(LEVEL_ORDER.length - 1, index + 1)];
}

/**
 * Decides the effective frame quota from proof-draw measurements only.
 *
 * Main-thread pulses, long-task entries and replay timers are deliberately
 * not inputs: nothing outside `observeDraw` can raise the reserve. Every quota
 * change is returned as an adjustment record carrying the exact proof
 * measurement that triggered it (or an explicit `unknown` cause when the
 * evidence is missing).
 */
export class DrawBudgetGovernor {
  constructor({ baseline = NORMAL_QUOTA, policy = DEFAULT_POLICY, apply = () => {} } = {}) {
    validateBudgetConfig(baseline);
    if (!Number.isFinite(baseline.maxSlices) || baseline.maxSlices < 1 || baseline.maxSlices > 64) {
      throw new RangeError("Frame slice ceiling must be 1–64");
    }
    this.baseline = { ...baseline };
    this.policy = { ...DEFAULT_POLICY, ...policy, enter: { ...DEFAULT_POLICY.enter, ...policy.enter }, exit: { ...DEFAULT_POLICY.exit, ...policy.exit } };
    this.applyProfile = apply;
    this.sequence = 0;
    this.history = [];
    this.level = "normal";
    this.ema = null;
    this.lastDuration = null;
    this.riseStreak = 0;
    this.drawCount = 0;
    this.applied = this.profileFor("normal");
  }

  profileFor(level) {
    const profile = PRESSURE_LEVELS[level] ?? PRESSURE_LEVELS.normal;
    return {
      cap: round2(clamp(this.baseline.cap + profile.capDelta, 1, 22)),
      reserve: round2(clamp(this.baseline.reserve + profile.reserveDelta, 0, 12)),
      maxSlices: Math.min(this.baseline.maxSlices, profile.maxSlices)
    };
  }

  snapshot() {
    return {
      level: this.level,
      mode: this.level,
      baseline: { ...this.baseline },
      current: { ...this.applied },
      ema: this.ema === null ? null : round2(this.ema),
      lastDuration: this.lastDuration === null ? null : round2(this.lastDuration),
      riseStreak: this.riseStreak,
      drawCount: this.drawCount,
      label: PRESSURE_LEVELS[this.level].label
    };
  }

  /**
   * Consume one canonical proof-draw record. Returns the adjustment record
   * when the effective quota changed, otherwise null. Only records carrying
   * measured draw evidence can move the quota; everything else is ignored so
   * pulses, long tasks and synthetic signals can never raise the reserve.
   */
  observeDraw(draw, frame = 0) {
    if (!draw || draw.evidence !== "measured" ||
      !Number.isFinite(draw.duration) || draw.duration < 0) {
      return null;
    }
    this.drawCount++;
    const duration = draw.duration;
    if (this.lastDuration !== null && duration > this.lastDuration) this.riseStreak++;
    else this.riseStreak = 0;
    this.lastDuration = duration;
    this.ema = this.ema === null
      ? duration
      : this.ema * (1 - this.policy.emaWeight) + duration * this.policy.emaWeight;

    const target = this.resolveLevel();
    if (target === this.level && sameQuota(this.applied, this.profileFor(target))) return null;

    const from = { ...this.applied };
    const to = this.profileFor(target);
    const adjustment = {
      id: ++this.sequence,
      type: "budget-adjustment",
      at: Number.isFinite(draw.at) ? draw.at : null,
      frame: Number.isInteger(frame) ? frame : 0,
      effectiveFrame: (Number.isInteger(frame) ? frame : 0) + 1,
      level: target,
      from,
      to,
      policy: {
        ema: round2(this.ema),
        riseStreak: this.riseStreak,
        drawId: draw.id ?? null
      },
      cause: {
        status: "proof-draw",
        evidence: "measured",
        drawId: draw.id ?? null,
        proof: {
          story: draw.story ?? null,
          revision: draw.revision ?? null,
          page: draw.page ?? null,
          proofKey: draw.proofKey ?? null,
          lines: Number.isFinite(draw.lines) ? draw.lines : null,
          nodes: Number.isFinite(draw.nodes) ? draw.nodes : null,
          duration: round2(duration)
        }
      }
    };
    this.level = target;
    this.applied = { ...to };
    this.history.push(adjustment);
    if (this.history.length > 240) this.history.shift();
    this.applyProfile(to);
    return adjustment;
  }

  resolveLevel() {
    const { enter, exit, riseStreakBoost } = this.policy;
    const ema = this.ema ?? 0;
    let band = "normal";
    if (ema >= enter.critical) band = "critical";
    else if (ema >= enter.heavy) band = "heavy";
    else if (ema >= enter.elevated) band = "elevated";

    // A run of strictly rising measured costs on an already costly proof is
    // the "complex drafts keep getting more expensive" signal: tighten one
    // extra notch so same-frame preemption is reduced sooner.
    if (this.riseStreak >= riseStreakBoost && this.lastDuration >= enter.elevated) {
      band = escalate(band);
    }

    const currentRank = PRESSURE_LEVELS[this.level].rank;
    const bandRank = PRESSURE_LEVELS[band].rank;
    if (bandRank < currentRank && ema > exit[this.level]) {
      return this.level;
    }
    return band;
  }

  /**
   * Explicit manual budget form. The entered cap/reserve become the new
   * ordinary baseline; adaptive pressure state restarts from normal and the
   * next measured proof draw may adapt again.
   */
  setBaseline(config, frame = 0, at = null) {
    validateBudgetConfig(config);
    this.baseline = { ...this.baseline, cap: config.cap, reserve: config.reserve };
    this.level = "normal";
    this.ema = null;
    this.lastDuration = null;
    this.riseStreak = 0;
    const from = { ...this.applied };
    const to = this.profileFor("normal");
    const adjustment = {
      id: ++this.sequence,
      type: "budget-adjustment",
      at,
      frame: Number.isInteger(frame) ? frame : 0,
      effectiveFrame: (Number.isInteger(frame) ? frame : 0) + 1,
      level: "manual",
      from,
      to,
      policy: { manual: true },
      cause: {
        status: "manual",
        evidence: "user-configured",
        config: { cap: config.cap, reserve: config.reserve }
      }
    };
    this.applied = { ...to };
    this.history.push(adjustment);
    if (this.history.length > 240) this.history.shift();
    this.applyProfile(to);
    return adjustment;
  }

  /** Clear diagnostic session state and return the driver to the ordinary budget. */
  reset() {
    this.sequence = 0;
    this.history.length = 0;
    this.level = "normal";
    this.ema = null;
    this.lastDuration = null;
    this.riseStreak = 0;
    this.drawCount = 0;
    this.applied = this.profileFor("normal");
    this.applyProfile(this.applied);
    return { ...this.applied };
  }
}

function sameQuota(a, b) {
  return a.cap === b.cap && a.reserve === b.reserve && a.maxSlices === b.maxSlices;
}
