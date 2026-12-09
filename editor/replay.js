function cloneValue(value) {
  if (!value || typeof value !== "object") return value;
  return Object.freeze({ ...value });
}

export function makeScript(title, description, commands) {
  let last = -1;
  if (!commands.length) throw new RangeError("An edit sequence needs commands");
  const steps = commands.map(command => {
    if (!Number.isFinite(command.at) || command.at < 0 || command.at < last) {
      throw new RangeError("Edit sequence offsets must be ordered and non-negative");
    }
    if (typeof command.story !== "string" || !command.kind) {
      throw new TypeError("A sequence command needs a story and an action");
    }
    last = command.at;
    return Object.freeze({ ...command, value: cloneValue(command.value) });
  });
  return Object.freeze({
    title,
    description,
    steps: Object.freeze(steps),
    duration: last
  });
}

export function applyReplayCommand(desk, step) {
  const story = desk.get(step.story);
  switch (step.kind) {
    case "select":
      desk.select(step.story);
      return desk.get();
    case "append": {
      const byId = step.blockId ? story.blocks.find(block => block.id === step.blockId) : null;
      const block = byId ?? story.blocks.find(item => item.role === "body") ?? story.blocks[0];
      return desk.apply({
        kind: "paragraph",
        blockId: block.id,
        value: { text: block.text + step.value }
      }, step.story);
    }
    case "shift-width": {
      const min = 240;
      const max = 920;
      const width = story.format.width + step.value;
      return desk.apply({
        kind: "format",
        value: { width: width < min || width > max ? story.format.width - step.value : width }
      }, step.story);
    }
    case "undo":
    case "redo":
      return desk.travel(step.kind, step.story);
    default:
      return desk.apply(step, step.story);
  }
}

export class EditReplay {
  constructor(clock, desk, report) {
    this.clock = clock;
    this.desk = desk;
    this.report = report;
    this.active = null;
    this.runId = 0;
  }

  run(script, rate) {
    if (!Number.isFinite(rate) || rate < 0.25 || rate > 4) throw new RangeError("Invalid replay speed");
    this.stop("replaced");
    const run = {
      id: ++this.runId,
      script,
      rate,
      started: this.clock.now(),
      position: 0,
      token: null
    };
    this.active = run;
    this.describe("start", run);
    this.arm(run);
    return run.id;
  }

  arm(run) {
    if (this.active !== run) return;
    const step = run.script.steps[run.position];
    if (!step) {
      this.active = null;
      this.describe("finish", run);
      return;
    }
    const target = run.started + step.at / run.rate;
    run.token = this.clock.wait(() => this.advance(run, step, target), Math.max(0, target - this.clock.now()));
  }

  advance(run, step, target) {
    if (this.active !== run) return;
    run.token = null;
    let revision;
    try {
      revision = applyReplayCommand(this.desk, step).revision;
    } catch (error) {
      this.active = null;
      this.describe("error", run, { error: String(error.message ?? error) });
      return;
    }
    run.position++;
    this.describe("step", run, { story: step.story, revision, lag: this.clock.now() - target });
    this.arm(run);
  }

  describe(state, run, extra = {}) {
    this.report({
      state,
      id: run.id,
      title: run.script.title,
      at: this.clock.now(),
      position: run.position,
      length: run.script.steps.length,
      ...extra
    });
  }

  stop(reason = "stopped") {
    const run = this.active;
    if (!run) return false;
    this.active = null;
    if (run.token !== null) this.clock.cancel(run.token);
    this.describe("stop", run, { reason });
    return true;
  }
}
