import { buildQuotaAudit, buildTracePayload, describeFrame, summarize } from "../timing/summary.js";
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
    this.budgetAudit = element(doc, "div", { attributes: { id: "budget-audit" } });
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
      element(doc, "p", { className: "small muted", text: "Stacked work by priority. Gold line marks the budget limit. Red ticks mark estimated missed refreshes. Diamonds mark measured proof-page draws." }),
      this.sources,
      this.queue,
      this.budgetAudit,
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
    const budget = this.controller.budgetState();
    const doc = this.document;
    this.totals.replaceChildren(stats(doc, [
      ["Frames", report.frames],
      ["Estimated missed", report.missed],
      ["Over budget", report.over],
      ["p90 gap", ms(report.gaps.p90)],
      ["Long tasks", report.long],
      ["Page mounts", report.commits],
      ["Proof draws", report.draws],
      ["Draw p90", ms(report.drawCost.p90)],
      ["Budget mode", budget.level]
    ]));
    const frames = trace.frames.slice(-120).reverse();
    if (!frames.some(frame => frame.frame === this.selected)) this.selected = null;
    this.frameSelect.replaceChildren(
      option(doc, "", "Latest frame"),
      ...frames.map(frame => option(doc, frame.frame, "#" + frame.frame + " · " + ms(frame.end - frame.start)))
    );
    this.frameSelect.value = this.selected ?? "";
    const selected = this.selected ?? frames[0]?.frame ?? null;
    this.chart.update(trace.frames, selected, trace.draws);
    this.sources.textContent = "Chromium observations · " +
      Object.entries(info.support).filter(([, supported]) => supported).map(([key]) => key).join(", ");
    this.renderQueue(info);
    this.renderBudgetAudit(trace, budget);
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

  triggerCell(doc, cause) {
    if (!cause) return element(doc, "td", { text: "Unknown — no draw evidence", className: "trigger-unknown" });
    if (cause.status === "proof-draw" && cause.proof) {
      const proof = cause.proof;
      const label = proof.story + " r" + proof.revision + " p" + proof.page +
        " · " + ms(proof.duration) + " · draw #" + (cause.drawId ?? "?");
      return element(doc, "td", { text: label, className: "trigger-proof", attributes: { title: "Measured proof draw that set this quota" } });
    }
    if (cause.status === "manual") {
      return element(doc, "td", { text: "Manual budget form · cap " + cause.config?.cap + " / reserve " + cause.config?.reserve });
    }
    return element(doc, "td", {
      text: "Unknown — " + (cause.reason ?? "no draw evidence"),
      className: "trigger-unknown"
    });
  }

  renderBudgetAudit(trace, budget) {
    const doc = this.document;
    const audit = buildQuotaAudit(trace);
    const adjustments = trace.budgetAdjustments ?? [];
    const current = budget.current;
    const heading = element(doc, "h3", { text: "Draw-adaptive frame quota" });
    const stateLine = element(doc, "p", {
      className: "small budget-state",
      attributes: { "data-level": budget.level },
      text: "Current quota · " + budget.level + " · cap " + current.cap + " ms · reserve " +
        current.reserve + " ms · " + current.maxSlices + " slices/frame · draw EMA " +
        (budget.ema === null ? "—" : ms(budget.ema)) + " · " + budget.drawCount + " measured mounts"
    });
    this.budgetAudit.replaceChildren(heading, stateLine);

    if (audit.length) {
      const table = element(doc, "table");
      const head = table.createTHead().insertRow();
      for (const label of ["Frame", "Limit", "Cap", "Reserve", "Slices", "Trigger (proof measurement)"]) {
        head.append(element(doc, "th", { text: label, attributes: { scope: "col" } }));
      }
      const body = table.createTBody();
      for (const change of audit.slice(-14).reverse()) {
        const row = body.insertRow();
        const fromQuota = change.quotaFrom ?? change.from;
        const toQuota = change.quotaTo ?? change.to;
        row.append(
          element(doc, "td", { text: "#" + change.frame }),
          element(doc, "td", { text: ms(change.limitFrom) + " → " + ms(change.limitTo) }),
          element(doc, "td", { text: fromQuota.cap + " → " + toQuota.cap }),
          element(doc, "td", { text: fromQuota.reserve + " → " + toQuota.reserve }),
          element(doc, "td", { text: fromQuota.maxSlices + " → " + toQuota.maxSlices })
        );
        row.append(this.triggerCell(doc, change.trigger));
      }
      this.budgetAudit.append(
        element(doc, "p", { className: "muted small", text: "Quota changes by emitted frame — each row links the frame to the proof measurement that triggered it." }),
        table
      );
    }

    if (adjustments.length) {
      const table = element(doc, "table");
      const head = table.createTHead().insertRow();
      for (const label of ["Decision frame", "Effective frame", "Level", "Cap", "Reserve", "Slices", "Trigger"]) {
        head.append(element(doc, "th", { text: label, attributes: { scope: "col" } }));
      }
      const body = table.createTBody();
      for (const adjustment of adjustments.slice(-14).reverse()) {
        const row = body.insertRow();
        row.append(
          element(doc, "td", { text: "#" + adjustment.frame }),
          element(doc, "td", { text: "#" + adjustment.effectiveFrame }),
          element(doc, "td", { text: adjustment.level }),
          element(doc, "td", { text: adjustment.from.cap + " → " + adjustment.to.cap }),
          element(doc, "td", { text: adjustment.from.reserve + " → " + adjustment.to.reserve }),
          element(doc, "td", { text: adjustment.from.maxSlices + " → " + adjustment.to.maxSlices })
        );
        row.append(this.triggerCell(doc, adjustment.cause));
      }
      this.budgetAudit.append(
        element(doc, "p", { className: "muted small", text: "Budget decisions from the governor; the downloaded JSON contains the full history and every draw record." }),
        table
      );
    } else {
      this.budgetAudit.append(element(doc, "p", {
        className: "muted small",
        text: "Fixed ordinary budget in use. Mount a proof page to record its draw cost; complex proofs raise the reserve and reduce same-frame slices, and simple proofs restore the normal quota."
      }));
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
    const quota = frame.quota ?? {};
    const rows = frame.slices.map(item => [
      item.owner, item.revision ?? "—", item.kind, item.lane,
      ms(item.end - item.start), item.error ?? (item.done ? "Done" : "Yielded")
    ]);
    const drawRows = (report.draws ?? []).map(draw => [
      draw.story ?? "—", draw.revision ?? "—", "p" + (draw.page ?? "?"),
      draw.lines ?? "—", ms(draw.duration), draw.evidence ?? "unknown"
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
        ["Budget limit", ms(frame.limit)],
        ["Cap / reserve", quota.cap != null ? quota.cap + " / " + quota.reserve + " ms" : "—"],
        ["Slice cap", quota.maxSlices ?? "—"],
        ["Work in window", ms(report.workTime)],
        ["Proof draw", ms(report.drawTime)],
        ["Long task overlap", ms(report.longTime)],
        ["Observed render", ms(report.renderingTime)],
        ["Yield reason", frame.stop]
      ])
    );
    if (rows.length) this.details.append(labeledTable(doc, ["Story", "Rev", "Work", "Priority", "Cost", "Result"], rows));
    if (drawRows.length) {
      this.details.append(
        element(doc, "h3", { text: "Proof drawing (measured mounts)" }),
        labeledTable(doc, ["Story", "Rev", "Page", "Lines", "Mount cost", "Evidence"], drawRows)
      );
    }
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
    const payload = buildTracePayload(trace, {
      support: this.controller.details().support,
      budget: this.controller.budgetState()
    });
    const json = JSON.stringify(payload, null, 2);
    const link = this.document.createElement("a");
    const url = this.window.URL.createObjectURL(new Blob([json], { type: "application/json" }));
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
