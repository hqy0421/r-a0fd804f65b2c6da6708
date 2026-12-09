# FrameQueue

FrameQueue is a browser workbench for preparing page proofs. Editing creates a new manuscript revision. Measuring and laying out paragraphs, installing the current proof, and preparing signed print pages share the Chromium main thread. The frame trace shows where each priority spends time.

## Start on Windows

Use Node.js 22 or newer and npm. FrameQueue has no third-party package dependencies. The app and browser probe use loopback.

```powershell
npm ci
npm run build
npm start
```

Open http://127.0.0.1:4343 in Chrome or Edge. Set `FRAMEQUEUE_PORT` before starting to choose another port. The build validates JavaScript and emits the native ES module graph with a file manifest in `dist/`.

## Try the issue

1. Choose a story and edit a paragraph. The live proof shows the last completed revision while the new one lays out. Open **Paper settings** to change type size or page dimensions.
2. Turn a page or search for a line. When **Sign current proof** is enabled, sign the edition to retain those pages. Try another edit and use the edition picker to return to the signed copy.
3. Open **Print signed pages**, select a signed edition and a range, and prepare the pages. The print button becomes available when page assembly completes. After making another revision, use **Compare with a signed revision** to see where paragraphs moved or reflowed. The comparison runs at background priority and lets you jump to either edition.
4. In **Workload**, run **Competing stories** and observe the queue. Use **Pause layout** to hold work while making edits. Run main-thread pulses while layout is active to see opportunities missed. Try a pulse above 50 ms for the long-task observer.
5. Select a frame in **Frame trace** and look at its work, stop reason, and overlapping browser entries. **Download JSON** saves the current trace.

The trace labels refresh gaps as estimates. Browser first-paint entries describe startup and the long animation frame API covers long frames. A page checkpoint uses two successive rAF callbacks as evidence that the mounted page remained current across a rendering opportunity. Chromium's actual compositor events can be inspected separately in the browser probe. The app retains manuscripts and signed proofs in the current session.

## Draw-adaptive frame quota

A fixed draw reserve leaves complex proof mounts to steal frame time from the rest of the queue. The frame quota is now decided by the **actual measured cost of mounting a proof page**: `studio/proof-panel.js` times the real `replaceChildren(paintPage(...))` mount in `timing/proof-draw.js`, and `studio/controller.js` feeds that canonical `proof-draw` record to `scheduler/governor.js` — the only input that can move the quota.

The governor keeps an EMA (weight 0.6) of measured mount milliseconds with hysteretic bands:

| Level | Enter / exit (ms EMA) | cap | reserve | max slices / frame |
| --- | --- | --- | --- | --- |
| `normal` | — | 8 | 3 | 64 |
| `elevated` | 1.6 / 1.1 | 7 | 5 | 6 |
| `heavy` | 3.8 / 2.7 | 6 | 8 | 4 |
| `critical` | 7.5 / 5.6 | 5 | 11 | 2 |

A run of at least two strictly rising measured costs with the last sample at/above 1.6 ms escalates one extra notch ("complex drafts keep getting more expensive"). Raising the reserve keeps painting time inside the frame, while shrinking the work cap and the per-frame cooperative slice ceiling reduces same-frame preemption by layout work. The quota snapshot is captured when a frame opens, so a decision made from a mount inside a commit slice takes effect on the next emitted frame (`effectiveFrame = decision frame + 1`). Mounting simple proofs decays the EMA through the exit bands and returns the quota to the ordinary baseline `{cap: 8, reserve: 3, maxSlices: 64}`. The **Work cap** / **Paint reserve** form in Workload sets a new manual baseline and restarts adaptive state; **Clear trace** resets the governor and the diagnostic ledgers.

Isolation is by construction: BrowserObserver long-task entries, the main-thread pulse generator (`timing/load.js`), and replay timers never call the governor. `observeDraw` also rejects anything that is not a canonical `evidence: "measured"` record with a finite non-negative duration, so unrelated workloads or guessed timings cannot raise the reserve. Policy bands, rise escalation, hysteresis, recovery, the evidence guard, manual baselines and pulse isolation are covered by `tests/draw-budget.test.js`.

### Frame trace audit

- The chart draws purple diamonds on the frames that contain measured proof mounts.
- The stats row adds **Proof draws**, **Draw p90** and **Budget mode**; the Workload panel shows the live quota line with the exact proof citation that set it (`story r<revision> p<page> measured <ms>`).
- **Draw-adaptive frame quota** contains two tables: *Quota changes by emitted frame* (frame number, limit/cap/reserve/slices before → after, and the trigger cell) and *Budget decisions* (decision frame, effective frame, level, quota deltas, trigger). Proof triggers are purple and cite the draw id and proof coordinates; unmatched changes are marked `unknown` in red.
- Selecting a frame shows its quota snapshot and a **Proof drawing (measured mounts)** table (story, revision, page, line count, mount cost, evidence) separate from the ordinary task-slice table.

### Downloaded JSON

**Download JSON** writes `framequeue-trace.json` with the existing trace plus:

- `draws[]` — every measured mount: `id`, `type: "proof-draw"`, `evidence: "measured"`, `basis: "proof-page-mount"`, `at`, tagged `frame`, and `story/revision/page/proofKey/lines/nodes/duration`.
- `budgetAdjustments[]` — every governor decision: `id`, `frame`, `effectiveFrame`, `level`, `from`, `to`, `policy` (`ema`, `riseStreak`, `drawId`), and `cause`.
- `quotaChanges[]` — one row per emitted frame whose quota actually changed, with `changed[]`, partial `from`/`to` slices, full `quotaFrom`/`quotaTo` snapshots, `limitFrom`/`limitTo`, `adjustmentId`, and `trigger`.
- `trigger.status` is `"proof-draw"` (with the exact proof and measured duration), `"manual"` (the form config), or `"unknown"` with a reason when no adjustment/draw evidence matches the change.
- `budget` is the live governor snapshot (`level`, `baseline`, `current`, `ema`, `riseStreak`, `drawCount`); `summary.draws`, `summary.drawTime` and `summary.drawCost` (median/p90/max) summarize the evidence.

Thresholds are calibrated for ordinary desktop/CI machines where complex proofs mount dozens of line nodes. On a very fast unthrottled machine, small pages may measure well under a millisecond and leave the quota at normal; the band logic itself is exercised deterministically with synthetic durations in the unit tests, and the browser probe drives the full chain with CPU throttling plus maximum-density pages.

## Check the baseline

```powershell
npm run check
```

The browser probe runs against the build with installed Chrome or Edge. Set `FRAMEQUEUE_CHROMIUM` to an executable path to override detection. Optional `FRAMEQUEUE_EVIDENCE` points at a JSON file for the measured output. The probe starts its own loopback server and ends its isolated headless browser after the check.

The application starts at `studio/main.js`. Editor events reach `preview/coordinator.js`, which submits layout and commit work to `scheduler/driver.js`. `studio/proof-panel.js` installs a page and handles signing. `studio/print-panel.js` uses the same driver to prepare pages from signed editions. Browser entries and app timings are available in the trace panel.
