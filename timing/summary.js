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

export function summarize({ frames, entries, events }) {
  const gaps = [];
  const costs = [];
  const byLane = new Map();
  const stops = {};
  let missed = 0;
  let over = 0;
  let long = 0;
  let commits = 0;
  let paint = 0;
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
    byLane: [...byLane.values()]
  };
}

export function describeFrame(detail) {
  const { frame, begin, end, entries } = detail;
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
    renderingTime: coveredTime(rendering, begin, end)
  };
}
