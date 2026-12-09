import { manuscript, editStory } from "./manuscript.js";

export class EditDesk {
  constructor(inputs, historyLimit = 60) {
    this.stories = new Map();
    this.histories = new Map();
    this.listeners = new Set();
    this.historyLimit = historyLimit;
    for (const input of inputs) {
      const story = manuscript(input);
      if (this.stories.has(story.id)) throw new RangeError("Duplicate story");
      this.stories.set(story.id, story);
      this.histories.set(story.id, { past: [], future: [] });
    }
    if (!this.stories.size) throw new RangeError("The issue is empty");
    this.selected = this.stories.keys().next().value;
  }

  get(id = this.selected) {
    const story = this.stories.get(id);
    if (!story) throw new RangeError("Unknown story " + id);
    return story;
  }

  select(id) {
    this.get(id);
    if (id === this.selected) return;
    const previous = this.selected;
    this.selected = id;
    this.emit({ type: "select", id, previous });
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event) {
    for (const listener of [...this.listeners]) listener(event);
  }

  apply(change, id = this.selected) {
    const previous = this.get(id);
    const next = editStory(previous, change);
    if (next === previous) return previous;
    const history = this.histories.get(id);
    history.past.push(previous);
    if (history.past.length > this.historyLimit) history.past.shift();
    history.future.length = 0;
    this.stories.set(id, next);
    this.emit({ type: "edit", id, change: change.kind, previous, next });
    return next;
  }

  travel(direction, id = this.selected) {
    const previous = this.get(id);
    const history = this.histories.get(id);
    if (direction !== "undo" && direction !== "redo") throw new TypeError("Unknown history action");
    const [from, to] = direction === "undo"
      ? [history.past, history.future]
      : [history.future, history.past];
    if (!from.length) return previous;
    const restored = from.pop();
    const next = manuscript({ ...restored, revision: previous.revision + 1 });
    to.push(previous);
    this.stories.set(id, next);
    this.emit({ type: "edit", id, change: direction, previous, next });
    return next;
  }

  historyState(id = this.selected) {
    const history = this.histories.get(id);
    return { undo: history.past.length, redo: history.future.length };
  }

  newBlockId(id = this.selected) {
    const story = this.get(id);
    const used = new Set(story.blocks.map(block => block.id));
    let ordinal = story.blocks.length + 1;
    while (used.has("p-" + ordinal)) ordinal++;
    return "p-" + ordinal;
  }
}
