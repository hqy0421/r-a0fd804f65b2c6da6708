import { makeScript } from "../editor/replay.js";

const titles = [
  ["tideline", "At the tide line", "Hours of the estuary", [
    "The mud holds a print for less than an hour. It keeps sea grass much longer. At dawn the path below the footbridge has the blue cast of unglazed pottery; soon the whole bank will look like paper left in a window.",
    "The tide arrangement on the harbor wall is a civic calendar. The harbor room writes down every high and low in a ruled ledger. They put a dot next to the mornings when wind brought the water in early.",
    "A cormorant made three attempts at the same crossing. We could recognize it by the thin white mark above its eye. The smallest fishing boats had already slipped beyond the turn at the reeds.",
    "If you stop above the turning basin you can hear the water before it moves around the last buoy. Farther upstream the sound changes to a series of small, regular taps."
  ]],
  ["allotment", "The evening allotment", "A map of the beds", [
    "Somebody has lettered the bed markers in violet pencil. Three pens lie in the seed box with the broken secateurs. The gate opens toward the garden so you can wheel a barrow straight in.",
    "The columns of the planting book are narrower than a thumb. There is room for the date and the variety, but the notes move into the margin after the visit of the first frost.",
    "On the quiet weeks Rosa counts the empty pots. She separates the cracked ones from the ones we brought new seedlings in. Each tray we bring back saves someone a walk to the supply shed."
  ]],
  ["night-bus", "Night service", "The last subdivision", [
    "The bus stands at the hospital entrance while the driver folds a square of paper into the ticket machine. Four people are waiting. Each one knows where the ones ahead will probably get off.",
    "Street lamps come on in small groups as the road bends. Someone left a full water bottle on the rack, tucked into the worn corner where it will travel without rolling.",
    "Past the stone works the hedges are high enough to erase every house number. When the bus stops the lights feel closer and you can see the edge of the pavement catching rain."
  ]]
];

function makeStory([id, title, heading, copy], paragraphs) {
  const blocks = [{ id: "heading", role: "heading", text: heading }];
  for (let index = 0; index < paragraphs; index++) {
    const body = copy[index % copy.length];
    const label = index >= copy.length ? "Dispatch " + (index + 1) + ". " : "";
    blocks.push({
      id: "note-" + (index + 1),
      role: index % 11 === 9 ? "quote" : index % 13 === 11 ? "caption" : "body",
      text: label + body
    });
  }
  return { id, title, blocks };
}

export const issue = titles.map((story, index) => makeStory(story, [28, 60, 42][index]));

const lines = [
  " The light had started to move.",
  " We recorded the change before opening the gate.",
  " Two small marks stayed visible on the far side.",
  " That detail belongs with the field notes.",
  " There was room for another line along the bottom."
];

function alternating() {
  const commands = [];
  for (let index = 0; index < 22; index++) {
    const story = titles[index % titles.length][0];
    const at = index * 25;
    if (index % 4 === 0) commands.push({ at, kind: "select", story });
    commands.push({
      at, kind: "append", story,
      blockId: "note-" + (1 + index % 8),
      value: lines[index % lines.length]
    });
  }
  return commands;
}

export const sequences = Object.freeze({
  revisions: makeScript("Rapid revisions", "Repeated edits to the lead story", [
    { at: 0, story: "tideline", kind: "select" },
    ...Array.from({ length: 23 }, (_, index) => ({
      at: 18 * (index + 1), story: "tideline", kind: "append",
      blockId: "note-" + (1 + index % 5), value: lines[index % lines.length]
    }))
  ]),
  alternating: makeScript("Competing stories", "Edits across all three stories and changes of focus", alternating()),
  proofing: makeScript("Page-size proofing", "Alternating paper widths with edits between settings", [
    { at: 0, story: "allotment", kind: "select" },
    ...Array.from({ length: 17 }, (_, index) => ({
      at: 26 + 44 * index, story: "allotment",
      kind: index % 3 ? "shift-width" : "append",
      value: index % 3 ? (index % 2 ? -18 : 18) : lines[index % lines.length]
    }))
  ])
});
