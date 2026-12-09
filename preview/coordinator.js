import { LayoutPlan } from "./plan.js";

export class PreviewCoordinator {
  constructor(desk, driver, meter, options = {}) {
    this.desk = desk;
    this.driver = driver;
    this.meter = meter;
    this.chunk = options.chunk ?? 2;
    this.states = new Map();
    this.listeners = new Set();
    this.unsubscribe = desk.subscribe(event => {
      if (event.type === "edit") this.schedule(event.next, this.pickLane(event.id, event.change));
    });
  }

  start() {
    for (const story of this.desk.stories.values()) {
      this.schedule(story, this.pickLane(story.id, "initial"));
    }
  }

  pickLane(id, change) {
    if (id !== this.desk.selected) return "background";
    return change === "paragraph" || change === "title" ? "input" : "proof";
  }

  listen(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get(id = this.desk.selected) {
    return this.states.get(id) ?? null;
  }

  emit(type, state, extra = {}) {
    const event = { type, id: state.id, revision: state.target, ...extra };
    for (const listener of [...this.listeners]) listener(event, state);
  }

  isCurrent(state) {
    return this.get(state.id) === state && this.desk.get(state.id).revision === state.target;
  }

  schedule(story, lane) {
    const old = this.get(story.id);
    this.driver.cancelOwner(story.id);
    const plan = new LayoutPlan(story, this.meter, this.chunk);
    const state = {
      id: story.id,
      target: story.revision,
      edition: old?.edition ?? null,
      phase: "queued",
      error: null,
      progress: plan.progress
    };
    this.states.set(story.id, state);
    const fail = error => {
      if (!this.isCurrent(state)) return;
      state.phase = "failed";
      state.error = String(error.message ?? error);
      this.emit("failed", state);
    };
    this.driver.submit({
      owner: story.id,
      revision: story.revision,
      lane,
      kind: "layout",
      fail,
      step: window => {
        if (!this.isCurrent(state)) return true;
        state.phase = "layout";
        const done = plan.run(window);
        state.progress = plan.progress;
        if (done) {
          state.phase = "ready";
          this.scheduleCommit(state, plan, lane, fail);
        }
        this.emit("progress", state, { frame: window.frame });
        return done;
      }
    });
    this.emit("queued", state);
  }

  scheduleCommit(state, plan, lane, fail) {
    this.driver.submit({
      owner: state.id,
      revision: state.target,
      lane,
      kind: "commit",
      fail,
      step: window => {
        if (!this.isCurrent(state)) return true;
        const edition = plan.finish();
        state.edition = edition;
        state.phase = "complete";
        this.emit("complete", state, { frame: window.frame });
        return true;
      }
    });
  }

  retry(id) {
    const story = this.desk.get(id);
    if (this.get(id)?.phase !== "failed") return false;
    this.schedule(story, this.pickLane(id, "retry"));
    return true;
  }

  close() {
    this.unsubscribe();
    for (const id of this.states.keys()) this.driver.cancelOwner(id);
    this.states.clear();
    this.listeners.clear();
  }
}
