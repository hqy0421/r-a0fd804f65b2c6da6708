function percentile(sorted, q) {
  if (!sorted.length) return null;
  const offset = (sorted.length - 1) * q;
  const low = Math.floor(offset);
  const high = Math.ceil(offset);
  return sorted[low] + (sorted[high] - sorted[low]) * (offset - low);
}

export function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return {
    count: sorted.length,
    median: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    max: sorted.at(-1) ?? null
  };
}

export function coveredTime(intervals, begin, end) {
  const clipped = intervals
    .map(([left, right]) => [Math.max(begin, left), Math.min(end, right)])
    .filter(([left, right]) => right > left)
    .sort((a, b) => a[0] - b[0]);
  let cursor = begin;
  let total = 0;
  for (const [left, right] of clipped) {
    const start = Math.max(left, cursor);
    total += Math.max(0, right - start);
    cursor = Math.max(cursor, right);
  }
  return total;
}

export function summarize({ frames, entries, events, draws = [] }) {
  const gaps = [];
  const costs = [];
  const byLane = new Map();
  const stops = {};
  let missed = 0;
  let over = 0;
  let long = 0;
  let commits = 0;
  let paint = 0;
  let drawTime = 0;
  for (const frame of frames) {
    if (frame.gap !== null) gaps.push(frame.gap);
    costs.push(frame.end - frame.start);
    missed += frame.missed;
    if (frame.end > frame.deadline) over++;
    stops[frame.stop] = (stops[frame.stop] ?? 0) + 1;
    for (const slice of frame.slices) {
      const lane = byLane.get(slice.lane) ?? { lane: slice.lane, count: 0, spent: 0, errors: 0 };
      lane.count++;
      lane.spent += slice.end - slice.start;
      if (slice.error) lane.errors++;
      byLane.set(slice.lane, lane);
    }
  }
  for (const entry of entries) {
    if (entry.type === "longtask") long++;
    if (entry.type === "paint") paint++;
  }
  for (const event of events) {
    if (event.type === "mounted") commits++;
  }
  for (const draw of draws) {
    if (Number.isFinite(draw.duration)) drawTime += draw.duration;
  }
  return {
    frames: frames.length,
    gaps: distribution(gaps),
    costs: distribution(costs),
    over,
    missed,
    long,
    commits,
    paint,
    stops,
    byLane: [...byLane.values()],
    draws: draws.length,
    drawTime: Math.round(drawTime * 100) / 100,
    drawCost: distribution(draws.map(draw => draw.duration))
  };
}

export function describeFrame(detail) {
  const { frame, begin, end, entries, draws = [] } = detail;
  const work = frame.slices.map(slice => [slice.start, slice.end]);
  const long = entries
    .filter(entry => entry.type === "longtask")
    .map(entry => [entry.start, entry.start + entry.duration]);
  const rendering = entries
    .filter(entry => entry.type === "long-animation-frame" && entry.renderStart > 0)
    .map(entry => [entry.renderStart, entry.start + entry.duration]);
  return {
    ...detail,
    workTime: coveredTime(work, begin, end),
    longTime: coveredTime(long, begin, end),
    renderingTime: coveredTime(rendering, begin, end),
    drawTime: Math.round(draws.reduce((sum, draw) => sum + (Number.isFinite(draw.duration) ? draw.duration : 0), 0) * 100) / 100
  };
}

const QUOTA_FIELDS = ["cap", "reserve", "maxSlices", "limit"];

function frameQuota(frame) {
  return frame.quota ?? {
    cap: null,
    reserve: null,
    maxSlices: null,
    limit: frame.limit ?? null
  };
}

function quotaSlice(quota, fields) {
  return Object.fromEntries(fields.map(field => [field, quota[field] ?? null]));
}

function matchAdjustment(adjustments, frameNumber) {
  const exact = adjustments.filter(item => item.effectiveFrame === frameNumber);
  if (exact.length) return exact.at(-1);
  const applicable = adjustments.filter(item => item.effectiveFrame <= frameNumber);
  return applicable.at(-1) ?? null;
}

function unknownTrigger(reason) {
  return { status: "unknown", evidence: null, reason };
}

/**
 * Reconciles the per-frame quota actually emitted by the driver with the
 * budget-adjustment ledger. Each entry answers two audit questions:
 *   1. which frame number first carried a different quota;
 *   2. which proof measurement (or manual action) triggered it.
 * A quota change with no matching proof evidence is explicitly `unknown`.
 */
export function buildQuotaAudit({ frames = [], budgetAdjustments = [] } = {}) {
  const changes = [];
  let previous = null;
  for (const frame of frames) {
    const quota = frameQuota(frame);
    if (previous) {
      const changed = QUOTA_FIELDS.filter(field => quota[field] !== previous[field]);
      if (changed.length) {
        const adjustment = matchAdjustment(budgetAdjustments, frame.frame);
        const trigger = adjustment?.cause ?? unknownTrigger("No budget adjustment recorded for this quota change");
        changes.push({
          frame: frame.frame,
          at: frame.start ?? null,
          changed,
          from: quotaSlice(previous, changed),
          to: quotaSlice(quota, changed),
          // Full snapshots so an auditor can read every column's before/after
          // even when a change touched only some quota fields.
          quotaFrom: { ...previous },
          quotaTo: { ...quota },
          limitFrom: previous.limit ?? null,
          limitTo: quota.limit ?? null,
          adjustmentId: adjustment?.id ?? null,
          trigger
        });
      }
    }
    previous = quota;
  }
  return changes;
}

export function buildTracePayload(trace, { support = {}, budget = null } = {}) {
  return {
    ...trace,
    capturedAt: new Date().toISOString(),
    support,
    summary: summarize(trace),
    budget,
    quotaChanges: buildQuotaAudit(trace)
  };
}
