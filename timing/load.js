export class MainThreadLoad {
  constructor(window, mark) {
    this.window = window;
    this.mark = mark;
    this.timer = null;
    this.run = null;
    this.count = 0;
  }

  start({ delay = 80, work = 22, pulses = 5 } = {}) {
    if (![delay, work, pulses].every(Number.isFinite) ||
      delay < 12 || delay > 1500 || work < 1 || work > 90 ||
      !Number.isInteger(pulses) || pulses < 1 || pulses > 24) {
      throw new RangeError("Use 12–1500 ms between pulses, 1–90 ms of work and 1–24 pulses");
    }
    this.stop();
    this.run = { delay, work, pulses, index: 0, id: ++this.count };
    this.arm(this.run);
    return this.run.id;
  }

  arm(run) {
    this.timer = this.window.setTimeout(() => this.pulse(run), run.delay);
  }

  pulse(run) {
    if (this.run !== run) return;
    this.timer = null;
    const start = this.window.performance.now();
    let checksum = 0;
    let end = start;
    do {
      for (let number = 1; number <= 120; number++) {
        checksum = (checksum + Math.imul(number, number + checksum)) >>> 0;
      }
      end = this.window.performance.now();
    } while (end - start < run.work);
    this.mark("load", start, { end, id: run.id, pulse: ++run.index, checksum });
    if (this.run !== run) return;
    if (run.index < run.pulses) this.arm(run);
    else {
      this.run = null;
      this.mark("load-end", end, { id: run.id });
    }
  }

  stop() {
    if (this.timer !== null) this.window.clearTimeout(this.timer);
    if (this.run) this.mark("load-stop", this.window.performance.now(), { id: this.run.id });
    this.timer = null;
    this.run = null;
  }
}
