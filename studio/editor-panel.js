import { storyCounts } from "../editor/manuscript.js";
import { button, element, field, numberInput, option } from "./dom.js";

const formats = [
  ["width", "Width", 240, 920, 1],
  ["height", "Height", 260, 1200, 1],
  ["margin", "Margin", 12, 80, 1],
  ["size", "Type size", 11, 28, 1],
  ["leading", "Leading", 1.05, 2, 0.01],
  ["spacing", "Paragraph gap", 0, 30, 1]
];
const roles = ["heading", "body", "quote", "caption"];

export class EditorPanel {
  constructor(root, desk, notify) {
    this.root = root;
    this.document = root.ownerDocument;
    this.desk = desk;
    this.notify = notify;
    this.selections = new Map();
    this.build();
    this.unsubscribe = desk.subscribe(event => {
      if (event.type === "select" || event.id === this.desk.selected) this.render(event);
    });
    this.render();
  }

  get block() {
    const story = this.desk.get();
    return story.blocks.find(item => item.id === this.selections.get(story.id)) ?? story.blocks[0];
  }

  build() {
    const doc = this.document;
    this.story = element(doc, "select", { attributes: { id: "story-select" } });
    this.story.addEventListener("change", () => this.desk.select(this.story.value));
    this.title = element(doc, "input", { attributes: { id: "manuscript-title", maxlength: 150 } });
    this.title.addEventListener("change", () => this.attempt(() =>
      this.desk.apply({ kind: "title", value: this.title.value })));
    this.blockSelect = element(doc, "select", { attributes: { id: "paragraph-select" } });
    this.blockSelect.addEventListener("change", () => {
      this.selections.set(this.desk.selected, this.blockSelect.value);
      this.renderBlock();
    });
    this.role = element(doc, "select", { attributes: { id: "paragraph-role" } });
    this.role.append(...roles.map(role => option(doc, role, role[0].toUpperCase() + role.slice(1))));
    this.role.addEventListener("change", () => this.changeBlock({ role: this.role.value }));
    this.text = element(doc, "textarea", {
      attributes: { id: "paragraph-text", maxlength: 16000, rows: 8, spellcheck: "true" }
    });
    this.text.addEventListener("input", () => this.changeBlock({ text: this.text.value }));
    this.undo = button(doc, "Undo", () => this.desk.travel("undo"));
    this.redo = button(doc, "Redo", () => this.desk.travel("redo"));
    this.up = button(doc, "Move up", () => this.move(-1));
    this.down = button(doc, "Move down", () => this.move(1));
    this.remove = button(doc, "Remove", () => this.attempt(() =>
      this.desk.apply({ kind: "remove", blockId: this.block.id })));
    this.counts = element(doc, "p", { className: "muted small" });
    this.status = element(doc, "p", { className: "error small", attributes: { role: "status" } });
    const paragraphTools = element(doc, "div", { className: "button-row paragraph-tools" }, [
      button(doc, "Add paragraph", () => this.insert()),
      this.remove, this.up, this.down
    ]);
    this.root.replaceChildren(
      element(doc, "h2", { text: "Manuscript" }),
      field(doc, "Story", this.story),
      field(doc, "Title", this.title),
      field(doc, "Paragraph", this.blockSelect),
      field(doc, "Role", this.role),
      field(doc, "Text", this.text),
      paragraphTools,
      element(doc, "div", { className: "button-row" }, [this.undo, this.redo]),
      this.counts,
      this.buildFormat(),
      this.status
    );
  }

  buildFormat() {
    const doc = this.document;
    const details = element(doc, "details", { className: "format" });
    const form = element(doc, "form", { attributes: { id: "format-form" } });
    this.formatInputs = new Map();
    const grid = element(doc, "div", { className: "field-grid" });
    for (const [key, label, min, max, step] of formats) {
      const control = numberInput(doc, { id: "format-" + key, min, max, step, value: min });
      this.formatInputs.set(key, control);
      grid.append(field(doc, label, control));
    }
    for (const [key, label, values] of [
      ["family", "Typeface", ["serif", "sans", "mono"]],
      ["align", "Align", ["left", "center", "right"]]
    ]) {
      const control = element(doc, "select", { attributes: { id: "format-" + key } });
      control.append(...values.map(value => option(doc, value, value)));
      this.formatInputs.set(key, control);
      grid.append(field(doc, label, control));
    }
    const submit = element(doc, "button", {
      text: "Apply paper settings",
      attributes: { type: "submit" }
    });
    form.append(grid, submit);
    form.addEventListener("submit", event => {
      event.preventDefault();
      this.attempt(() => {
        const value = Object.fromEntries([...this.formatInputs].map(([key, input]) =>
          [key, input.type === "number" ? input.valueAsNumber : input.value]));
        this.desk.apply({ kind: "format", value });
      });
    });
    details.append(element(doc, "summary", { text: "Paper settings" }), form);
    return details;
  }

  attempt(action) {
    try {
      const result = action();
      this.status.textContent = "";
      return result;
    } catch (error) {
      this.status.textContent = error.message;
      this.notify(error.message, "error");
      return null;
    }
  }

  changeBlock(value) {
    this.attempt(() => this.desk.apply({ kind: "paragraph", blockId: this.block.id, value }));
  }

  insert() {
    const id = this.desk.newBlockId();
    const result = this.attempt(() => this.desk.apply({
      kind: "insert",
      blockId: this.block.id,
      value: { id, role: "body", text: "" }
    }));
    if (result) {
      this.selections.set(result.id, id);
      this.renderBlock();
      this.text.focus();
    }
  }

  move(by) {
    const index = this.desk.get().blocks.indexOf(this.block);
    this.attempt(() => this.desk.apply({ kind: "move", blockId: this.block.id, to: index + by }));
  }

  render(event) {
    const story = this.desk.get();
    const doc = this.document;
    const storyOptions = [...this.desk.stories.values()];
    if (this.story.options.length !== storyOptions.length || event?.change === "title") {
      this.story.replaceChildren(...storyOptions.map(item => option(doc, item.id, item.title)));
    }
    this.story.value = story.id;
    this.title.value = story.title;
    if (!event || event.type === "select" || event.previous?.format !== story.format) {
      for (const [key, input] of this.formatInputs) input.value = story.format[key];
    }
    this.renderBlock();
    const history = this.desk.historyState();
    this.undo.disabled = !history.undo;
    this.redo.disabled = !history.redo;
    const counts = storyCounts(story);
    this.counts.textContent = counts.paragraphs + " paragraphs · " + counts.words +
      " words · revision " + story.revision;
  }

  renderBlock() {
    const story = this.desk.get();
    const current = this.block;
    this.selections.set(story.id, current.id);
    this.blockSelect.replaceChildren(...story.blocks.map((item, index) => {
      const sample = item.text.trim().replace(/\s+/gu, " ").slice(0, 28);
      return option(this.document, item.id, (index + 1) + " · " + (sample || "Empty " + item.role));
    }));
    this.blockSelect.value = current.id;
    this.role.value = current.role;
    if (this.text.value !== current.text) this.text.value = current.text;
    const index = story.blocks.indexOf(current);
    this.up.disabled = index === 0;
    this.down.disabled = index === story.blocks.length - 1;
    this.remove.disabled = story.blocks.length <= 1;
  }

  close() {
    this.unsubscribe();
  }
}
