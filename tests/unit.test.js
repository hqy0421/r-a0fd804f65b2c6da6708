import test from "node:test";
import assert from "node:assert/strict";
import { EditDesk } from "../editor/desk.js";
import { EditReplay, makeScript } from "../editor/replay.js";
import { TextMeter } from "../layout/measure.js";
import { wrapBlock } from "../layout/lines.js";
import { defaultFormat, blockStyle } from "../layout/format.js";
import { PageComposer } from "../layout/pages.js";
import { FrameDriver } from "../scheduler/driver.js";
import { FrameQueue } from "../scheduler/queue.js";
import { Cadence, FrameBudget } from "../scheduler/budget.js";
import { LayoutPlan } from "../preview/plan.js";
import { PreviewCoordinator } from "../preview/coordinator.js";
import { ProofNavigator, ProofShelf } from "../preview/proofs.js";
import { PrintCoordinator } from "../preview/print.js";
import { FrameLedger } from "../timing/ledger.js";
import { describeFrame, coveredTime, summarize } from "../timing/summary.js";
import { PresentationWatch } from "../timing/presentation.js";

const story = (id = "a") => ({
  id, title: "Field note " + id,
  blocks: [
    { id: "h", role: "heading", text: "The news" },
    ...Array.from({ length: 22 }, (_, i) => ({
      id: "p" + i, role: "body", text: "Letters from a small town. ".repeat(5)
    }))
  ]
});
const meter = () => new TextMeter((font, text) => [...text].length * 8);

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

test("Immutable editing and undo/redo issue new revision identities", () => {
  const desk = new EditDesk([story(), story("b")]);
  const initial = desk.get();
  const next = desk.apply({ kind: "paragraph", blockId: "h", value: { text: "Updated" } });
  assert.equal(next.revision, 2);
  assert.equal(initial.blocks[0].text, "The news");
  assert.equal(desk.travel("undo").blocks[0].text, "The news");
  assert.equal(desk.get().revision, 3);
  assert.equal(desk.travel("redo").blocks[0].text, "Updated");
  assert.equal(desk.get().revision, 4);
  desk.select("b");
  assert.equal(desk.get().revision, 1);
});

test("Wrapping preserves graphemes and explicit blank lines", () => {
  const block = { id: "p", role: "body", text: "A\n\n" + "👩‍🌾".repeat(80) + "\n" };
  const format = { ...defaultFormat, width: 240, margin: 36 };
  const wrapped = wrapBlock(block, format, meter());
  assert.equal(wrapped.lines[1].text, "");
  assert.equal(wrapped.lines.at(-1).text, "");
  const text = wrapped.lines.slice(2, -1).map(line => line.text).join("");
  assert.equal(text, "👩‍🌾".repeat(80));
  for (const line of wrapped.lines.slice(2, -1)) {
    assert.ok(line.text.startsWith("👩‍🌾"));
    assert.ok(line.text.endsWith("👩‍🌾"));
  }
});

test("Pagination, spacing, and search offsets reflect all source paragraphs", () => {
  const desk = new EditDesk([story()]);
  const current = desk.get();
  const plan = new LayoutPlan(current, meter(), 4);
  while (!plan.run({ now: () => 0, deadline: 1 })) {}
  const edition = plan.finish();
  assert.ok(edition.pages.length > 2);
  assert.equal(edition.lineCount, edition.pages.flatMap(page => page.lines).length);
  assert.equal(new Set(edition.pages.flatMap(page => page.blocks)).size, current.blocks.length);
  for (const page of edition.pages) {
    for (const line of page.lines) {
      assert.ok(line.top + line.height <= current.format.height - current.format.margin);
    }
  }
  const nav = new ProofNavigator();
  nav.open("a", edition);
  const matches = nav.search("Letters");
  assert.equal(matches[0].page, 1);
  assert.ok(matches.at(-1).page > 1);
});

test("Canvas meter cache keys include typeface and evicts least recently used", () => {
  let calls = 0;
  const meter = new TextMeter((font, text) => ++calls, 2);
  const a = meter.width("serif", "same");
  const b = meter.width("mono", "same");
  assert.notEqual(a, b);
  assert.equal(meter.width("serif", "same"), a);
  meter.width("serif", "different");
  assert.notEqual(meter.width("mono", "same"), b);
  assert.equal(meter.stats().entries, 2);
});

test("Queue gives higher priorities precedence and rotates yielded work", () => {
  const queue = new FrameQueue();
  const low = queue.enqueue({ owner: "a", lane: "background", kind: "layout", step() {} });
  const high = queue.enqueue({ owner: "b", lane: "input", kind: "layout", step() {} });
  const same = queue.enqueue({ owner: "c", lane: "input", kind: "layout", step() {} });
  const first = queue.next(1, () => true);
  assert.equal(first.id, high);
  queue.defer(first, 1, 2);
  assert.equal(queue.next(1, () => true).id, same);
  queue.complete(same);
  assert.equal(queue.next(1, () => true).id, low);
  assert.deepEqual(queue.cancelOwner("a"), [low]);
  assert.equal(queue.next(1, () => true), null);
  assert.equal(queue.next(2, () => true).id, high);
});

test("Frame driver measures actual cost and defers a yielded job", () => {
  const clock = new ManualClock();
  const driver = new FrameDriver(clock, { cap: 3, reserve: 1 });
  const records = [];
  driver.listen(event => records.push(event));
  let runs = 0;
  driver.submit({ owner: "a", lane: "input", kind: "layout", step() {
    clock.advance(4);
    return ++runs === 2;
  } });
  driver.submit({ owner: "b", lane: "background", kind: "layout", step() { return true; } });
  clock.tick();
  assert.equal(records[0].slices.length, 1);
  assert.equal(records[0].stop, "budget");
  assert.equal(driver.queue.size, 2);
  clock.tick();
  clock.drain();
  assert.equal(runs, 2);
  assert.equal(driver.queue.size, 0);
  driver.dispose();
});

test("Paused or hidden work stays pending and resumes", () => {
  const clock = new ManualClock();
  const driver = new FrameDriver(clock);
  let called = 0;
  driver.pause(true);
  driver.submit({ owner: "a", lane: "proof", kind: "layout", step: () => ++called });
  assert.equal(clock.callbacks.size, 0);
  driver.pause(false);
  clock.visibility(true);
  assert.equal(clock.callbacks.size, 0);
  clock.tick();
  assert.equal(called, 0);
  clock.visibility(false);
  clock.drain();
  assert.equal(called, 1);
  driver.dispose();
});

test("Cadence estimates missed opportunities and budget reserves spare time", () => {
  const cadence = new Cadence();
  for (let i = 0; i < 8; i++) cadence.observe(i * 10);
  const delayed = cadence.observe(110);
  assert.equal(delayed.period, 10);
  assert.equal(delayed.missed, 3);
  cadence.markIdle();
  assert.equal(cadence.observe(1000).missed, 0);
  assert.equal(cadence.period, 10);
  const budget = new FrameBudget({ cap: 8, reserve: 4 });
  assert.equal(budget.open(10, 100).deadline, 106);
  assert.equal(budget.allows(budget.open(10, 100), 106, { kind: "layout" }, 0), false);
});

test("Preview and existing signing ignore old editions during edits", () => {
  const desk = new EditDesk([story(), story("b")]);
  const clock = new ManualClock();
  const driver = new FrameDriver(clock);
  const preview = new PreviewCoordinator(desk, driver, meter());
  const shelf = new ProofShelf();
  preview.start();
  clock.drain();
  assert.equal(preview.get().edition.revision, 1);
  const first = shelf.sign(desk.get(), preview.get(), 0);
  assert.equal(first.ok, true);
  desk.apply({ kind: "paragraph", blockId: "h", value: { text: "New headline" } });
  assert.equal(shelf.eligibility(desk.get(), preview.get()).ok, false);
  clock.tick();
  desk.apply({ kind: "paragraph", blockId: "h", value: { text: "Final headline" } });
  clock.drain();
  assert.equal(preview.get().edition.revision, 3);
  const result = shelf.sign(desk.get(), preview.get(), 1);
  assert.equal(result.ok, true);
  assert.equal(result.proof.edition.pages[0].lines[0].text, "Final headline");
  assert.equal(first.proof.edition.pages[0].lines[0].text, "The news");
  assert.equal(shelf.sign(desk.get(), preview.get(), 2).ok, false);
  preview.close();
  driver.dispose();
});

test("Scheduled print is fenced from a replacement proof and yields", () => {
  const desk = new EditDesk([story()]);
  const clock = new ManualClock();
  const driver = new FrameDriver(clock, { cap: 1.5 });
  const plan = new LayoutPlan(desk.get(), meter());
  while (!plan.run({ now: clock.now, deadline: 1 })) {}
  const edition = plan.finish();
  const proof = { key: 1, revision: 1, edition };
  const output = [];
  const sink = {
    begin(p, options) { output.push("begin:" + p.key); },
    add(page) { output.push(page.number); clock.advance(2); },
    finish() { output.push("ready"); },
    clear() { output.length = 0; }
  };
  const print = new PrintCoordinator(driver, sink, () => {});
  print.prepare(proof, { first: 1, last: 3 });
  clock.tick();
  assert.equal(print.canPrint(1), false);
  print.prepare({ ...proof, key: 2 }, { first: 2, last: 3 });
  clock.drain();
  assert.deepEqual(output, ["begin:2", 2, 3, "ready"]);
  assert.equal(print.canPrint(1), false);
  assert.equal(print.canPrint(2), true);
  print.cancel();
  assert.deepEqual(output, []);
});

test("Recorded work and long task overlaps are clipped and unioned", () => {
  assert.equal(coveredTime([[1, 9], [5, 10], [8, 30]], 2, 14), 12);
  const ledger = new FrameLedger();
  ledger.record({ type: "frame", frame: 1, stamp: 10, start: 11, end: 18, period: 16, gap: null,
    missed: 0, limit: 5, deadline: 16, slices: [{ lane: "input", start: 11, end: 17 }], stop: "budget" });
  ledger.browser({ type: "longtask", name: "x", start: 0, duration: 55 });
  ledger.browser({ type: "longtask", name: "x", start: 0, duration: 55 });
  assert.equal(ledger.entries.length, 1);
  const report = describeFrame(ledger.frame(1));
  assert.equal(report.workTime, 6);
  assert.equal(report.longTime, 16);
  assert.equal(summarize(ledger.interval()).over, 1);
  ledger.reset(25, 1);
  ledger.browser({ type: "paint", name: "first-paint", start: 14, duration: 0 });
  assert.equal(ledger.entries.length, 0);
});

test("Page checkpoint is cancelled when a new edition mounts", () => {
  const clock = new ManualClock();
  const reports = [];
  const watch = new PresentationWatch(clock, (type, at, info) => reports.push({ type, at, info }));
  watch.mount({ story: "a", revision: 1, page: 1, at: clock.now() });
  clock.tick();
  watch.mount({ story: "a", revision: 2, page: 1, at: clock.now() });
  clock.tick();
  assert.equal(reports.length, 1);
  clock.tick();
  assert.equal(reports[1].type, "page-frame-checkpoint");
  assert.equal(reports[1].info.revision, 2);
});

test("Replay stops using its run identity and does not apply remaining commands", () => {
  const desk = new EditDesk([story()]);
  const callbacks = [];
  const reports = [];
  const clock = { now: () => 100, wait: callback => { callbacks.push(callback); return callbacks.length; }, cancel: () => {} };
  const replay = new EditReplay(clock, desk, event => reports.push(event));
  const script = makeScript("Sequence", "edits", [
    { at: 0, story: "a", kind: "append", value: " First." },
    { at: 20, story: "a", kind: "append", value: " Second." }
  ]);
  replay.run(script, 1);
  callbacks.shift()();
  replay.stop();
  callbacks.shift()();
  assert.equal(desk.get().revision, 2);
  assert.equal(reports.at(-1).state, "stop");
});
