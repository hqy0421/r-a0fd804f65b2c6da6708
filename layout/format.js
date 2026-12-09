const ranges = Object.freeze({
  width: [240, 920],
  height: [260, 1200],
  margin: [12, 80],
  size: [11, 28],
  leading: [1.05, 2],
  spacing: [0, 30]
});

export const defaultFormat = Object.freeze({
  width: 448,
  height: 594,
  margin: 36,
  size: 16,
  leading: 1.42,
  spacing: 10,
  family: "serif",
  align: "left"
});

export function normalizeFormat(input = {}) {
  const result = { ...defaultFormat };
  for (const [key, [low, high]] of Object.entries(ranges)) {
    if (input[key] === undefined) continue;
    const value = Number(input[key]);
    if (!Number.isFinite(value) || value < low || value > high) {
      throw new RangeError(key + " must be between " + low + " and " + high);
    }
    result[key] = Math.round(value * 100) / 100;
  }
  if (input.family !== undefined) {
    if (!["serif", "sans", "mono"].includes(input.family)) throw new RangeError("Unsupported face");
    result.family = input.family;
  }
  if (input.align !== undefined) {
    if (!["left", "center", "right"].includes(input.align)) throw new RangeError("Unsupported alignment");
    result.align = input.align;
  }
  return Object.freeze(result);
}

const families = {
  serif: 'Georgia, "Times New Roman", serif',
  sans: 'Arial, sans-serif',
  mono: 'Consolas, monospace'
};

export function blockStyle(role, format) {
  let size = format.size;
  let inset = 0;
  let weight = 400;
  let italic = false;
  let leading = format.leading;
  let spaceAfter = format.spacing;
  let family = families[format.family];
  switch (role) {
    case "heading":
      size = Math.round(size * 1.46);
      weight = 700;
      leading = 1.17;
      spaceAfter += 3;
      break;
    case "quote":
      inset = Math.round(size * 0.9);
      italic = true;
      break;
    case "caption":
      size = Math.max(10, Math.round(size * 0.8));
      family = families.sans;
      leading = 1.24;
      spaceAfter = Math.round(spaceAfter * 0.7);
      break;
  }
  const font = (italic ? "italic " : "") + weight + " " + size + "px " + family;
  return Object.freeze({
    font,
    lineHeight: Math.ceil(size * leading),
    align: format.align,
    inset,
    usableWidth: Math.max(1, format.width - 2 * (format.margin + inset)),
    spaceAfter
  });
}

export function paperBox(format) {
  return {
    left: format.margin,
    top: format.margin,
    width: format.width - 2 * format.margin,
    height: format.height - 2 * format.margin,
    right: format.width - format.margin,
    bottom: format.height - format.margin
  };
}
