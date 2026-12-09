import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { serve } from "../tools/serve.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const executable = [
  process.env.FRAMEQUEUE_CHROMIUM,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe"
].filter(Boolean).find(name => existsSync(name));

async function until(fn, label, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await delay(35);
  }
  throw new Error("Timed out: " + label);
}

class CDP {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.requests = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = this.requests.get(message.id);
        if (!request) return;
        this.requests.delete(message.id);
        if (message.error) request.reject(new Error(message.error.message));
        else request.resolve(message.result);
      } else {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
      }
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new CDP(socket);
  }

  on(event, listener) {
    const handlers = this.listeners.get(event) ?? [];
    handlers.push(listener);
    this.listeners.set(event, handlers);
  }

  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  close() {
    this.socket.close();
  }
}

const click = id => `document.getElementById(${JSON.stringify(id)}).click()`;
const state = `(() => ({
  proof: document.getElementById('paper-stage')?.dataset.revision,
  story: document.getElementById('paper-stage')?.dataset.story,
  status: document.getElementById('proof-status')?.textContent,
  signable: !document.getElementById('sign-proof')?.disabled
}))()`;

test("Real Chromium frame scheduling, task and paint evidence, and proof workflow", { timeout: 75000 }, async () => {
  assert.ok(executable, "Set FRAMEQUEUE_CHROMIUM to installed Chromium");
  const server = await serve(0);
  const profile = new URL("../.probe-" + process.pid + "/", import.meta.url);
  await mkdir(profile);
  const profilePath = fileURLToPath(profile);
  const chrome = spawn(executable, [
    "--headless=new", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
    "--user-data-dir=" + profilePath, "--window-size=1280,1000", "about:blank"
  ], { stdio: "ignore", windowsHide: true });
  let cdp;
  let rootCdp;
  try {
    const port = await until(async () => {
      try { return (await readFile(new URL("DevToolsActivePort", profile), "utf8")).split(/\r?\n/)[0]; }
      catch { return null; }
    }, "Chromium debugger");
    const endpoint = "http://127.0.0.1:" + port;
    const version = await (await fetch(endpoint + "/json/version")).json();
    const targets = await (await fetch(endpoint + "/json/list")).json();
    const page = targets.find(target => target.type === "page");
    cdp = await CDP.connect(page.webSocketDebuggerUrl);
    rootCdp = await CDP.connect(version.webSocketDebuggerUrl);
    const errors = [];
    cdp.on("Runtime.exceptionThrown", event => errors.push(event.exceptionDetails.text));
    const counts = {};
    const renderEvents = [];
    let traceDone = false;
    rootCdp.on("Tracing.dataCollected", event => {
      for (const item of event.value) {
        counts[item.name] = (counts[item.name] ?? 0) + 1;
        if (["Paint", "Layout", "FireAnimationFrame", "DrawFrame", "BeginFrame"].includes(item.name) &&
          renderEvents.length < 180) {
          renderEvents.push({ name: item.name, timestamp: item.ts, duration: item.dur ?? 0, phase: item.ph });
        }
      }
    });
    rootCdp.on("Tracing.tracingComplete", () => { traceDone = true; });
    await rootCdp.send("Tracing.start", {
      categories: "devtools.timeline,blink,cc,benchmark",
      transferMode: "ReportEvents"
    });
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/" });
    const first = await until(async () => {
      const current = await cdp.eval(state);
      return current.proof === "1" && current.signable ? current : null;
    }, "initial proof");
    assert.equal(first.story, "tideline");
    await cdp.eval(`(() => {
      const input = document.getElementById('paragraph-text');
      input.value = 'A changed heading for this edition';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return document.getElementById('sign-proof').disabled;
    })()`).then(disabled => assert.equal(disabled, true));
    await until(async () => {
      const current = await cdp.eval(state);
      return current.proof === "2" && current.signable;
    }, "updated proof");
    assert.ok(await cdp.eval("document.querySelector('.paper-line').textContent.includes('A changed')"));
    await cdp.eval(click("sign-proof"));
    assert.ok(await cdp.eval("document.getElementById('proof-status').textContent.includes('Signed revision 2')"));
    await cdp.eval(`(() => {
      const form = document.querySelector('.print-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`);
    await until(() => cdp.eval("!document.getElementById('print-pages').disabled"), "print completion");
    const printed = await cdp.eval("document.querySelectorAll('.print-sheet').length");
    assert.ok(printed >= 2);
    await cdp.eval(`(() => {
      const last = document.getElementById('print-last');
      last.value = '1';
      last.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    assert.equal(await cdp.eval("document.getElementById('print-pages').disabled"), true);
    await cdp.eval(`(() => {
      const input = document.getElementById('paragraph-text');
      input.value = 'A shorter heading';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('proof-source').value = '';
      document.getElementById('proof-source').dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await until(() => cdp.eval("!document.getElementById('compare-run').disabled"), "comparison can start");
    await cdp.eval(click("compare-run"));
    await until(() => cdp.eval("document.getElementById('compare-status').textContent.includes('changed paragraphs')"), "comparison result");
    assert.ok(await cdp.eval("document.querySelector('.comparison-list').textContent.includes('shorter heading')"));
    await cdp.eval(`(() => {
      document.getElementById('proof-source').value = '';
      document.getElementById('proof-source').dispatchEvent(new Event('change', {bubbles:true}));
      document.getElementById('scenario-select').value = 'alternating';
      document.getElementById('scenario-select').dispatchEvent(new Event('change', {bubbles:true}));
      document.getElementById('replay-speed').value = '2';
      document.getElementById('pulse-delay').value = '18';
      document.getElementById('pulse-work').value = '65';
      document.getElementById('pulse-count').value = '5';
      document.getElementById('run-replay').click();
      document.getElementById('pulse-form').dispatchEvent(new Event('submit', {bubbles:true,cancelable:true}));
    })()`);
    await until(() => cdp.eval("document.getElementById('replay-status').textContent.startsWith('Finished') && document.getElementById('pulse-status').textContent.includes('complete')"), "browser contention");
    await until(() => cdp.eval("document.getElementById('queue-summary').textContent.startsWith('No work queued')"), "queue drain");
    await delay(250);
    const trace = await cdp.eval(`(async () => {
      const original = URL.createObjectURL;
      let captured;
      URL.createObjectURL = blob => { captured = blob; return 'blob:framequeue-probe'; };
      const oldClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = () => {};
      try {
        [...document.querySelectorAll('button')].find(button => button.textContent === 'Download JSON').click();
        return JSON.parse(await captured.text());
      } finally {
        URL.createObjectURL = original;
        HTMLAnchorElement.prototype.click = oldClick;
      }
    })()`);
    assert.equal(errors.length, 0, errors.join(", "));
    assert.ok(trace.frames.length >= 10);
    assert.ok(trace.entries.some(entry => entry.type === "longtask" && entry.duration >= 50));
    assert.ok(trace.entries.some(entry => entry.type === "paint" && entry.name === "first-contentful-paint"));
    assert.ok(trace.entries.some(entry => entry.type === "resource" && entry.name.includes("/studio/main.js")));
    assert.ok(trace.frames.some(frame => frame.slices.some(slice => slice.lane === "input")));
    assert.ok(trace.frames.some(frame => frame.slices.some(slice => slice.lane === "background")));
    assert.ok(trace.frames.some(frame => frame.missed > 0));
    assert.ok(trace.events.some(event => event.type === "page-frame-checkpoint"));
    await rootCdp.send("Tracing.end");
    await until(() => traceDone, "Chromium trace completion");
    assert.ok(counts.FireAnimationFrame > 0, "Real browser animation callbacks");
    assert.ok(counts.Paint > 0, "Real browser Paint events");
    assert.ok(counts.Layout > 0, "Real browser layout events");
    const evidence = {
      browser: version.Browser,
      protocol: version["Protocol-Version"],
      executable,
      loopback: true,
      printed,
      first,
      final: await cdp.eval(state),
      trace,
      cdpCounts: Object.fromEntries(Object.entries(counts).filter(([key]) =>
        ["FireAnimationFrame", "Paint", "Layout", "DrawFrame", "BeginFrame", "RunTask", "UpdateLayoutTree"].includes(key))),
      renderEvents,
      errors
    };
    if (process.env.FRAMEQUEUE_EVIDENCE) {
      await writeFile(process.env.FRAMEQUEUE_EVIDENCE, JSON.stringify(evidence, null, 2));
    }
    if (process.env.FRAMEQUEUE_SCREENSHOT) {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      await writeFile(process.env.FRAMEQUEUE_SCREENSHOT, Buffer.from(data, "base64"));
    }
    console.log(JSON.stringify({
      browser: evidence.browser, printed, summary: trace.summary, cdp: evidence.cdpCounts
    }));
  } finally {
    cdp?.close();
    if (rootCdp) {
      // Browser.close is normally answered just before the connection closes.
      await Promise.race([rootCdp.send("Browser.close").catch(() => {}), delay(1000)]);
      rootCdp.close();
    }
    if (chrome.exitCode === null) {
      await Promise.race([new Promise(resolve => chrome.once("exit", resolve)), delay(2500)]);
    }
    if (chrome.exitCode === null) chrome.kill();
    await new Promise(resolve => server.close(resolve));
    try { await rm(profilePath, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }
    catch (error) { console.warn("Profile cleanup:", error.message); }
  }
});
