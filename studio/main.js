import { issue, sequences } from "../samples/issue.js";
import { StudioController } from "./controller.js";
import { EditorPanel } from "./editor-panel.js";
import { IssuePanel } from "./issue-panel.js";
import { LoadPanel } from "./load-panel.js";
import { ProofPanel, paintPage } from "./proof-panel.js";
import { PrintPanel } from "./print-panel.js";
import { ComparisonPanel } from "./compare-panel.js";
import { TracePanel } from "./trace-panel.js";

const controller = new StudioController(window, issue);
const status = document.getElementById("studio-status");
const title = document.getElementById("focused-story");
const issuePanel = new IssuePanel(
  document.getElementById("issue-panel"), controller.desk, controller.preview, controller.shelf
);
const notify = (message, type = "notice") => {
  status.textContent = message;
  status.dataset.type = type;
  issuePanel.refreshAll();
  printPanel.refresh();
  comparison.refresh();
};
const editor = new EditorPanel(document.getElementById("editor-panel"), controller.desk, notify);
const proof = new ProofPanel(
  document.getElementById("proof-panel"),
  controller.desk,
  controller.preview,
  controller.shelf,
  notify,
  (event, edition, page) => controller.mounted(event, edition, page),
  (fields, mount) => controller.recordProofDraw(fields, mount)
);
const load = new LoadPanel(document.getElementById("load-panel"), controller, sequences);
const trace = new TracePanel(document.getElementById("trace-panel"), controller);
const printPanel = new PrintPanel(document.getElementById("proof-panel"), controller, paintPage);
const comparison = new ComparisonPanel(document.getElementById("proof-panel"), controller, proof);
const unsubscribe = controller.subscribe(event => {
  trace.invalidate();
  if (event.type === "replay") load.updateReplay(event.replay);
  if (event.type.startsWith("load")) load.updateLoad(event);
  if (event.type === "budget-adjustment") load.updateBudget(event);
  if (event.type === "focus" || event.type === "edit") {
    title.textContent = controller.desk.get().title;
  }
});
title.textContent = controller.desk.get().title;
controller.start();

window.addEventListener("pagehide", event => {
  if (event.persisted) return;
  unsubscribe();
  editor.close();
  proof.close();
  trace.close();
  issuePanel.close();
  printPanel.close();
  comparison.close();
  controller.close();
});
