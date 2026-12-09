import { PrintCoordinator } from "../preview/print.js";
import { button, element, field, numberInput, option } from "./dom.js";

const sheetMm = 210;
const sheetHeightMm = 297;
const contentWidth = 690;
const contentHeight = 990;

export class PrintedPages {
  constructor(host, paintPage) {
    this.host = host;
    this.document = host.ownerDocument;
    this.paintPage = paintPage;
    this.section = null;
  }

  begin(proof, options) {
    const doc = this.document;
    this.section = element(doc, "section", { className: "print-edition" });
    if (!options.cover) return;
    const cover = element(doc, "article", { className: "print-cover" }, [
      element(doc, "h1", { text: proof.title }),
      element(doc, "p", { text: "Signed proof · revision " + proof.revision }),
      element(doc, "p", { text: "Pages " + options.first + "–" + options.last + " of " + proof.pageCount }),
      element(doc, "p", { text: new Date(proof.at).toLocaleString() })
    ]);
    this.section.append(cover);
  }

  add(page) {
    const node = this.paintPage(this.document, page);
    const factor = Math.min(contentWidth / page.width, contentHeight / page.height, 1);
    const fit = element(this.document, "div", { className: "print-fit" }, [node]);
    fit.style.width = page.width * factor + "px";
    fit.style.height = page.height * factor + "px";
    node.style.transform = "scale(" + factor + ")";
    const sheet = element(this.document, "div", { className: "print-sheet" }, [fit]);
    this.section.append(sheet);
  }

  finish() {
    this.host.replaceChildren(this.section);
    this.host.style.setProperty("--sheet-width", sheetMm + "mm");
    this.host.style.setProperty("--sheet-height", sheetHeightMm + "mm");
  }

  clear() {
    this.section = null;
    this.host.replaceChildren();
  }
}

export class PrintPanel {
  constructor(root, controller, paintPage) {
    this.root = root;
    this.document = root.ownerDocument;
    this.window = this.document.defaultView;
    this.controller = controller;
    this.build();
    this.job = new PrintCoordinator(controller.driver, new PrintedPages(this.host, paintPage), run => this.update(run));
    this.refresh();
  }

  build() {
    const doc = this.document;
    this.host = element(doc, "div", { className: "print-output", attributes: { "aria-hidden": "true" } });
    doc.body.append(this.host);
    this.choice = element(doc, "select", { attributes: { id: "print-proof" } });
    this.choice.addEventListener("change", () => this.setRange());
    this.first = numberInput(doc, { id: "print-first", min: 1, max: 1, value: 1 });
    this.last = numberInput(doc, { id: "print-last", min: 1, max: 1, value: 1 });
    this.cover = element(doc, "input", { attributes: { type: "checkbox", id: "print-cover", checked: "" } });
    for (const input of [this.first, this.last, this.cover]) {
      input.addEventListener("input", () => this.update(this.job.active));
    }
    const submit = element(doc, "button", { text: "Prepare pages", attributes: { type: "submit" } });
    this.print = button(doc, "Print…", () => this.openPrint(), { attributes: { id: "print-pages" } });
    this.cancel = button(doc, "Clear pages", () => this.job.cancel());
    this.message = element(doc, "p", { className: "small muted", attributes: { role: "status" } });
    this.form = element(doc, "form", { className: "print-form" }, [
      field(doc, "Signed proof", this.choice),
      element(doc, "div", { className: "field-grid" }, [
        field(doc, "First page", this.first),
        field(doc, "Last page", this.last)
      ]),
      element(doc, "label", { className: "check" }, [this.cover, doc.createTextNode("Include cover")]),
      element(doc, "div", { className: "button-row" }, [submit, this.print, this.cancel])
    ]);
    this.form.addEventListener("submit", event => {
      event.preventDefault();
      try {
        this.job.prepare(this.proof, {
          first: this.first.valueAsNumber,
          last: this.last.valueAsNumber,
          cover: this.cover.checked
        });
      } catch (error) {
        this.message.textContent = error.message;
      }
    });
    const details = element(doc, "details", {}, [
      element(doc, "summary", { text: "Print signed pages" }), this.form, this.message
    ]);
    this.root.append(details);
  }

  get proof() {
    return this.controller.shelf.get(Number(this.choice.value));
  }

  refresh() {
    const proofs = this.controller.shelf.items;
    const previous = this.choice.value;
    this.choice.replaceChildren(...proofs.map(proof => option(this.document, proof.key,
      proof.title + " · r" + proof.revision)));
    if (proofs.some(proof => String(proof.key) === previous)) this.choice.value = previous;
    if (this.job.active && !proofs.includes(this.job.active.proof)) this.job.cancel();
    this.form.hidden = !proofs.length;
    if (this.choice.value !== previous) this.setRange();
    else this.update(this.job.active);
  }

  setRange() {
    const count = this.proof?.pageCount ?? 1;
    this.first.max = count;
    this.last.max = count;
    this.first.value = 1;
    this.last.value = count;
    this.update(this.job.active);
  }

  update(run) {
    const matches = run?.options.first === this.first.valueAsNumber &&
      run?.options.last === this.last.valueAsNumber && run?.options.cover === this.cover.checked;
    this.print.disabled = !matches || !this.job.canPrint(this.proof?.key);
    if (run?.phase === "ready" && !matches && run.proof === this.proof) {
      this.message.textContent = "Prepare the selected range before printing.";
      return;
    }
    this.cancel.disabled = !run;
    if (run?.phase === "failed") this.message.textContent = "Print layout stopped: " + run.error;
    else if (run) {
      const progress = run.progress;
      this.message.textContent = run.proof.title + " · " +
        progress.completed + "/" + progress.total + " print pages assembled";
      this.controller.mark("print-" + run.phase, this.window.performance.now(), {
        story: run.proof.id,
        revision: run.proof.revision,
        completed: progress.completed,
        total: progress.total
      });
    } else {
      this.message.textContent = this.proof ? "" : "Sign a proof to prepare its pages.";
    }
  }

  openPrint() {
    if (this.print.disabled) return;
    const body = this.document.body;
    body.classList.add("printing");
    try {
      this.window.print();
    } finally {
      body.classList.remove("printing");
    }
  }

  close() {
    this.job.cancel();
    this.host.remove();
  }
}
