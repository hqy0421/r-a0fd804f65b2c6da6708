let drawSequence = 0;

/**
 * Times the synchronous cost of mounting one proof page into the preview
 * stage: building every positioned line node and attaching the page fragment.
 *
 * The measurement uses the same performance clock as the frame driver, so a
 * draw record can be correlated with the frames around it. It is the only
 * evidence allowed to move the draw-adaptive budget; browser long tasks and
 * main-thread pulses are separate signals and never feed it.
 */
export function measureProofDraw(clock, fields, mount) {
  if (typeof mount !== "function") throw new TypeError("A proof draw needs a mount action");
  const started = clock.now();
  const mounted = mount();
  const ended = clock.now();
  const duration = Math.max(0, ended - started);
  const draw = Object.freeze({
    type: "proof-draw",
    id: ++drawSequence,
    evidence: "measured",
    basis: "proof-page-mount",
    ...fields,
    at: ended,
    duration: Math.round(duration * 1000) / 1000
  });
  return { draw, mounted };
}

/** Reset the per-page sequence (used by tests and diagnostic resets). */
export function resetProofDrawSequence() {
  drawSequence = 0;
}
