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

## Check the baseline

```powershell
npm run check
```

The browser probe runs against the build with installed Chrome or Edge. Set `FRAMEQUEUE_CHROMIUM` to an executable path to override detection. Optional `FRAMEQUEUE_EVIDENCE` points at a JSON file for the measured output. The probe starts its own loopback server and ends its isolated headless browser after the check.

The application starts at `studio/main.js`. Editor events reach `preview/coordinator.js`, which submits layout and commit work to `scheduler/driver.js`. `studio/proof-panel.js` installs a page and handles signing. `studio/print-panel.js` uses the same driver to prepare pages from signed editions. Browser entries and app timings are available in the trace panel.
