import { normalizeFormat } from "../layout/format.js";

const roles = new Set(["heading", "body", "quote", "caption"]);
const maxParagraphs = 512;
const maxText = 16000;

function cleanBlock(input, index) {
  const id = String(input.id ?? "").trim();
  const role = input.role ?? "body";
  if (!id || !roles.has(role)) {
    throw new RangeError("Invalid paragraph at position " + (index + 1));
  }
  const text = String(input.text ?? "").replace(/\r\n?/g, "\n");
  if (text.length > maxText) {
    throw new RangeError("A paragraph exceeds " + maxText + " characters");
  }
  return Object.freeze({ id, role, text });
}

export function manuscript(input) {
  const id = String(input.id ?? "").trim();
  const title = String(input.title ?? "").trim();
  if (!id || !title) {
    throw new TypeError("A story needs an identifier and a title");
  }
  if (!Array.isArray(input.blocks) || !input.blocks.length || input.blocks.length > maxParagraphs) {
    throw new RangeError("A story needs between one and 512 paragraphs");
  }
  const blocks = input.blocks.map(cleanBlock);
  if (new Set(blocks.map(block => block.id)).size !== blocks.length) {
    throw new RangeError("Paragraph identifiers must be unique within a story");
  }
  return Object.freeze({
    id,
    title,
    blocks: Object.freeze(blocks),
    format: normalizeFormat(input.format),
    revision: Number.isSafeInteger(input.revision) && input.revision > 0 ? input.revision : 1
  });
}

export function editStory(story, change) {
  const blocks = story.blocks.slice();
  const index = blocks.findIndex(block => block.id === change.blockId);
  let title = story.title;
  let format = story.format;
  switch (change.kind) {
    case "paragraph": {
      if (index < 0) throw new RangeError("Paragraph no longer exists");
      const previous = blocks[index];
      const next = cleanBlock({ ...previous, ...change.value, id: previous.id }, index);
      if (next.role === previous.role && next.text === previous.text) return story;
      blocks[index] = next;
      break;
    }
    case "insert": {
      const at = change.blockId === null ? 0 : index + 1;
      if (index < 0 && change.blockId !== null) throw new RangeError("Missing insertion point");
      blocks.splice(at, 0, cleanBlock(change.value, at));
      break;
    }
    case "remove": {
      if (index < 0) throw new RangeError("Missing paragraph");
      if (blocks.length === 1) throw new RangeError("Keep one paragraph in the story");
      blocks.splice(index, 1);
      break;
    }
    case "move": {
      if (index < 0) throw new RangeError("Missing paragraph");
      const to = change.to;
      if (!Number.isInteger(to) || to < 0 || to >= blocks.length) {
        throw new RangeError("Invalid paragraph destination");
      }
      if (to === index) return story;
      blocks.splice(to, 0, blocks.splice(index, 1)[0]);
      break;
    }
    case "format": {
      format = normalizeFormat({ ...format, ...change.value });
      if (Object.keys(format).every(key => format[key] === story.format[key])) return story;
      break;
    }
    case "title": {
      title = String(change.value).trim();
      if (title === story.title) return story;
      break;
    }
    default:
      throw new TypeError("Unknown edit " + change.kind);
  }
  return manuscript({ ...story, blocks, title, format, revision: story.revision + 1 });
}

export function storyCounts(story) {
  let words = 0;
  let characters = 0;
  let headings = 0;
  for (const block of story.blocks) {
    words += block.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
    characters += Array.from(block.text).length;
    if (block.role === "heading") headings++;
  }
  return { words, characters, headings, paragraphs: story.blocks.length };
}
