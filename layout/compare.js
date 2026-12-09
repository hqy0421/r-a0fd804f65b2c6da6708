function collectLine(map, line, page) {
  const item = map.get(line.blockId) ?? { text: [], lines: [], pages: new Set() };
  item.pages.add(page);
  item.lines.push({ page, ordinal: line.ordinal, start: line.start, end: line.end,
    top: line.top, left: line.left, font: line.font });
  item.text.push(line.text);
  map.set(line.blockId, item);
}

function classify(before, after) {
  if (!before) return "added";
  if (!after) return "removed";
  if (before.lines.length !== after.lines.length) return "reflowed";
  for (const [index, previous] of before.lines.entries()) {
    const next = after.lines[index];
    if (previous.start !== next.start || previous.end !== next.end ||
      previous.font !== next.font || previous.left !== next.left) return "reflowed";
  }
  if (before.text.some((text, index) => text !== after.text[index])) return "revised";
  if (before.lines.some((line, index) =>
    line.page !== after.lines[index].page || line.top !== after.lines[index].top)) return "moved";
  return null;
}

export class EditionComparison {
  constructor(left, right) {
    if (left.id !== right.id) throw new TypeError("Choose two revisions of the same story");
    this.editions = [left, right];
    this.index = [new Map(), new Map()];
    this.side = 0;
    this.pageIndex = 0;
    this.remaining = null;
    this.rows = [];
    this.counts = { added: 0, removed: 0, reflowed: 0, revised: 0, moved: 0 };
    this.scanned = 0;
    this.pageTotal = left.pages.length + right.pages.length;
  }

  scanPage() {
    const page = this.editions[this.side].pages[this.pageIndex++];
    for (const line of page.lines) collectLine(this.index[this.side], line, page.number);
    this.scanned++;
    if (this.pageIndex === this.editions[this.side].pages.length) {
      this.pageIndex = 0;
      this.side++;
      if (this.side === this.editions.length) {
        const names = new Set([...this.index[1].keys(), ...this.index[0].keys()]);
        this.remaining = names.values();
      }
    }
  }

  compareBlock(id) {
    const before = this.index[0].get(id);
    const after = this.index[1].get(id);
    const kind = classify(before, after);
    if (!kind) return;
    this.counts[kind]++;
    this.rows.push({
      id,
      kind,
      before: before ? [...before.pages] : [],
      after: after ? [...after.pages] : [],
      sample: ((after ?? before).text.find(Boolean) ?? "").slice(0, 60)
    });
  }

  scan(window) {
    for (let units = 0; units < 16; units++) {
      if (this.side < this.editions.length) this.scanPage();
      else {
        const item = this.remaining.next();
        if (item.done) return true;
        this.compareBlock(item.value);
      }
      if (window.now() >= window.deadline) return false;
    }
    return false;
  }
}
