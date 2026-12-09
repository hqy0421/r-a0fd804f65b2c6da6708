function trim(list, limit) {
  if (list.length > limit) list.splice(0, list.length - limit);
}

export class FrameLedger {
  constructor(capacity = 240) {
    this.capacity = capacity;
    this.frames = [];
    this.entries = [];
    this.events = [];
    this.draws = [];
    this.budgetAdjustments = [];
    this.origin = 0;
    this.baseline = 0;
  }

  reset(now, frame) {
    this.frames.length = 0;
    this.entries.length = 0;
    this.events.length = 0;
    this.draws.length = 0;
    this.budgetAdjustments.length = 0;
    this.origin = now;
    this.baseline = frame;
  }

  record(event) {
    if (event.type === "frame") {
      this.frames.push(event);
      trim(this.frames, this.capacity);
      return;
    }
    this.events.push(event);
    trim(this.events, this.capacity);
  }

  recordDraw(draw) {
    this.draws.push(draw);
    trim(this.draws, this.capacity * 2);
  }

  recordAdjustment(adjustment) {
    this.budgetAdjustments.push(adjustment);
    trim(this.budgetAdjustments, this.capacity);
  }

  browser(entry) {
    if (entry.start < this.origin) return;
    const duplicate = this.entries.some(item =>
      item.type === entry.type && item.name === entry.name &&
      item.start === entry.start && item.duration === entry.duration);
    if (duplicate) return;
    this.entries.push(entry);
    trim(this.entries, this.capacity * 2);
  }

  interval(begin = this.origin, end = Infinity) {
    const inWindow = item => item.at >= begin && item.at < end;
    return {
      origin: this.origin,
      baseline: this.baseline,
      frames: this.frames.filter(item => item.stamp >= begin && item.stamp < end),
      entries: this.entries.filter(item => item.start < end && item.start + item.duration >= begin),
      events: this.events.filter(inWindow),
      draws: this.draws.filter(inWindow),
      budgetAdjustments: this.budgetAdjustments.filter(inWindow)
    };
  }

  frame(number) {
    const frame = this.frames.find(item => item.frame === number);
    if (!frame) return null;
    const previous = this.frames.find(item => item.frame === number - 1);
    const following = this.frames.find(item => item.frame === number + 1);
    const edge = Math.max(this.origin, previous?.stamp ?? frame.stamp);
    const finish = Math.max(frame.end, following?.stamp ?? frame.stamp + frame.period);
    const window = this.interval(edge, finish);
    // Draws are stamped with the performance clock and usually fall inside the
    // frame window; also keep every draw explicitly tagged with this frame.
    const draws = new Map(window.draws.map(draw => [draw.id, draw]));
    for (const draw of this.draws) {
      if (draw.frame === number) draws.set(draw.id, draw);
    }
    return {
      frame,
      begin: edge,
      end: finish,
      entries: window.entries,
      events: window.events,
      draws: [...draws.values()]
    };
  }
}
