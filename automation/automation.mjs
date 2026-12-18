#!/usr/bin/env node
// Offline, zero-dependency RocketChat / FewChat-compatible Instagram AutoDM graph builder and verifier.
// Usage:
//   node automation/automation.mjs test
//   node automation/automation.mjs build campaign.json flow.json
//   node automation/automation.mjs verify campaign.json readback.json

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const readJson = (filePath) => JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
const template = readJson(new URL("./template.json", import.meta.url));
const bubble = (graph, id) => graph.nodes.find((n) => n.id === id)?.data?.bubbles?.[0];
const normalized = (graph) => ({
  ...graph,
  nodes: [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id)),
  edges: [...graph.edges].sort((a, b) => (a.from + a.port).localeCompare(b.from + b.port)),
});

const REQUIRED_EDGES = [
  ["trigger", "next", "intro"],
  ["intro", "guide", "gate"],
  ["gate", "no", "follow"],
  ["follow", "retry", "gate"],
  ["gate", "yes", "guidecard"],
  ["guidecard", "next", "extras"],
  ["extras", "next", "wait"],
  ["wait", "next", "nudge"],
];

function assertHttpsUrl(value, field) {
  assert.equal(typeof value, "string", `${field} must be a string`);
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${field} must be a valid HTTPS URL`);
  }
  assert.equal(parsed.protocol, "https:", `${field} must use https://`);
}

function assertCopy(value, field) {
  assert.equal(typeof value, "string", `${field} must be a string`);
  assert.ok(value.trim().length > 0 && value.length <= 640, `${field} must be 1–640 characters`);
  assert.ok(!/\[.+?\]/.test(value), `${field} still contains an unreplaced [placeholder]`);
  assert.ok(!/https?:|www\.|drive\.google|docs\.google/i.test(value), `Move links out of ${field}; URLs belong in buttons`);
}

function assertButtonLabel(value, field) {
  assert.equal(typeof value, "string", `${field} must be a string`);
  assert.ok(value.trim().length > 0 && value.length <= 20, `${field} must be 1–20 characters (Instagram button limit)`);
}

export function buildFlow(config) {
  const {
    keyword,
    media_id,
    instagram_handle,
    intro,
    delivery,
    extras_text,
    follow_up,
    guide_url,
    community_url,
    call_url,
    linkedin_url,
    guide_button = "📖 Get the guide",
    community_button = "Community",
    call_button = "Book a call",
    linkedin_button = "Connect on LinkedIn",
    followup_button = "Join the community",
  } = config;

  assert.ok(typeof keyword === "string" && /^[A-Z0-9_]{2,28}$/.test(keyword) && keyword !== "KEYWORD", "Set a real uppercase campaign keyword (2-28 chars, A-Z/0-9/_)");
  assert.ok(typeof media_id === "string" && /^(next|[0-9]{10,25})$/.test(media_id), 'media_id must be "next" or a numeric Instagram media ID string');
  assert.ok(typeof instagram_handle === "string" && /^[A-Za-z0-9._]{1,30}$/.test(instagram_handle), "Set a valid Instagram handle without @");

  assertCopy(intro, "intro");
  assertCopy(delivery, "delivery");
  assertCopy(follow_up, "follow_up");
  if (extras_text !== undefined) assertCopy(extras_text, "extras_text");

  assertHttpsUrl(guide_url, "guide_url");
  assertHttpsUrl(community_url, "community_url");
  assertHttpsUrl(call_url, "call_url");
  assertHttpsUrl(linkedin_url, "linkedin_url");

  assertButtonLabel(guide_button, "guide_button");
  assertButtonLabel(community_button, "community_button");
  assertButtonLabel(call_button, "call_button");
  assertButtonLabel(linkedin_button, "linkedin_button");
  assertButtonLabel(followup_button, "followup_button");

  const graph = structuredClone(template);
  graph.trigger.media_id = media_id;
  graph.trigger.public_reply = graph.trigger.public_reply.replaceAll("KEYWORD", keyword);
  graph.more = graph.more.map((t) => ({ ...t, keyword, id: `${keyword.toLowerCase()}_${t.source}` }));

  bubble(graph, "intro").text = intro;
  bubble(graph, "follow").text = `follow @${instagram_handle} then tap below and i'll send you the guide`;
  bubble(graph, "guidecard").text = delivery;
  bubble(graph, "guidecard").buttons[0].title = guide_button;
  bubble(graph, "guidecard").buttons[0].url = guide_url;

  if (extras_text) bubble(graph, "extras").text = extras_text;
  const offerButtons = bubble(graph, "extras").buttons;
  offerButtons[0].title = community_button;
  offerButtons[0].url = community_url;
  offerButtons[1].title = call_button;
  offerButtons[1].url = call_url;
  offerButtons[2].title = linkedin_button;
  offerButtons[2].url = linkedin_url;

  bubble(graph, "nudge").text = follow_up;
  bubble(graph, "nudge").buttons[0].title = followup_button;
  bubble(graph, "nudge").buttons[0].url = community_url;

  verifyInvariants(graph);
  return graph;
}

export function verifyInvariants(graph) {
  assert.equal(graph.trigger.source, "comment");
  assert.equal(graph.trigger.keyword, "*");
  assert.equal(graph.trigger.public_reply.split("\n").length, 4);
  assert.equal(graph.more.length, 2);
  assert.deepEqual(bubble(graph, "intro").buttons, [{ id: "guide", title: "Send me the link" }]);
  assert.equal(graph.nodes.find((n) => n.id === "gate")?.data?.rules?.[0]?.field, "follows");
  assert.equal(bubble(graph, "follow").buttons[0].title, "I followed");
  assert.equal(graph.nodes.find((n) => n.id === "wait")?.data?.seconds, 3600);
  assert.equal(bubble(graph, "guidecard").buttons.length, 1);
  assert.equal(bubble(graph, "extras").buttons.length, 3);
  assert.equal(bubble(graph, "nudge").buttons.length, 1);
  assert.equal(graph.edges.length, REQUIRED_EDGES.length);
  for (const [from, port, to] of REQUIRED_EDGES) {
    assert.equal(graph.edges.find((e) => e.from === from && e.port === port)?.to, to, `Missing or altered edge ${from}:${port} -> ${to}`);
  }
}

export function verifyReadback(config, snapshot) {
  assert.ok(!snapshot.hasDraft, "Read-back has an unpublished pending draft");
  const expected = buildFlow(config);
  const actual = snapshot.graph ?? snapshot;
  if (!isDeepStrictEqual(normalized(expected), normalized(actual))) {
    throw new Error("Flow differs from the verified template and campaign inputs. Inspect the diff before publishing.");
  }
}

function runSelfTest() {
  const sample = readJson(new URL("./example.json", import.meta.url));
  const built = buildFlow(sample);
  verifyReadback(sample, { hasDraft: false, graph: built });

  // Negative checks: ensure guardrails reject unsafe or drifted flows
  assert.throws(() => buildFlow({ ...sample, keyword: "*" }), /keyword/i);
  assert.throws(() => buildFlow({ ...sample, keyword: "KEYWORD" }), /keyword/i);
  assert.throws(() => buildFlow({ ...sample, intro: "grab it at https://example.invalid" }), /links/i);
  assert.throws(() => buildFlow({ ...sample, guide_url: "http://example.invalid/guide" }), /https/i);
  assert.throws(() => buildFlow({ ...sample, intro: "want my [topic] guide?" }), /placeholder/i);
  assert.throws(() => verifyReadback(sample, { hasDraft: true, graph: built }), /pending draft/i);

  const tampered = structuredClone(built);
  bubble(tampered, "intro").buttons[0].url = "https://example.invalid/bypass";
  assert.throws(() => verifyReadback(sample, { hasDraft: false, graph: tampered }), /differs/i);

  console.log("All self-tests passed (build, verify, and 7 guardrail checks).");
}

const [cmd, inputPath, outputPath] = process.argv.slice(2);
if (cmd === "test") {
  runSelfTest();
} else if (cmd === "build" && inputPath && outputPath) {
  const graph = buildFlow(readJson(inputPath));
  writeFileSync(outputPath, JSON.stringify(graph, null, 2) + "\n", { flag: "wx" });
  console.log(`Wrote local flow graph to ${outputPath}. No network calls, sends, or publishing performed.`);
} else if (cmd === "verify" && inputPath && outputPath) {
  const config = readJson(inputPath);
  const snapshot = readJson(outputPath);
  verifyReadback(config, snapshot);
  console.log(`Verified template, all buttons, 8 edges, triggers, and 1-hour delay for ${config.keyword} / ${config.media_id}.`);
} else {
  console.error("Usage:\n  node automation/automation.mjs test\n  node automation/automation.mjs build <campaign.json> <flow.json>\n  node automation/automation.mjs verify <campaign.json> <readback.json>");
  process.exit(1);
}
