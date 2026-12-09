import { wrapBlock } from "../layout/lines.js";
import { PageComposer } from "../layout/pages.js";

export class LayoutPlan {
  constructor(story, meter, chunk = 2) {
    this.story = story;
    this.meter = meter;
    this.chunk = chunk;
    this.cursor = 0;
    this.lineCount = 0;
    this.composer = new PageComposer(story);
  }

  get progress() {
    return {
      blocks: this.cursor,
      total: this.story.blocks.length,
      lines: this.lineCount,
      pages: this.composer.pages.length
    };
  }

  run(window) {
    const limit = Math.min(this.cursor + this.chunk, this.story.blocks.length);
    do {
      const block = this.story.blocks[this.cursor];
      const wrapped = wrapBlock(block, this.story.format, this.meter);
      this.composer.add(wrapped);
      this.lineCount += wrapped.lines.length;
      this.cursor++;
    } while (this.cursor < limit && window.now() < window.deadline);
    return this.cursor === this.story.blocks.length;
  }

  finish() {
    if (this.cursor !== this.story.blocks.length) throw new Error("Layout is incomplete");
    return this.composer.finish();
  }
}
