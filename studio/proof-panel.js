import { ProofNavigator } from "../preview/proofs.js";
import { button, element, field, option } from "./dom.js";

export function paintPage(document, page) {
  const paper = element(document, "article", {
    className: "paper",
    attributes: { "aria-label": "Proof page " + page.number }
  });
  paper.style.width = page.width + "px";
  paper.style.height = page.height + "px";
  const fragment = document.createDocumentFragment();
  for (const line of page.lines) {
    const row = element(document, "span", {
      className: "paper-line",
      text: line.text,
      attributes: { "data-block": line.blockId, "data-ordinal": line.ordinal }
    });
    row.style.left = line.left + "px";
    row.style.top = line.top + "px";
    row.style.font = line.font;
    row.style.lineHeight = line.height + "px";
    fragment.append(row);
  }
  fragment.append(element(document, "span", { className: "folio", text: page.number }));
  paper.append(fragment);
  return paper;
}

export class ProofPanel {
  constructor(root, desk, coordinator, shelf, notify, mounted, recordDraw = null) {
    this.root = root;
    this.document = root.ownerDocument;
    this.desk = desk;
    this.coordinator = coordinator;
    this.shelf = shelf;
    this.notify = notify;
    this.mounted = mounted;
    this.recordDraw = recordDraw;
    this.navigator = new ProofNavigator();
    this.openKey = null;
    this.shownPage = undefined;
    this.readingMatches = [];
    this.build();
    this.stopDesk = desk.subscribe(event => {
      if (event.type === "select") {
        this.openKey = null;
        this.render();
      } else if (event.id === desk.selected) this.renderState();
    });
    this.stopPreview = coordinator.listen(event => {
      if (event.id !== desk.selected) return;
      if (event.type === "complete") this.render(event);
      else this.renderState();
    });
    this.render();
  }

  build() {
    const doc = this.document;
    this.mode = element(doc, "select", { attributes: { id: "proof-source" } });
    this.mode.addEventListener("change", () => {
      this.openKey = this.mode.value ? Number(this.mode.value) : null;
      this.render();
    });
    this.claim = button(doc, "Sign current proof", () => this.sign(), {
      className: "primary",
      attributes: { id: "sign-proof" }
    });
    this.remove = button(doc, "Remove signed proof", () => this.discard());
    this.retry = button(doc, "Retry layout", () => this.coordinator.retry(this.desk.selected));
    this.progress = element(doc, "progress", { attributes: { max: 1, value: 0, "aria-label": "Layout progress" } });
    this.status = element(doc, "p", {
      className: "muted small",
      attributes: { id: "proof-status", role: "status" }
    });
    this.stage = element(doc, "div", { className: "paper-stage", attributes: { id: "paper-stage", tabindex: 0 } });
    this.previous = button(doc, "←", () => this.pageBy(-1), { attributes: { "aria-label": "Previous page" } });
    this.next = button(doc, "→", () => this.pageBy(1), { attributes: { "aria-label": "Next page" } });
    this.pageLabel = element(doc, "span", { className: "small", attributes: { id: "page-label" } });
    this.term = element(doc, "input", { attributes: { type: "search", id: "proof-search", placeholder: "Find on proof" } });
    this.term.addEventListener("input", () => this.renderMatches());
    this.hits = element(doc, "select", { attributes: { id: "proof-matches" } });
    this.hits.addEventListener("change", () => this.jumpToMatch());
    this.root.replaceChildren(
      element(doc, "header", { className: "panel-heading" }, [
        element(doc, "h2", { text: "Page proof" }),
        this.claim
      ]),
      element(doc, "div", { className: "button-row proof-source" }, [field(doc, "Edition", this.mode), this.remove]),
      this.status,
      this.progress,
      this.retry,
      this.stage,
      element(doc, "div", { className: "page-controls" }, [this.previous, this.pageLabel, this.next]),
      element(doc, "div", { className: "field-grid" }, [
        field(doc, "Search proof", this.term),
        field(doc, "Matching lines", this.hits)
      ])
    );
  }

  sign() {
    const story = this.desk.get();
    const result = this.shelf.sign(story, this.coordinator.get(), Date.now());
    if (!result.ok) {
      this.notify(result.reason, "error");
      return;
    }
    this.openKey = result.proof.key;
    this.render();
    this.notify("Signed “" + result.proof.title + "” revision " + result.proof.revision + ".");
  }

  discard() {
    if (this.openKey === null) return;
    this.shelf.remove(this.openKey);
    this.navigator.forget(this.openKey);
    this.openKey = null;
    this.render();
    this.notify("Removed signed proof.");
  }

  render(event) {
    const story = this.desk.get();
    const state = this.coordinator.get(story.id);
    const saved = this.shelf.get(this.openKey);
    this.mode.replaceChildren(
      option(this.document, "", "Live · " + story.title),
      ...this.shelf.items.map(item =>
        option(this.document, item.key, item.title + " · r" + item.revision + " · Signed"))
    );
    this.mode.value = saved?.key ?? "";
    this.remove.hidden = !saved;
    this.navigator.open(story.id, saved?.edition ?? state?.edition ?? null, saved?.key ?? null);
    this.renderPage(event);
    this.renderState();
    this.renderMatches();
  }

  renderState() {
    const story = this.desk.get();
    const state = this.coordinator.get(story.id);
    const decision = this.shelf.eligibility(story, state);
    this.claim.disabled = !decision.ok || this.openKey !== null;
    this.claim.title = decision.ok ? "" : decision.reason;
    this.retry.hidden = state?.phase !== "failed";
    this.progress.max = state?.progress.total ?? 1;
    this.progress.value = state?.progress.blocks ?? 0;
    const saved = this.shelf.get(this.openKey);
    if (saved) {
      this.status.textContent = "Signed revision " + saved.revision + " · " +
        saved.pageCount + (saved.pageCount === 1 ? " page" : " pages");
      return;
    }
    if (!state) {
      this.status.textContent = "Preparing a layout";
      return;
    }
    const previous = state.edition && state.edition.revision !== state.target
      ? " · showing revision " + state.edition.revision
      : "";
    this.status.textContent = state.error ?? ("Revision " + state.target + " · " +
      state.phase + " · " + state.progress.blocks + "/" + state.progress.total + " paragraphs" + previous);
  }

  renderPage(event) {
    const page = this.navigator.page;
    this.previous.disabled = !page || this.navigator.number <= 1;
    this.next.disabled = !page || this.navigator.number >= this.navigator.count;
    this.pageLabel.textContent = page
      ? "Page " + this.navigator.number + " of " + this.navigator.count
      : "Waiting for layout";
    if (page === this.shownPage) return;
    this.shownPage = page;
    const edition = this.navigator.edition;
    if (page) {
      this.stage.dataset.story = edition.id;
      this.stage.dataset.revision = edition.revision;
      this.stage.dataset.page = page.number;
      const mountProof = () => this.stage.replaceChildren(paintPage(this.document, page));
      if (typeof this.recordDraw === "function") {
        this.recordDraw({
          story: edition.id,
          revision: edition.revision,
          page: page.number,
          proofKey: this.navigator.activeKey ?? null,
          lines: page.lines.length,
          nodes: page.lines.length + 2
        }, mountProof);
      } else {
        mountProof();
      }
      this.mounted(event, edition, page.number);
    } else {
      delete this.stage.dataset.story;
      delete this.stage.dataset.revision;
      delete this.stage.dataset.page;
      this.stage.replaceChildren(element(this.document, "p", { className: "muted", text: "No page to show yet" }));
      this.mounted(event, null, null);
    }
  }

  pageBy(by) {
    this.navigator.move(by);
    this.renderPage();
    this.hits.value = "";
  }

  renderMatches() {
    this.readingMatches = this.navigator.search(this.term.value).slice(0, 80);
    this.hits.replaceChildren(
      option(this.document, "", this.readingMatches.length ? "Go to line" : "No matches"),
      ...this.readingMatches.map((match, index) =>
        option(this.document, index, "Page " + match.page + " · " + match.text.slice(0, 55)))
    );
    this.hits.disabled = !this.readingMatches.length;
  }

  jumpToMatch() {
    if (this.hits.value === "") return;
    const match = this.readingMatches[Number(this.hits.value)];
    if (!match) return;
    this.navigator.set(match.page);
    this.renderPage();
    for (const row of this.stage.querySelectorAll(".paper-line")) row.classList.remove("match");
    const line = this.stage.querySelectorAll(".paper-line")[match.row];
    line?.classList.add("match");
    line?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  close() {
    this.stopDesk();
    this.stopPreview();
  }
}
