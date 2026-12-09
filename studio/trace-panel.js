import { describeFrame, summarize } from "../timing/summary.js";
import { button, element, field, ms, option, stats } from "./dom.js";
import { FrameChart } from "./frame-chart.js";

function labeledTable(document, labels, rows) {
  const table = element(document, "table");
  const head = table.createTHead().insertRow();
  for (const text of labels) {
    const cell = element(document, "th", { text, attributes: { scope: "col" } });
    head.append(cell);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.append(element(document, "td", { text: value }));
  }
  return table;
}

export class TracePanel {
  constructor(root, controller) {
    this.root = root;
    this.document = root.ownerDocument;
    this.controller = controller;
    this.window = this.document.defaultView;
    this.selected = null;
    this.timer = null;
    this.build();
    this.refresh();
    this.resize = new this.window.ResizeObserver(() => this.chart.draw());
    this.resize.observe(this.canvas);
  }

  build() {
    const doc = this.document;
    this.canvas = element(doc, "canvas", {
      attributes: {
        tabindex: 0,
        "aria-label": "Frame cost chart. Use left and right arrow keys to select a frame."
      }
    });
    this.chart = new FrameChart(this.canvas, number => this.select(number));
    this.totals = element(doc, "div", { attributes: { id: "trace-summary" } });
    this.queue = element(doc, "div", { attributes: { id: "queue-summary" } });
    this.details = element(doc, "div", { attributes: { id: "frame-detail" } });
    this.sources = element(doc, "p", { className: "muted small" });
    this.frameSelect = element(doc, "select", { attributes: { id: "frame-select" } });
    this.frameSelect.addEventListener("change", () => this.select(Number(this.frameSelect.value) || null));
    const clear = button(doc, "Clear trace", () => {
      this.selected = null;
      this.controller.clear();
      this.refresh();
    });
    const save = button(doc, "Download JSON", () => this.export());
    this.root.replaceChildren(
      element(doc, "header", { className: "panel-heading" }, [
        element(doc, "h2", { text: "Frame trace" }),
        element(doc, "div", { className: "button-row" }, [clear, save])
      ]),
      this.totals,
      this.canvas,
      element(doc, "p", { className: "small muted", text: "Stacked work by priority. Gold line marks the budget. Red ticks mark estimated missed refreshes." }),
      this.sources,
      this.queue,
      field(doc, "Inspect frame", this.frameSelect),
      this.details
    );
  }

  invalidate() {
    if (this.timer !== null) return;
    this.timer = this.window.setTimeout(() => {
      this.timer = null;
      this.refresh();
    }, 95);
  }

  select(number) {
    this.selected = number;
    this.refresh();
  }

  refresh() {
    const trace = this.controller.trace();
    const report = summarize(trace);
    const info = this.controller.details();
    const doc = this.document;
    this.totals.replaceChildren(stats(doc, [
      ["Frames", report.frames],
      ["Estimated missed", report.missed],
      ["Over budget", report.over],
      ["p90 gap", ms(report.gaps.p90)],
      ["Long tasks", report.long],
      ["Page mounts", report.commits]
    ]));
    const frames = trace.frames.slice(-120).reverse();
    if (!frames.some(frame => frame.frame === this.selected)) this.selected = null;
    this.frameSelect.replaceChildren(
      option(doc, "", "Latest frame"),
      ...frames.map(frame => option(doc, frame.frame, "#" + frame.frame + " · " + ms(frame.end - frame.start)))
    );
    this.frameSelect.value = this.selected ?? "";
    const selected = this.selected ?? frames[0]?.frame ?? null;
    this.chart.update(trace.frames, selected);
    this.sources.textContent = "Chromium observations · " +
      Object.entries(info.support).filter(([, supported]) => supported).map(([key]) => key).join(", ");
    this.renderQueue(info);
    const detail = selected === null ? null : this.controller.frame(selected);
    this.renderDetail(detail);
  }

  renderQueue(info) {
    const doc = this.document;
    const rows = info.queue.slice(0, 12).map(item =>
      [item.owner, item.revision ?? "—", item.kind, item.lane, item.rounds, ms(item.cost)]
    );
    const text = info.queue.length
      ? info.queue.length + " waiting · " + info.metrics.hits + " text-width cache hits"
      : "No work queued · " + info.metrics.hits + " text-width cache hits";
    this.queue.replaceChildren(element(doc, "p", { className: "muted small", text }));
    if (rows.length) {
      this.queue.append(labeledTable(doc, ["Story", "Rev", "Work", "Priority", "Yields", "Spent"], rows));
    }
  }

  renderDetail(detail) {
    const doc = this.document;
    if (!detail) {
      this.details.replaceChildren();
      return;
    }
    const report = describeFrame(detail);
    const frame = report.frame;
    const rows = frame.slices.map(item => [
      item.owner, item.revision ?? "—", item.kind, item.lane,
      ms(item.end - item.start), item.error ?? (item.done ? "Done" : "Yielded")
    ]);
    const entries = report.entries
      .filter(entry => entry.type !== "resource")
      .slice(0, 14)
      .map(entry => [entry.type, ms(entry.start), ms(entry.duration)]);
    const events = report.events
      .slice(0, 18)
      .map(event => [event.type, event.id ?? event.story ?? "—", ms(event.at)]);
    this.details.replaceChildren(
      stats(doc, [
        ["Start", ms(frame.start)],
        ["Budget", ms(frame.limit)],
        ["Work in window", ms(report.workTime)],
        ["Long task overlap", ms(report.longTime)],
        ["Observed render", ms(report.renderingTime)],
        ["Yield reason", frame.stop]
      ])
    );
    if (rows.length) this.details.append(labeledTable(doc, ["Story", "Rev", "Work", "Priority", "Cost", "Result"], rows));
    if (entries.length) {
      this.details.append(element(doc, "h3", { text: "Browser entries" }),
        labeledTable(doc, ["Entry", "Start", "Duration"], entries));
    }
    if (events.length) {
      this.details.append(element(doc, "h3", { text: "Workbench events" }),
        labeledTable(doc, ["Event", "Subject", "Time"], events));
    }
  }

  export() {
    const trace = this.controller.trace();
    const payload = JSON.stringify({
      ...trace,
      capturedAt: new Date().toISOString(),
      support: this.controller.details().support,
      summary: summarize(trace)
    }, null, 2);
    const link = this.document.createElement("a");
    const url = this.window.URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    link.href = url;
    link.download = "framequeue-trace.json";
    link.click();
    this.window.setTimeout(() => this.window.URL.revokeObjectURL(url), 1000);
  }

  close() {
    this.resize.disconnect();
    if (this.timer !== null) this.window.clearTimeout(this.timer);
  }
}
