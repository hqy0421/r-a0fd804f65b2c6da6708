import { EditionComparison } from "../layout/compare.js";
import { button, element, field, option, stats } from "./dom.js";

const labels = {
  added: "Added",
  removed: "Removed",
  reflowed: "Reflowed",
  revised: "Text revised",
  moved: "Moved"
};

export class ComparisonPanel {
  constructor(root, controller, proofPanel) {
    this.root = root;
    this.document = root.ownerDocument;
    this.controller = controller;
    this.proofPanel = proofPanel;
    this.owner = Symbol("compare");
    this.active = null;
    this.visible = null;
    this.build();
    const refresh = () => this.refresh();
    this.stopEdit = controller.desk.subscribe(refresh);
    this.stopPreview = controller.preview.listen(refresh);
    this.refresh();
  }

  build() {
    const doc = this.document;
    this.choice = element(doc, "select", { attributes: { id: "compare-proof" } });
    this.choice.addEventListener("change", () => this.refresh());
    this.start = button(doc, "Compare revisions", () => this.compare(), { attributes: { id: "compare-run" } });
    this.reset = button(doc, "Clear comparison", () => { this.clear(); this.refresh(); });
    this.message = element(doc, "p", { className: "small muted", attributes: { role: "status", id: "compare-status" } });
    this.result = element(doc, "div", { className: "comparison-result" });
    this.filter = element(doc, "select", { attributes: { id: "compare-filter" } });
    this.filter.append(option(doc, "", "All changes"),
      ...Object.entries(labels).map(([id, label]) => option(doc, id, label)));
    this.filter.addEventListener("change", () => this.renderResult());
    this.filterField = field(doc, "Change type", this.filter);
    this.details = element(doc, "details", {}, [
      element(doc, "summary", { text: "Compare with a signed revision" }),
      field(doc, "Signed revision", this.choice),
      element(doc, "div", { className: "button-row" }, [this.start, this.reset]),
      this.message,
      this.filterField,
      this.result
    ]);
    this.root.append(this.details);
  }

  get current() {
    return this.controller.desk.get();
  }

  refresh() {
    const { shelf, preview } = this.controller;
    const story = this.current;
    const state = preview.get(story.id);
    const choices = shelf.items.filter(item => item.id === story.id && item.revision !== story.revision);
    const previous = this.choice.value;
    const currentKeys = [...this.choice.options].map(item => item.value).join(",");
    const finalKeys = choices.map(item => item.key).join(",");
    if (currentKeys !== finalKeys) {
      this.choice.replaceChildren(...choices.map(item => option(this.document, item.key, "Revision " + item.revision)));
      if (choices.some(item => String(item.key) === previous)) this.choice.value = previous;
    }
    const selected = shelf.get(Number(this.choice.value));
    const valid = Boolean(selected && !state?.error && state?.edition?.revision === story.revision);
    if (this.active && (this.active.left !== selected || this.active.right !== state?.edition || !valid)) this.clear();
    if (this.visible && (this.visible.left !== selected || this.visible.right !== state?.edition || !valid)) this.clear();
    this.start.disabled = !valid || Boolean(this.active);
    this.reset.disabled = !this.active && !this.visible;
    if (!selected) this.message.textContent = "Sign an earlier revision of this story first.";
    else if (!valid) this.message.textContent = "Wait for the current revision to lay out.";
    else if (!this.active && !this.visible) this.message.textContent = "Compare r" + selected.revision + " with r" + story.revision + ".";
  }

  clear() {
    this.controller.driver.cancelOwner(this.owner);
    this.active = null;
    this.visible = null;
    this.renderResult();
  }

  compare() {
    const { shelf, preview, driver } = this.controller;
    const current = this.current;
    const left = shelf.get(Number(this.choice.value));
    const right = preview.get(current.id)?.edition;
    if (!left || !right || right.revision !== current.revision) return;
    this.clear();
    const run = { left, right, comparison: new EditionComparison(left.edition, right) };
    this.active = run;
    this.start.disabled = true;
    this.reset.disabled = false;
    this.message.textContent = "Queued for comparison";
    driver.submit({
      owner: this.owner,
      label: "comparison",
      kind: "compare",
      lane: "background",
      revision: right.revision,
      step: window => this.scan(run, window),
      fail: error => {
        if (this.active !== run) return;
        this.clear();
        this.refresh();
        this.message.textContent = "Comparison stopped: " + error.message;
      }
    });
  }

  scan(run, window) {
    if (this.active !== run) return true;
    const { comparison } = run;
    const ready = comparison.scan(window);
    if (!ready) {
      this.message.textContent = "Scanned " + comparison.scanned + " of " +
        comparison.pageTotal + " pages · " + comparison.rows.length + " changes located";
      return false;
    }
    this.active = null;
    this.visible = run;
    this.start.disabled = false;
    this.message.textContent = "Revision " + run.left.revision + " → " + run.right.revision +
      " · " + comparison.rows.length + " changed paragraphs";
    this.renderResult();
    return true;
  }

  renderResult() {
    this.filterField.hidden = !this.visible;
    if (!this.visible) {
      this.result.replaceChildren();
      return;
    }
    const doc = this.document;
    const { counts, rows } = this.visible.comparison;
    const chosen = this.filter.value;
    const shown = chosen ? rows.filter(row => row.kind === chosen) : rows;
    const list = element(doc, "ol", { className: "comparison-list" });
    for (const row of shown) {
      const tools = element(doc, "div", { className: "button-row" });
      if (row.before.length) {
        const caption = "Signed p. " + row.before.join(", ");
        tools.append(button(doc, caption, () => this.jump(this.visible.left.key, row.before[0])));
      }
      if (row.after.length) {
        const caption = "Live p. " + row.after.join(", ");
        tools.append(button(doc, caption, () => this.jump(null, row.after[0])));
      }
      list.append(element(doc, "li", {}, [
        element(doc, "strong", { text: labels[row.kind] }),
        element(doc, "span", { text: row.sample || row.id }),
        tools
      ]));
    }
    this.result.replaceChildren(
      stats(doc, Object.entries(counts).map(([key, value]) => [labels[key], value])),
      list
    );
  }

  jump(key, page) {
    if (!this.visible) return;
    this.proofPanel.openKey = key;
    this.proofPanel.render();
    this.proofPanel.navigator.set(page);
    this.proofPanel.renderPage();
  }

  close() {
    this.stopEdit();
    this.stopPreview();
    this.clear();
  }
}
