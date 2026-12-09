import { paperBox } from "./format.js";

export class PageComposer {
  constructor(story) {
    this.story = story;
    this.box = paperBox(story.format);
    this.pages = [];
    this.cursor = this.box.top;
    this.makePage();
  }

  makePage() {
    const page = {
      number: this.pages.length + 1,
      width: this.story.format.width,
      height: this.story.format.height,
      lines: [],
      blocks: [],
      used: 0
    };
    this.pages.push(page);
    this.cursor = this.box.top;
    return page;
  }

  add(wrapped) {
    const style = wrapped.style;
    for (const line of wrapped.lines) {
      let page = this.pages.at(-1);
      if (page.lines.length && this.cursor + style.lineHeight > this.box.bottom) {
        page = this.makePage();
      }
      const spare = Math.max(0, style.usableWidth - line.width);
      let left = this.box.left + style.inset;
      if (style.align === "center") left += spare / 2;
      if (style.align === "right") left += spare;
      if (page.blocks.at(-1) !== wrapped.id) page.blocks.push(wrapped.id);
      page.lines.push(Object.freeze({
        ...line,
        role: wrapped.role,
        top: this.cursor,
        left,
        height: style.lineHeight,
        font: style.font
      }));
      this.cursor += style.lineHeight;
      page.used = this.cursor - this.box.top;
    }
    this.cursor += style.spaceAfter;
  }

  finish() {
    const pages = this.pages.map(page => Object.freeze({
      ...page,
      blocks: Object.freeze(page.blocks.slice()),
      lines: Object.freeze(page.lines.slice())
    }));
    return Object.freeze({
      id: this.story.id,
      revision: this.story.revision,
      title: this.story.title,
      pages: Object.freeze(pages),
      lineCount: pages.reduce((sum, page) => sum + page.lines.length, 0)
    });
  }
}

export function findLines(edition, query) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [];
  const matches = [];
  for (const page of edition.pages) {
    for (const [row, line] of page.lines.entries()) {
      const text = line.text.toLocaleLowerCase();
      const at = text.indexOf(term);
      if (at !== -1) {
        matches.push({
          page: page.number,
          row,
          blockId: line.blockId,
          text: line.text
        });
      }
    }
  }
  return matches;
}
