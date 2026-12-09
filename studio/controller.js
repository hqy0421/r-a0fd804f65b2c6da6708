import { EditDesk } from "../editor/desk.js";
import { EditReplay } from "../editor/replay.js";
import { TextMeter } from "../layout/measure.js";
import { PreviewCoordinator } from "../preview/coordinator.js";
import { ProofShelf } from "../preview/proofs.js";
import { FrameDriver, browserClock } from "../scheduler/driver.js";
import { DrawBudgetGovernor } from "../scheduler/governor.js";
import { FrameLedger } from "../timing/ledger.js";
import { MainThreadLoad } from "../timing/load.js";
import { BrowserObserver } from "../timing/observer.js";
import { measureProofDraw } from "../timing/proof-draw.js";
import { PresentationWatch } from "../timing/presentation.js";

function timerClock(window) {
  return {
    now: () => window.performance.now(),
    wait: (callback, delay) => window.setTimeout(callback, delay),
    cancel: token => window.clearTimeout(token)
  };
}

export class StudioController {
  constructor(window, stories) {
    this.window = window;
    this.clock = browserClock(window);
    this.desk = new EditDesk(stories);
    this.driver = new FrameDriver(this.clock);
    this.meter = TextMeter.fromCanvas(window.document);
    this.preview = new PreviewCoordinator(this.desk, this.driver, this.meter);
    this.shelf = new ProofShelf();
    this.ledger = new FrameLedger();
    this.governor = new DrawBudgetGovernor({
      apply: quota => {
        this.driver.budget.configure({ cap: quota.cap, reserve: quota.reserve });
        this.driver.maxSlices = quota.maxSlices;
      }
    });
    this.listeners = new Set();
    this.observer = new BrowserObserver(window, entry => {
      this.ledger.browser(entry);
      this.emit({ type: "observation" });
    });
    this.replay = new EditReplay(timerClock(window), this.desk, replay => {
      this.mark("replay", replay.at, { replay });
    });
    this.load = new MainThreadLoad(window, (type, at, value) => this.mark(type, at, value));
    this.presentation = new PresentationWatch(this.clock, (type, at, value) => this.mark(type, at, value));
    this.cleanups = [
      this.driver.listen(event => {
        if (event.type === "visibility" && event.hidden) this.presentation.close("hidden");
        this.ledger.record(event);
        this.emit(event);
      }),
      this.desk.subscribe(event => {
        if (event.type === "edit") {
          this.mark("edit", this.clock.now(), {
            story: event.id,
            revision: event.next.revision,
            change: event.change
          });
        } else {
          this.mark("focus", this.clock.now(), { story: event.id, previous: event.previous });
        }
      }),
      this.preview.listen((event, state) => {
        if (event.type !== "progress") this.mark("proof-" + event.type, this.clock.now(), {
          story: state.id,
          revision: state.target,
          frame: event.frame
        });
      })
    ];
  }

  start() {
    this.observer.start();
    this.preview.start();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event) {
    for (const listener of [...this.listeners]) listener(event);
  }

  mark(type, at, fields = {}) {
    const event = { type, at, ...fields };
    this.ledger.record(event);
    this.emit(event);
  }

  mounted(event, edition, page) {
    const at = this.clock.now();
    if (!edition) {
      this.presentation.close("unmounted");
      return;
    }
    this.mark("mounted", at, {
      story: edition.id,
      revision: edition.revision,
      frame: event?.frame ?? null,
      page
    });
    this.presentation.mount({ story: edition.id, revision: edition.revision, frame: event?.frame ?? null, page, at });
  }

  isPaused() {
    return this.driver.paused;
  }

  pause(paused) {
    this.driver.pause(paused);
    this.mark(paused ? "pause" : "resume", this.clock.now());
  }

  configure(config) {
    const at = this.clock.now();
    const adjustment = this.governor.setBaseline(config, this.driver.frame, at);
    this.ledger.recordAdjustment(adjustment);
    this.mark("budget", at, { cap: adjustment.to.cap, reserve: adjustment.to.reserve });
    this.emit(adjustment);
  }

  /**
   * Time a proof page mount and feed the measured cost into the draw-adaptive
   * budget. This is the ONLY entry point that can move the reserve/slice quota;
   * pulse workloads and browser long-task observations never call it.
   */
  recordProofDraw(fields, mount) {
    const { draw } = measureProofDraw(this.clock, { frame: this.driver.frame, ...fields }, mount);
    const adjustment = this.governor.observeDraw(draw, this.driver.frame);
    this.ledger.recordDraw(draw);
    if (adjustment) this.ledger.recordAdjustment(adjustment);
    this.emit({ type: "proof-draw", draw });
    if (adjustment) this.emit(adjustment);
    return draw;
  }

  budgetState() {
    return this.governor.snapshot();
  }

  runReplay(script, rate) {
    return this.replay.run(script, rate);
  }

  stopReplay() {
    this.replay.stop();
  }

  startLoad(config) {
    return this.load.start(config);
  }

  stopLoad() {
    this.load.stop();
  }

  clear() {
    this.governor.reset();
    this.ledger.reset(this.clock.now(), this.driver.frame);
  }

  trace() {
    return this.ledger.interval();
  }

  frame(number) {
    return this.ledger.frame(number);
  }

  details() {
    return {
      queue: this.driver.queue.snapshot(),
      metrics: this.meter.stats(),
      support: this.observer.support,
      budget: this.governor.snapshot()
    };
  }

  close() {
    this.stopReplay();
    this.stopLoad();
    this.observer.close();
    this.presentation.close();
    for (const cleanup of this.cleanups) cleanup();
    this.preview.close();
    this.driver.dispose();
    this.listeners.clear();
  }
}
