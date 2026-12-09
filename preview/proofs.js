import { findLines } from "../layout/pages.js";

export class ProofShelf {
  constructor(limit = 25) {
    this.limit = limit;
    this.sequence = 0;
    this.items = [];
  }

  eligibility(story, state) {
    const edition = state?.edition;
    if (state?.error) return { ok: false, reason: "Layout stopped: " + state.error };
    if (!edition) return { ok: false, reason: "Wait for the first complete proof" };
    if (edition.id !== story.id || edition.revision !== story.revision) {
      return { ok: false, reason: "This proof is behind the manuscript" };
    }
    if (this.items.some(item => item.id === story.id && item.revision === story.revision)) {
      return { ok: false, reason: "This revision is already signed" };
    }
    return { ok: true, edition };
  }

  sign(story, state, at) {
    const result = this.eligibility(story, state);
    if (!result.ok) return result;
    const proof = Object.freeze({
      key: ++this.sequence,
      id: story.id,
      title: story.title,
      at,
      revision: story.revision,
      pageCount: result.edition.pages.length,
      edition: result.edition
    });
    this.items.unshift(proof);
    if (this.items.length > this.limit) this.items.pop();
    return { ok: true, proof };
  }

  get(key) {
    return this.items.find(item => item.key === key) ?? null;
  }

  remove(key) {
    const index = this.items.findIndex(item => item.key === key);
    if (index < 0) return false;
    this.items.splice(index, 1);
    return true;
  }
}

export class ProofNavigator {
  constructor() {
    this.pages = new Map();
    this.activeKey = null;
    this.key = null;
    this.edition = null;
  }

  open(id, edition, proofKey = null) {
    this.activeKey = proofKey;
    this.key = proofKey === null ? "draft:" + id : "signed:" + proofKey;
    this.edition = edition;
    this.set(this.pages.get(this.key) ?? 1);
  }

  get number() {
    return this.pages.get(this.key) ?? 1;
  }

  get count() {
    return this.edition?.pages.length ?? 0;
  }

  get page() {
    return this.edition?.pages[this.number - 1] ?? null;
  }

  set(number) {
    if (!this.key || !Number.isFinite(number)) return;
    this.pages.set(this.key, Math.min(this.count || 1, Math.max(1, Math.trunc(number))));
  }

  move(by) {
    this.set(this.number + by);
  }

  search(term) {
    if (!this.edition) return [];
    return findLines(this.edition, term);
  }

  forget(proofKey) {
    this.pages.delete("signed:" + proofKey);
  }
}
