import { button, element, field, numberInput, option } from "./dom.js";

export class LoadPanel {
  constructor(root, controller, scripts) {
    this.root = root;
    this.document = root.ownerDocument;
    this.controller = controller;
    this.scripts = scripts;
    this.build();
    this.describeScript();
    this.setPaused(false);
    this.refreshBudgetStatus();
  }

  build() {
    const doc = this.document;
    this.pause = button(doc, "Pause layout", () => {
      const paused = !this.controller.isPaused();
      this.controller.pause(paused);
      this.setPaused(paused);
    }, { attributes: { id: "pause-layout", "aria-pressed": "false" } });
    this.script = element(doc, "select", { attributes: { id: "scenario-select" } });
    this.script.append(...Object.entries(this.scripts).map(([key, value]) => option(doc, key, value.title)));
    this.script.addEventListener("change", () => this.describeScript());
    this.description = element(doc, "p", { className: "small muted" });
    this.speed = element(doc, "select", { attributes: { id: "replay-speed" } });
    this.speed.append(
      option(doc, 0.5, "½×"),
      option(doc, 1, "1×"),
      option(doc, 2, "2×"),
      option(doc, 4, "4×")
    );
    this.speed.value = "1";
    this.run = button(doc, "Run sequence", () => this.start(), { attributes: { id: "run-replay" } });
    this.stop = button(doc, "Stop sequence", () => this.controller.stopReplay(), {
      attributes: { id: "stop-replay" }
    });
    this.stop.disabled = true;
    this.progress = element(doc, "p", { className: "muted small", attributes: { role: "status", id: "replay-status" } });
    this.error = element(doc, "p", { className: "error small", attributes: { role: "status" } });
    this.root.replaceChildren(
      element(doc, "h2", { text: "Workload" }),
      element(doc, "div", { className: "field-grid" }, [field(doc, "Edit sequence", this.script), field(doc, "Speed", this.speed)]),
      this.description,
      element(doc, "div", { className: "button-row" }, [this.run, this.stop]),
      this.progress,
      this.pulseForm(),
      this.budgetForm(),
      this.pause,
      this.error
    );
  }

  pulseForm() {
    const doc = this.document;
    const details = element(doc, "details");
    const delay = numberInput(doc, { id: "pulse-delay", min: 12, max: 1500, value: 80 });
    const work = numberInput(doc, { id: "pulse-work", min: 1, max: 90, value: 22 });
    const pulses = numberInput(doc, { id: "pulse-count", min: 1, max: 24, value: 5 });
    this.pulseStatus = element(doc, "p", { className: "muted small", attributes: { role: "status", id: "pulse-status" } });
    const form = element(doc, "form", { attributes: { id: "pulse-form" } }, [
      element(doc, "div", { className: "field-grid pulse-grid" }, [
        field(doc, "Gap (ms)", delay), field(doc, "Work (ms)", work), field(doc, "Pulses", pulses)
      ]),
      element(doc, "div", { className: "button-row" }, [
        element(doc, "button", { text: "Start pulses", attributes: { type: "submit" } }),
        button(doc, "Stop pulses", () => this.controller.stopLoad())
      ]),
      this.pulseStatus
    ]);
    form.addEventListener("submit", event => {
      event.preventDefault();
      this.attempt(() => {
        this.controller.startLoad({
          delay: delay.valueAsNumber,
          work: work.valueAsNumber,
          pulses: pulses.valueAsNumber
        });
        this.pulseStatus.textContent = "Waiting for first pulse";
      });
    });
    details.append(element(doc, "summary", { text: "Main-thread pulses" }), form);
    return details;
  }

  budgetForm() {
    const doc = this.document;
    const details = element(doc, "details");
    const cap = numberInput(doc, { id: "work-cap", min: 1, max: 22, step: 0.25, value: 8 });
    const reserve = numberInput(doc, { id: "paint-reserve", min: 0, max: 12, step: 0.25, value: 3 });
    const form = element(doc, "form", { attributes: { id: "budget-form" } }, [
      element(doc, "div", { className: "field-grid" }, [
        field(doc, "Work cap (ms)", cap), field(doc, "Paint reserve (ms)", reserve)
      ]),
      element(doc, "button", { text: "Apply budget", attributes: { type: "submit" } })
    ]);
    form.addEventListener("submit", event => {
      event.preventDefault();
      this.attempt(() => this.controller.configure({
        cap: cap.valueAsNumber, reserve: reserve.valueAsNumber
      }));
    });
    this.budgetStatus = element(doc, "p", {
      className: "muted small budget-status",
      attributes: { id: "budget-status", role: "status" }
    });
    const note = element(doc, "p", {
      className: "muted small",
      text: "The reserve adapts only to measured proof-page draws. Pulses and long tasks never raise it; simple proofs restore the normal budget."
    });
    details.append(element(doc, "summary", { text: "Frame budget" }), form, this.budgetStatus, note);
    return details;
  }

  updateBudget(adjustment) {
    this.refreshBudgetStatus(adjustment);
  }

  refreshBudgetStatus(adjustment = null) {
    if (!this.budgetStatus || typeof this.controller.budgetState !== "function") return;
    const state = this.controller.budgetState();
    const quota = state.current;
    let trigger = "";
    const cause = adjustment?.cause;
    if (cause?.status === "proof-draw" && cause.proof) {
      const proof = cause.proof;
      trigger = " · triggered by " + proof.story + " r" + proof.revision +
        " p" + proof.page + " measured " + proof.duration + " ms";
    } else if (cause?.status === "manual") {
      trigger = " · manual baseline";
    } else if (cause?.status === "unknown") {
      trigger = " · trigger unknown (no draw evidence)";
    }
    this.budgetStatus.textContent = "Effective " + state.level + ": cap " + quota.cap +
      " ms · reserve " + quota.reserve + " ms · " + quota.maxSlices +
      " slices/frame" + trigger;
    this.budgetStatus.dataset.level = state.level;
  }

  attempt(action) {
    try {
      action();
      this.error.textContent = "";
    } catch (error) {
      this.error.textContent = error.message;
    }
  }

  start() {
    this.attempt(() => this.controller.runReplay(this.scripts[this.script.value], Number(this.speed.value)));
  }

  describeScript() {
    const script = this.scripts[this.script.value];
    this.description.textContent = script.description + " · " + script.steps.length + " edits";
  }

  setPaused(paused) {
    this.pause.textContent = paused ? "Resume layout" : "Pause layout";
    this.pause.setAttribute("aria-pressed", String(paused));
  }

  updateReplay(event) {
    const active = event.state === "start" || event.state === "step";
    this.stop.disabled = !active;
    this.run.textContent = active ? "Restart sequence" : "Run sequence";
    switch (event.state) {
      case "start":
        this.progress.textContent = "Running " + event.title;
        break;
      case "step":
        this.progress.textContent = event.position + " of " + event.length + " commands applied";
        break;
      case "finish":
        this.progress.textContent = "Finished " + event.title;
        break;
      case "stop":
        this.progress.textContent = "Stopped after " + event.position + " commands";
        break;
      case "error":
        this.progress.textContent = event.error;
        break;
    }
  }

  updateLoad(event) {
    if (event.type === "load") this.pulseStatus.textContent = "Pulse " + event.pulse + " ran";
    if (event.type === "load-end") this.pulseStatus.textContent = "Pulse sequence complete";
    if (event.type === "load-stop") this.pulseStatus.textContent = "Pulse sequence stopped";
  }
}
