function optionsFor(edition, { first = 1, last = edition.pages.length, cover = true } = {}) {
  if (!Number.isInteger(first) || !Number.isInteger(last) ||
    first < 1 || last < first || last > edition.pages.length) {
    throw new RangeError("Choose a page range within the signed proof");
  }
  return { first, last, cover };
}

export class PrintRun {
  constructor(proof, options) {
    this.proof = proof;
    this.options = optionsFor(proof.edition, options);
    this.from = this.options.first - 1;
    this.to = this.options.last;
    this.cursor = this.from;
    this.phase = "queued";
  }

  get progress() {
    return { completed: this.cursor - this.from, total: this.to - this.from };
  }

  next() {
    if (this.cursor >= this.to) return null;
    const page = this.proof.edition.pages[this.cursor];
    this.cursor++;
    return page;
  }
}

export class PrintCoordinator {
  constructor(driver, sink, report) {
    this.driver = driver;
    this.sink = sink;
    this.report = report;
    this.active = null;
    this.owner = Symbol("print");
  }

  prepare(proof, options) {
    if (!proof?.edition || !Number.isSafeInteger(proof.key)) {
      throw new TypeError("Choose a signed proof before preparing a printout");
    }
    const run = new PrintRun(proof, options);
    this.cancel();
    this.active = run;
    this.report(run);
    this.driver.submit({
      owner: this.owner,
      label: "print",
      revision: proof.revision,
      lane: "background",
      kind: "print-page",
      fail: error => this.fail(run, error),
      step: ({ deadline, now }) => this.step(run, deadline, now)
    });
  }

  step(run, deadline, now) {
    if (this.active !== run) return true;
    if (run.phase === "queued") {
      this.sink.begin(run.proof, run.options);
      run.phase = "working";
    }
    do {
      this.sink.add(run.next());
    } while (run.progress.completed < run.progress.total && now() < deadline);
    if (run.progress.completed === run.progress.total) {
      this.sink.finish();
      run.phase = "ready";
    }
    this.report(run);
    return run.phase === "ready";
  }

  fail(run, error) {
    if (this.active !== run) return;
    this.sink.clear();
    run.phase = "failed";
    run.error = String(error.message ?? error);
    this.report(run);
  }

  canPrint(key) {
    return this.active?.phase === "ready" && this.active.proof.key === key;
  }

  cancel() {
    if (!this.active) return;
    this.driver.cancelOwner(this.owner);
    this.sink.clear();
    this.active = null;
    this.report(null);
  }
}
