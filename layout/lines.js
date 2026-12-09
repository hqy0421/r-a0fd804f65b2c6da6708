import { blockStyle } from "./format.js";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function breakPoints(text, start, end) {
  const natural = [];
  const all = [];
  const part = text.slice(start, end);
  for (const item of segmenter.segment(part)) {
    const limit = start + item.index + item.segment.length;
    all.push(limit);
    if (/[\s\-\u2013\u2014/\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(item.segment)) {
      natural.push(limit);
    }
  }
  if (natural.at(-1) !== end) natural.push(end);
  return { natural, all };
}

function firstAfter(values, offset) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function fittingEnd(values, offset, fits) {
  const start = firstAfter(values, offset);
  if (start === values.length || !fits(values[start])) return offset;
  // Bracket locally: a very long paragraph should not measure its entire suffix per line.
  let step = 1;
  while (start + step < values.length && fits(values[start + step])) step *= 2;
  let low = start;
  let high = Math.min(values.length - 1, start + step);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(values[middle])) low = middle;
    else high = middle - 1;
  }
  return values[low];
}

export function wrapBlock(block, format, meter) {
  const style = blockStyle(block.role, format);
  const lines = [];
  const text = block.text;
  function makeLine(start, end) {
    const content = text.slice(start, end).replace(/[ \t]+$/u, "").replace(/\t/g, "    ");
    return {
      blockId: block.id,
      start,
      end,
      text: content,
      width: meter.width(style.font, content),
      ordinal: lines.length
    };
  }
  let start = 0;
  while (start <= text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline;
    if (start === end) lines.push(makeLine(start, end));
    else {
      const points = breakPoints(text, start, end);
      let offset = start;
      while (offset < end) {
        const fits = limit => makeLine(offset, limit).width <= style.usableWidth;
        let stop = fittingEnd(points.natural, offset, fits);
        if (stop === offset) {
          stop = fittingEnd(points.all, offset, fits);
          if (stop === offset) stop = points.all[firstAfter(points.all, offset)];
        }
        lines.push(makeLine(offset, stop));
        offset = stop;
      }
    }
    if (newline < 0) break;
    start = newline + 1;
  }
  return { id: block.id, role: block.role, style, lines };
}
