const colors = {
  input: "#006757",
  proof: "#315b83",
  background: "#809468",
  other: "#beb5a3",
  draw: "#8a2f6b"
};

export class FrameChart {
  constructor(canvas, select) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.select = select;
    this.frames = [];
    this.drawsByFrame = new Map();
    this.selection = null;
    this.box = null;
    this.canvas.addEventListener("click", event => this.click(event));
    this.canvas.addEventListener("keydown", event => this.key(event));
  }

  update(frames, selection, draws = []) {
    this.frames = frames.slice(-45);
    this.selection = selection;
    this.drawsByFrame = new Map();
    for (const draw of draws) {
      if (!Number.isInteger(draw.frame)) continue;
      const entry = this.drawsByFrame.get(draw.frame) ?? { count: 0, cost: 0 };
      entry.count++;
      entry.cost += Number.isFinite(draw.duration) ? draw.duration : 0;
      this.drawsByFrame.set(draw.frame, entry);
    }
    this.draw();
  }

  draw() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = this.canvas.ownerDocument.defaultView.devicePixelRatio || 1;
    this.canvas.width = Math.round(rect.width * ratio);
    this.canvas.height = Math.round(rect.height * ratio);
    const ctx = this.context;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = "#fbfaf5";
    ctx.fillRect(0, 0, rect.width, rect.height);
    const x = 40;
    const y = 10;
    const width = rect.width - x - 8;
    const height = rect.height - y - 20;
    const maximum = Math.max(16, ...this.frames.map(frame => Math.max(frame.limit, frame.end - frame.start)));
    const scale = height / maximum;
    const bar = width / Math.max(24, this.frames.length);
    this.box = { x, y, width, height, bar };
    ctx.font = "10px system-ui";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = "#e1ddd0";
    ctx.fillStyle = "#675f4e";
    for (const fraction of [0, 0.5, 1]) {
      const h = y + height * (1 - fraction);
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + width, h);
      ctx.stroke();
      ctx.fillText(Math.round(maximum * fraction) + " ms", 3, h);
    }
    let previous = null;
    for (const [index, frame] of this.frames.entries()) {
      const left = x + index * bar;
      const budgetY = y + height - frame.limit * scale;
      const stackTop = this.drawFrame(ctx, frame, left, y + height, bar, scale);
      this.drawDrawMarker(ctx, frame, left + (bar - 2) / 2 + 1, stackTop, y);
      if (previous !== null) {
        ctx.strokeStyle = "#765117";
        ctx.beginPath();
        ctx.moveTo(left - bar / 2, previous);
        ctx.lineTo(left + bar / 2, budgetY);
        ctx.stroke();
      }
      previous = budgetY;
      if (frame.frame === this.selection) {
        ctx.strokeStyle = "#122b27";
        ctx.strokeRect(left + 0.5, y - 4, Math.max(1, bar - 1), height + 9);
      }
    }
    if (!this.frames.length) {
      ctx.fillStyle = "#675f4e";
      ctx.fillText("Waiting for layout work", x + 8, y + height / 2);
    }
  }

  drawFrame(ctx, frame, left, bottom, bar, scale) {
    let cursor = bottom;
    const width = Math.max(1, bar - 2);
    let used = 0;
    for (const slice of frame.slices) {
      const elapsed = slice.end - slice.start;
      const height = elapsed * scale;
      cursor -= height;
      ctx.fillStyle = colors[slice.lane] ?? colors.other;
      ctx.fillRect(left + 1, cursor, width, height);
      used += elapsed;
    }
    const stackTop = cursor;
    const remainder = Math.max(0, frame.end - frame.start - used) * scale;
    ctx.fillStyle = colors.other;
    ctx.fillRect(left + 1, cursor - remainder, width, remainder);
    if (frame.missed) {
      ctx.fillStyle = "#b34e31";
      ctx.fillRect(left + 1, bottom + 4, width, 4);
    }
    return stackTop;
  }

  drawDrawMarker(ctx, frame, centerX, stackTop, topBound) {
    const entry = this.drawsByFrame.get(frame.frame);
    if (!entry) return;
    const radius = Math.min(6, 3.2 + Math.log1p(entry.count) * 1.1);
    const centerY = Math.max(topBound + radius + 1, stackTop - radius - 3);
    ctx.beginPath();
    ctx.moveTo(centerX, centerY - radius);
    ctx.lineTo(centerX + radius, centerY);
    ctx.lineTo(centerX, centerY + radius);
    ctx.lineTo(centerX - radius, centerY);
    ctx.closePath();
    ctx.fillStyle = colors.draw;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255,250,245,0.9)";
    ctx.stroke();
  }

  click(event) {
    if (!this.box) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const index = Math.floor((x - this.box.x) / this.box.bar);
    const frame = this.frames[index];
    if (frame) this.select(frame.frame);
  }

  key(event) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = this.frames.findIndex(frame => frame.frame === this.selection);
    const by = event.key === "ArrowLeft" ? -1 : 1;
    const next = this.frames[Math.max(0, Math.min(this.frames.length - 1, index + by))];
    if (next) this.select(next.frame);
  }
}
