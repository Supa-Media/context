/**
 * The pure half of the SUPA-235 staging run (`scripts/staging-position-memory.mjs`): the positions it lays out are read by
 * the chart as person-held seats, the typed update carries only the typing, and a signature is matched exactly.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { positionOfNote } from "../src/organization/positionsFromNotes.js";
import { signRecord } from "../src/organization/positionMemory.js";
import { LESSON_LINE, lessonNote, positionNote, runLayout, signedBy, stagingGateway, typedUpdate, userIdOfJwt } from "../../../scripts/staging-position-memory.mjs";

const Y = createRequire(new URL("../../../packages/collaboration/package.json", import.meta.url))("yjs");

test("a run lays out two positions under organization/positions, with records the gateway treats as memory", () => {
  const { held, other, marker } = runLayout("ab12cd34");
  assert.equal(held.folder, "organization/positions/qa235-ab12cd34-held");
  assert.equal(other.lesson, "organization/positions/qa235-ab12cd34-other/lessons/probe.md");
  assert.equal(held.sheet, "organization/positions/qa235-ab12cd34-held/handovers/log.csv");
  assert.equal(marker, "typed-ab12cd34");
  assert.throws(() => runLayout("../x"));
});

test("a laid-out position note is a person-held seat for the chart", () => {
  const text = positionNote({ title: "QA held", actor: "user123" });
  const head = /^---\n([\s\S]*?)\n---/.exec(text)[1];
  const properties = Object.fromEntries(head.split("\n").map((line) => line.split(/:\s*/, 2)).map(([key, value]) => [key, value.replace(/^"|"$/g, "")]));
  const seat = positionOfNote({ path: "organization/positions/qa235-ab12cd34-held/about.md", properties }, false);
  assert.equal(seat.kind, "human");
  assert.equal(seat.actor, "user123");
  assert.equal(seat.id, "qa235-ab12cd34-held");
  assert.throws(() => positionNote({ title: "x", actor: "" }));
});

test("the typed update adds only the typing, after the named line", () => {
  const doc = new Y.Doc({ gc: false });
  doc.getText("note").insert(0, lessonNote());
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
  const update = typedUpdate(Y, snapshot, LESSON_LINE, " typed");
  Y.applyUpdate(doc, Buffer.from(update, "base64"));
  assert.match(doc.getText("note").toString(), new RegExp(`${LESSON_LINE} typed\\n`));
  assert.ok(Buffer.from(update, "base64").length < Buffer.from(snapshot, "base64").length);
  assert.throws(() => typedUpdate(Y, snapshot, "not in the note", "x"));
});

test("signedBy matches the gateway's own signature for that holder only", () => {
  const signed = signRecord(lessonNote(), { position: "pos-9", author: "user123 for pos-9" });
  assert.equal(signedBy(signed, "user123"), true);
  assert.equal(signedBy(signed, "user999"), false);
  assert.equal(signedBy(lessonNote(), "user123"), false);
  assert.equal(signedBy(signRecord(lessonNote(), { position: "pos-9", author: "user123 as owner" }), "user123"), false);
});

test("the account id comes from the token's subject, and only staging's gateway is used", () => {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  assert.equal(userIdOfJwt(`${part({ alg: "none" })}.${part({ sub: "user123|session9" })}.sig`), "user123");
  assert.throws(() => userIdOfJwt("nope"));
  assert.equal(stagingGateway("https://mcp-staging.context.lc/mcp"), "https://mcp-staging.context.lc");
  assert.throws(() => stagingGateway("https://mcp.context.lc/mcp"));
});
