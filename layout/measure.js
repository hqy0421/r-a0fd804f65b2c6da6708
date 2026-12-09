export class TextMeter {
  constructor(readWidth, capacity = 1800) {
    this.readWidth = readWidth;
    this.capacity = capacity;
    this.cache = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  static fromCanvas(document) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas text metrics are unavailable");
    return new TextMeter((font, text) => {
      if (context.font !== font) context.font = font;
      return context.measureText(text).width;
    });
  }

  width(font, text) {
    if (text.length === 0) return 0;
    const key = font + "\u0000" + text;
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      this.hits++;
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    const value = this.readWidth(font, text);
    if (!Number.isFinite(value) || value < 0) throw new Error("Invalid browser text metrics");
    this.misses++;
    // Large lines are measured once and rarely recur during proof reading.
    if (this.capacity > 0 && text.length <= 384) {
      if (this.cache.size >= this.capacity) {
        this.cache.delete(this.cache.keys().next().value);
      }
      this.cache.set(key, value);
    }
    return value;
  }

  stats() {
    const requests = this.hits + this.misses;
    return {
      entries: this.cache.size,
      hits: this.hits,
      misses: this.misses,
      hitRate: requests ? this.hits / requests : 0
    };
  }
}
