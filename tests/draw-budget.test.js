import test from "node:test";
import assert from "node:assert/strict";
import { DrawBudgetGovernor, NORMAL_QUOTA } from "../scheduler/governor.js";
import { FrameDriver } from "../scheduler/driver.js";
import { FrameBudget } from "../scheduler/budget.js";
import { FrameLedger } from "../timing/ledger.js";
import { buildQuotaAudit, buildTracePayload, summarize } from "../timing/summary.js";
import { measureProofDraw } from "../timing/proof-draw.js";
import { MainThreadLoad } from "../timing/load.js";

let recordSerial = 0;
function drawRecord(duration, extra = {}) {
  const lines = extra.lines ?? 20;
  return {
    id: ++recordSerial,
    type: "proof-draw",
    evidence: "measured",
    basis: "proof-page-mount",
    at: 1000 + recordSerial,
    frame: 3,
    story: "night-bus",
    revision: 1,
    page: 5,
    proofKey: null,
    lines,
    nodes: lines + 2,
    duration,
    ...extra
  };
}

class ManualClock {
  constructor() {
    this.at = 0;
    this.serial = 0;
    this.callbacks = new Map();
    this.hiddenState = false;
    this.subscribers = new Set();
  }
  now = () => this.at;
  hidden = () => this.hiddenState;
  request = callback => {
    this.callbacks.set(++this.serial, callback);
    return this.serial;
  };
  cancel = token => this.callbacks.delete(token);
  subscribe = callback => {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  };
  advance = value => { this.at += value; };
  tick(gap = 16.7) {
    this.at += gap;
    const callbacks = [...this.callbacks.entries()];
    for (const [id, callback] of callbacks) {
      if (!this.callbacks.delete(id)) continue;
      callback(this.at);
    }
  }
  visibility(hidden) {
    this.hiddenState = hidden;
    for (const callback of this.subscribers) callback();
  }
  drain() {
    let rounds = 0;
    while (this.callbacks.size && rounds < 400) {
      this.tick();
      rounds++;
    }
    assert.ok(rounds < 400, "Work should have drained");
  }
}

function frameEvent(number, quota, extra = {}) {
  return {
    type: "frame", frame: number, stamp: 100 + number * 16.7, start: 100 + number * 16.7,
    end: 102 + number * 16.7, period: 16.7, gap: 16.7, missed: 0,
    limit: quota.limit, deadline: 100 + number * 16.7 + quota.limit,
    quota: { cap: quota.cap, reserve: quota.reserve, maxSlices: quota.maxSlices, limit: quota.limit },
    slices: [], stop: "empty", pending: 0, ...extra
  };
}

test("Governor starts on the ordinary fixed budget and ignores cheap mounts", () => {
  const applied = [];
  const governor = new DrawBudgetGovernor({ apply: quota => applied.push({ ...quota }) });
  assert.deepEqual(governor.snapshot().current, NORMAL_QUOTA);
  assert.equal(governor.observeDraw(drawRecord(0.4), 2), null);
  assert.equal(governor.level, "normal");
  assert.deepEqual(governor.snapshot().current, NORMAL_QUOTA);
  assert.equal(applied.length, 0, "No profile should be applied until a change");
});

test("A heavy measured proof raises the reserve, cuts cap and same-frame slices, and cites the proof", () => {
  const applied = [];
  const governor = new DrawBudgetGovernor({ apply: quota => applied.push({ ...quota }) });
  const draw = drawRecord(9.5, { story: "night-bus", revision: 3, page: 12, proofKey: 7, lines: 23 });
  const adjustment = governor.observeDraw(draw, 40);
  assert.ok(adjustment, "Heavy draw must produce an adjustment");
  assert.equal(adjustment.level, "critical");
  assert.deepEqual(adjustment.to, { cap: 5, reserve: 11, maxSlices: 2 });
  assert.equal(adjustment.from.cap, 8);
  assert.equal(adjustment.effectiveFrame, 41);
  assert.equal(adjustment.frame, 40);
  assert.equal(adjustment.cause.status, "proof-draw");
  assert.equal(adjustment.cause.drawId, draw.id);
  assert.equal(adjustment.cause.proof.story, "night-bus");
  assert.equal(adjustment.cause.proof.revision, 3);
  assert.equal(adjustment.cause.proof.page, 12);
  assert.equal(adjustment.cause.proof.proofKey, 7);
  assert.equal(adjustment.cause.proof.lines, 23);
  assert.equal(adjustment.cause.proof.duration, 9.5);
  assert.deepEqual(applied.at(-1), adjustment.to);
  // The adapted quota must remain valid for the existing budget validator.
  assert.doesNotThrow(() => new FrameBudget(adjustment.to));
  assert.equal(governor.history.length, 1);
});

test("Sustained rising draw costs escalate same-frame preemption reduction", () => {
  const governor = new DrawBudgetGovernor({ apply() {} });
  const first = governor.observeDraw(drawRecord(2.0), 1);
  assert.equal(first.level, "elevated");
  assert.deepEqual(first.to, { cap: 7, reserve: 5, maxSlices: 6 });
  assert.equal(governor.observeDraw(drawRecord(2.2), 2), null, "EMA band stays elevated");
  const third = governor.observeDraw(drawRecord(2.6), 3);
  assert.equal(third.level, "heavy");
  assert.deepEqual(third.to, { cap: 6, reserve: 8, maxSlices: 4 });
  assert.equal(third.policy.riseStreak, 2);
});

test("Simple proof mounts decay the EMA and restore the ordinary budget", () => {
  const governor = new DrawBudgetGovernor({ apply() {} });
  const heavy = governor.observeDraw(drawRecord(9, { story: "night-bus" }), 1);
  assert.equal(heavy.level, "critical");
  const recoveryStory = "tideline";
  const cheap1 = governor.observeDraw(drawRecord(0.2, { story: recoveryStory, revision: 2, page: 1 }), 2);
  assert.equal(cheap1.level, "elevated");
  assert.equal(cheap1.cause.proof.story, recoveryStory);
  assert.equal(governor.observeDraw(drawRecord(0.2, { story: recoveryStory, revision: 2, page: 2 }), 3), null);
  const normal = governor.observeDraw(drawRecord(0.2, { story: recoveryStory, revision: 2, page: 3 }), 4);
  assert.equal(normal.level, "normal");
  assert.deepEqual(normal.to, NORMAL_QUOTA);
  assert.equal(normal.cause.status, "proof-draw");
  assert.equal(normal.cause.proof.story, recoveryStory);
  assert.deepEqual(governor.snapshot().current, NORMAL_QUOTA);
});

test("Records without measured evidence cannot move the budget", () => {
  const governor = new DrawBudgetGovernor({ apply() {} });
  assert.equal(governor.observeDraw({ duration: 40, evidence: "browser-guess" }, 1), null);
  assert.equal(governor.observeDraw({ duration: Number.NaN, evidence: "measured" }, 1), null);
  assert.equal(governor.observeDraw(null, 1), null);
  assert.equal(governor.history.length, 0);
  assert.deepEqual(governor.snapshot().current, NORMAL_QUOTA);
});

test("Manual budget form becomes the new baseline and adapts relative to it", () => {
  const governor = new DrawBudgetGovernor({ apply() {} });
  const manual = governor.setBaseline({ cap: 10, reserve: 6 }, 5, 123);
  assert.equal(manual.cause.status, "manual");
  assert.deepEqual(manual.cause.config, { cap: 10, reserve: 6 });
  assert.deepEqual(manual.to, { cap: 10, reserve: 6, maxSlices: 64 });
  assert.equal(manual.effectiveFrame, 6);
  assert.throws(() => governor.setBaseline({ cap: 30, reserve: 1 }), /work cap/i);
  const heavy = governor.observeDraw(drawRecord(9.5), 6);
  assert.deepEqual(heavy.to, { cap: 7, reserve: 12, maxSlices: 2 }, "Reserve clamps at the validator maximum");
  governor.reset();
  assert.equal(governor.level, "normal");
  assert.deepEqual(governor.snapshot().current, { cap: 10, reserve: 6, maxSlices: 64 });
  assert.equal(governor.history.length, 0);

  const fresh = new DrawBudgetGovernor({ apply() {} });
  fresh.reset();
  assert.deepEqual(fresh.snapshot().current, NORMAL_QUOTA);
});

test("Main-thread pulses are recorded as load events and stay out of the draw budget", () => {
  let time = 0;
  const marks = [];
  let timerCallback = null;
  const window = {
    performance: { now: () => (time += 1) },
    setTimeout: callback => { timerCallback = callback; return 1; },
    clearTimeout: () => { timerCallback = null; }
  };
  const load = new MainThreadLoad(window, (type, at, value) => marks.push({ type, at, value }));
  load.start({ delay: 12, work: 1, pulses: 2 });
  timerCallback();
  timerCallback();
  const pulseMarks = marks.filter(mark => mark.type === "load");
  assert.equal(pulseMarks.length, 2);
  assert.equal(marks.some(mark => mark.type === "load-end"), true);
  // Pulse evidence carries workload identity only — never a proof attribution.
  for (const mark of pulseMarks) {
    assert.equal(mark.value.story, undefined);
    assert.equal(mark.value.revision, undefined);
    assert.ok(mark.value.pulse >= 1);
  }
  // The ledger files them as generic events; the draw/adjustment ledgers and
  // the governor remain untouched by this unrelated workload.
  const ledger = new FrameLedger();
  for (const mark of marks) ledger.record({ type: mark.type, at: mark.at, ...mark.value });
  assert.equal(ledger.events.length, marks.length);
  assert.equal(ledger.draws.length, 0);
  assert.equal(ledger.budgetAdjustments.length, 0);
  const governor = new DrawBudgetGovernor({ apply() {} });
  assert.equal(governor.history.length, 0);
  assert.deepEqual(governor.snapshot().current, NORMAL_QUOTA);
  load.stop();
});

test("Quota audit reconciles frame quota changes with proof triggers and marks gaps unknown", () => {
  const frames = [
    frameEvent(1, { cap: 8, reserve: 3, maxSlices: 64, limit: 8 }),
    frameEvent(2, { cap: 7, reserve: 5, maxSlices: 6, limit: 7 }),
    frameEvent(3, { cap: 7, reserve: 5, maxSlices: 6, limit: 7 })
  ];
  const adjustment = {
    id: 1, effectiveFrame: 2, frame: 1, level: "elevated",
    cause: { status: "proof-draw", drawId: 9, proof: { story: "a", revision: 1, page: 1, duration: 5 } }
  };
  const audit = buildQuotaAudit({ frames, budgetAdjustments: [adjustment] });
  assert.equal(audit.length, 1);
  assert.equal(audit[0].frame, 2);
  assert.deepEqual(audit[0].from, { cap: 8, reserve: 3, maxSlices: 64, limit: 8 });
  assert.deepEqual(audit[0].to, { cap: 7, reserve: 5, maxSlices: 6, limit: 7 });
  assert.deepEqual(audit[0].quotaFrom, frames[0].quota);
  assert.deepEqual(audit[0].quotaTo, frames[1].quota);
  assert.equal(audit[0].adjustmentId, 1);
  assert.equal(audit[0].trigger.status, "proof-draw");
  assert.equal(audit[0].trigger.proof.story, "a");

  const unknown = buildQuotaAudit({ frames, budgetAdjustments: [] });
  assert.equal(unknown[0].trigger.status, "unknown");
  assert.match(unknown[0].trigger.reason, /No budget adjustment/);

  const manual = buildQuotaAudit({
    frames,
    budgetAdjustments: [{ id: 2, effectiveFrame: 2, cause: { status: "manual", config: {} } }]
  });
  assert.equal(manual[0].trigger.status, "manual");
});

test("Ledger keeps draw evidence and adjustments and exposes draws for a frame", () => {
  const ledger = new FrameLedger();
  ledger.reset(0, 0);
  const draw = drawRecord(3.2, { frame: 1, at: 11, story: "a", revision: 1, page: 1 });
  ledger.recordDraw(draw);
  ledger.recordAdjustment({ id: 1, type: "budget-adjustment", at: 11, effectiveFrame: 2 });
  ledger.record(frameEvent(1, { cap: 8, reserve: 3, maxSlices: 64, limit: 8 }, { start: 10, end: 12 }));
  const trace = ledger.interval();
  assert.equal(trace.draws.length, 1);
  assert.equal(trace.budgetAdjustments.length, 1);
  const detail = ledger.frame(1);
  assert.ok(detail.draws.some(item => item.id === draw.id));
  assert.equal(summarize(trace).draws, 1);
  assert.equal(summarize(trace).drawCost.median, 3.2);
  ledger.reset(100, 1);
  assert.equal(ledger.draws.length, 0);
  assert.equal(ledger.budgetAdjustments.length, 0);
});

test("Driver enforces an adaptive per-frame slice ceiling and reports step-limit", () => {
  const clock = new ManualClock();
  const driver = new FrameDriver(clock, { cap: 8, reserve: 3, maxSlices: 1 });
  const events = [];
  driver.listen(event => events.push(event));
  driver.submit({ owner: "a", lane: "input", kind: "layout", step: () => true });
  driver.submit({ owner: "b", lane: "background", kind: "layout", step: () => true });
  clock.tick();
  const frame = events.at(-1);
  assert.equal(frame.slices.length, 1);
  assert.equal(frame.stop, "step-limit");
  assert.equal(frame.quota.maxSlices, 1);
  assert.equal(driver.queue.size, 1);
  clock.drain();
  assert.equal(driver.queue.size, 0);
  driver.dispose();
});

test("Governor profile applies to the live driver budget and slice ceiling", () => {
  const clock = new ManualClock();
  const driver = new FrameDriver(clock);
  const governor = new DrawBudgetGovernor({
    apply: quota => {
      driver.budget.configure({ cap: quota.cap, reserve: quota.reserve });
      driver.maxSlices = quota.maxSlices;
    }
  });
  governor.observeDraw(drawRecord(9, { frame: 1 }), 1);
  assert.equal(driver.budget.cap, 5);
  assert.equal(driver.budget.reserve, 11);
  assert.equal(driver.maxSlices, 2);
  driver.dispose();
});

test("Proof draw meter times the mount action with the shared clock", () => {
  let time = 50;
  const clock = { now: () => time };
  const fields = { frame: 7, story: "s", revision: 2, page: 3, proofKey: null, lines: 10, nodes: 12 };
  const { draw, mounted } = measureProofDraw(clock, fields, () => {
    time += 4.2;
    return "page-node";
  });
  assert.equal(mounted, "page-node");
  assert.equal(draw.duration, 4.2);
  assert.equal(draw.at, 54.2);
  assert.equal(draw.evidence, "measured");
  assert.equal(draw.basis, "proof-page-mount");
  assert.equal(draw.story, "s");
  assert.equal(draw.frame, 7);
});

test("Trace payload bundles draws, adjustments, quota audit and budget state", () => {
  const governor = new DrawBudgetGovernor({ apply() {} });
  const draw = drawRecord(9, { frame: 1 });
  const adjustment = governor.observeDraw(draw, 1);
  const trace = {
    origin: 0, baseline: 0,
    frames: [
      frameEvent(1, { cap: 8, reserve: 3, maxSlices: 64, limit: 8 }),
      frameEvent(2, { cap: 5, reserve: 11, maxSlices: 2, limit: 5 })
    ],
    entries: [], events: [], draws: [draw], budgetAdjustments: [adjustment]
  };
  const payload = buildTracePayload(trace, { support: { longtask: true }, budget: governor.snapshot() });
  assert.ok(typeof payload.capturedAt === "string");
  assert.equal(payload.support.longtask, true);
  assert.equal(payload.draws.length, 1);
  assert.equal(payload.budget.level, "critical");
  assert.equal(payload.quotaChanges.length, 1);
  assert.equal(payload.quotaChanges[0].trigger.status, "proof-draw");
  assert.equal(payload.summary.draws, 1);
});
