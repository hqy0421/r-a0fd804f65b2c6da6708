import { button, element } from "./dom.js";

function proofStatus(story, state) {
  if (!state) return "Waiting";
  if (state.error) return "Layout failed";
  if (state.edition?.revision === story.revision) {
    const count = state.edition.pages.length;
    return count + (count === 1 ? " page" : " pages") + " ready";
  }
  if (state.phase === "ready") return "Waiting to mount";
  if (state.phase === "layout") return state.progress.blocks + "/" + state.progress.total + " laid out";
  return state.edition ? "Revision pending" : "Queued for layout";
}

export class IssuePanel {
  constructor(root, desk, coordinator, shelf) {
    this.root = root;
    this.desk = desk;
    this.coordinator = coordinator;
    this.shelf = shelf;
    this.document = root.ownerDocument;
    this.rows = new Map();
    this.build();
    this.stopDesk = desk.subscribe(event => {
      if (event.type === "select") this.refreshAll();
      else this.refresh(event.id);
    });
    this.stopPreview = coordinator.listen(event => this.refresh(event.id));
    this.refreshAll();
  }

  build() {
    const doc = this.document;
    const list = element(doc, "ul", { className: "issue-list" });
    for (const story of this.desk.stories.values()) {
      const title = element(doc, "strong");
      const version = element(doc, "span", { className: "small" });
      const phase = element(doc, "span", { className: "small muted" });
      const control = button(doc, "", () => this.desk.select(story.id), {
        className: "story-card",
        attributes: { "data-story": story.id }
      });
      control.append(title, version, phase);
      list.append(element(doc, "li", {}, [control]));
      this.rows.set(story.id, { title, version, phase, control });
    }
    this.root.replaceChildren(element(doc, "h2", { text: "In this issue" }), list);
  }

  refresh(id) {
    const story = this.desk.get(id);
    const row = this.rows.get(id);
    const state = this.coordinator.get(id);
    const signed = this.shelf.items.some(item => item.id === id && item.revision === story.revision);
    row.title.textContent = story.title;
    row.version.textContent = "Revision " + story.revision;
    row.phase.textContent = signed ? "Signed" : proofStatus(story, state);
    row.control.setAttribute("aria-pressed", String(this.desk.selected === id));
  }

  refreshAll() {
    for (const id of this.rows.keys()) this.refresh(id);
  }

  close() {
    this.stopDesk();
    this.stopPreview();
  }
}
