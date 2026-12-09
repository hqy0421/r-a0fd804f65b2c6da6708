import { Cadence, FrameBudget, BUDGET_LIMITS } from "./budget.js";
import { FrameQueue } from "./queue.js";

const defaultMaxSlices = 64;

export function browserClock(window) {
  return {
    request: callback => window.requestAnimationFrame(callback),
    cancel: token => window.cancelAnimationFrame(token),
    now: () => window.performance.now(),
    hidden: () => window.document.hidden,
    subscribe: callback => {
      window.document.addEventListener("visibilitychange", callback);
      return () => window.document.removeEventListener("visibilitychange", callback);
    }
  };
}

export class FrameDriver {
  constructor(clock, config) {
    this.clock = clock;
    this.budget = new FrameBudget(config);
    const configuredSlices = config?.maxSlices ?? defaultMaxSlices;
    if (!Number.isFinite(configuredSlices) ||
      configuredSlices < BUDGET_LIMITS.maxSlices.min ||
      configuredSlices > BUDGET_LIMITS.maxSlices.max) {
      throw new RangeError("Frame slice ceiling must be 1–64");
    }
    this.maxSlices = configuredSlices;
    this.cadence = new Cadence();
    this.queue = new FrameQueue();
    this.frame = 0;
    this.pending = null;
    this.paused = false;
    this.disposed = false;
    this.listeners = new Set();
    this.stopWatching = clock.subscribe(() => this.onVisibility());
  }

  listen(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event) {
    for (const listener of [...this.listeners]) listener(event);
  }

  submit(work) {
    if (this.disposed) throw new Error("The frame driver has closed");
    const id = this.queue.enqueue(work);
    this.wake();
    return id;
  }

  cancelOwner(owner) {
    return this.queue.cancelOwner(owner);
  }

  pause(paused) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.cadence.reset();
    if (paused) this.cancelFrame();
    else this.wake();
  }

  onVisibility() {
    this.cadence.reset();
    if (this.clock.hidden()) this.cancelFrame();
    else this.wake();
    this.emit({ type: "visibility", hidden: this.clock.hidden(), at: this.clock.now() });
  }

  wake() {
    if (this.pending !== null || this.paused || this.disposed || this.clock.hidden()) return;
    if (!this.queue.size) return;
    this.pending = this.clock.request(stamp => this.tick(stamp));
  }

  cancelFrame() {
    if (this.pending === null) return;
    this.clock.cancel(this.pending);
    this.pending = null;
  }

  tick(stamp) {
    this.pending = null;
    if (this.disposed || this.paused || this.clock.hidden()) return;
    const frame = ++this.frame;
    const start = this.clock.now();
    const cadence = this.cadence.observe(stamp);
    const window = this.budget.open(cadence.period, start);
    // Quota in effect for this frame. Adaptation applied mid-frame (for
    // example from a proof mount inside a commit slice) takes effect on the
    // next frame, exactly like the opened window limit.
    const quota = {
      cap: this.budget.cap,
      reserve: this.budget.reserve,
      maxSlices: this.maxSlices,
      limit: window.limit
    };
    const slices = [];
    let stop = "empty";
    try {
      while (this.queue.size && slices.length < this.maxSlices) {
        const ticket = this.queue.next(frame, () => true);
        if (!ticket) {
          stop = "next-frame";
          break;
        }
        const at = this.clock.now();
        if (!this.budget.allows(window, at, ticket, slices.length)) {
          stop = "budget";
          break;
        }
        let done;
        let error = null;
        try {
          done = ticket.step({ frame, stamp, deadline: window.deadline, now: this.clock.now });
        } catch (cause) {
          done = true;
          error = cause;
        }
        const end = this.clock.now();
        const elapsed = end - at;
        this.budget.observe(ticket.kind, elapsed);
        if (done) this.queue.complete(ticket.id);
        else this.queue.defer(ticket, frame, elapsed);
        slices.push({
          id: ticket.id,
          owner: ticket.label ?? ticket.owner,
          revision: ticket.revision,
          kind: ticket.kind,
          lane: ticket.lane,
          start: at,
          end,
          done: Boolean(done),
          error: error ? String(error.message ?? error) : null
        });
        if (error && ticket.fail) ticket.fail(error);
        if (this.paused) {
          stop = "paused";
          break;
        }
      }
      if (this.queue.size && slices.length === this.maxSlices) stop = "step-limit";
    } finally {
      const end = this.clock.now();
      if (!this.queue.size) this.cadence.markIdle();
      this.emit({
        type: "frame",
        frame,
        stamp,
        start,
        end,
        ...cadence,
        limit: window.limit,
        deadline: window.deadline,
        quota,
        slices,
        stop,
        pending: this.queue.size
      });
      this.wake();
    }
  }

  dispose() {
    this.disposed = true;
    this.cancelFrame();
    this.stopWatching();
    this.listeners.clear();
    for (const { id } of this.queue.snapshot()) this.queue.complete(id);
  }
}
