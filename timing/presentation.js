export class PresentationWatch {
  constructor(clock, report) {
    this.clock = clock;
    this.report = report;
    this.token = null;
    this.current = null;
  }

  mount({ story, revision, frame, page, at }) {
    this.close("replaced");
    const candidate = { story, revision, frame, page, mountedAt: at };
    this.current = candidate;
    this.token = this.clock.request(first => {
      if (this.current !== candidate) return;
      this.token = this.clock.request(second => this.confirm(candidate, first, second));
    });
  }

  confirm(candidate, first, second) {
    if (this.current !== candidate) return;
    this.current = null;
    this.token = null;
    this.report("page-frame-checkpoint", this.clock.now(), {
      ...candidate,
      first,
      second,
      gap: second - first
    });
  }

  close(reason) {
    if (this.token !== null) this.clock.cancel(this.token);
    this.token = null;
    const candidate = this.current;
    this.current = null;
    if (candidate && reason) {
      this.report("page-frame-cancelled", this.clock.now(), {
      ...candidate, reason
      });
    }
  }
}
