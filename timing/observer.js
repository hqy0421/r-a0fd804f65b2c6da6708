const candidates = ["longtask", "long-animation-frame", "paint", "resource"];

function normalize(entry) {
  const base = {
    type: entry.entryType,
    name: entry.name,
    start: entry.startTime,
    duration: entry.duration
  };
  switch (entry.entryType) {
    case "longtask":
      return {
        ...base,
        contexts: (entry.attribution ?? []).map(item => ({
          name: item.name,
          type: item.containerType
        }))
      };
    case "long-animation-frame":
      return {
        ...base,
        blocking: entry.blockingDuration,
        renderStart: entry.renderStart,
        styleAndLayoutStart: entry.styleAndLayoutStart,
        firstUIEventTimestamp: entry.firstUIEventTimestamp,
        scripts: Array.from(entry.scripts ?? [], item => ({
          invoker: item.invoker,
          duration: item.duration,
          forcedStyleAndLayoutDuration: item.forcedStyleAndLayoutDuration
        }))
      };
    case "resource":
      return {
        ...base,
        initiator: entry.initiatorType,
        transfer: entry.transferSize,
        decoded: entry.decodedBodySize
      };
    default:
      return base;
  }
}

export class BrowserObserver {
  constructor(window, receive) {
    this.context = window;
    this.receive = receive;
    this.observers = new Map();
    this.support = Object.fromEntries(candidates.map(type => [type, false]));
  }

  start() {
    const Observer = this.context.PerformanceObserver;
    if (!Observer) return this.support;
    for (const type of candidates) {
      if (this.observers.has(type) || !Observer.supportedEntryTypes.includes(type)) continue;
      const observer = new Observer(list => {
        for (const entry of list.getEntries()) this.receive(normalize(entry));
      });
      try {
        observer.observe({ type, buffered: true });
        this.observers.set(type, observer);
        this.support[type] = true;
      } catch {
        observer.disconnect();
      }
    }
    return this.support;
  }

  close() {
    for (const observer of this.observers.values()) observer.disconnect();
    this.observers.clear();
  }
}
