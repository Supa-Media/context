/**
 * NO PATH FROM A GROUP TURN TO ITS ASKER'S OWN NOTES (P-8; Patrick, 2026-11-30, the gap list for context#4894).
 *
 * A group chat's grant reaches its asker's own personal workspace as `askerOwn`, reading as a guest
 * (`session.js` `askerOwnNames`), so it opens none of the notes there to the chat. This calls every tool that reads,
 * lists, searches, relates, links or renders notes, their attachments, pictures, meetings, contacts and change feed,
 * as that session against a workspace holding a note of every kind (private, team, a group's, one shared by name with
 * the chat's people, a picture, a sheet, a meeting with its transcript, a contact), and checks that no answer carries a
 * word of any of them or names one of their paths.
 *
 * With member names in place of the guest's (sabotage below), 20 of these calls carry the notes. Five answer the same
 * either way on this fixture, so they are held by their own code, not by this test: `related_notes` and `related`
 * (no meaning index here; every match passes `isVisible`, `search/meaning/serve.js`), `links:` and `render_page`
 * (not set up on this deployment), and `read_image` (no files bucket; it judges the note with the reader's names,
 * `tools/readImage.js`).
 *
 * Sabotage (2026-11-30): `askerOwnNames()` returning `new Set(["@family"])` -> the first test fails (orient, list,
 * search, read, fetch, files, sheets, meetings, contacts and changes all carried notes).
 */
import "./gatewayConnected.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { callToolForSession } from "../src/tools/session.js";
import { TEXTS_GROUP_CLIENT_ID } from "../src/machines/reach.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { askerOwnNames } from "../src/session.js";
import { AUDIT_PREFIX } from "../../../packages/shared/src/storageLayout.cjs";
import { withServedTree } from "./servedTree.mjs";

const ROW = "#00000000-0000-7000-8000-0000000000d4";
const MARK = "zq-marker";

// Fake notes only, every one carrying the marker in its name and body.
const NOTES = {
  "diary/zq-marker-private.md": `# Private ${MARK}\n\nSee [[shared/zq-marker-team]].\n`,
  "shared/zq-marker-team.md": `# Team ${MARK}\n\n![pic](zq-marker-pic.png)\n`,
  "family/zq-marker-group.md": `# Family ${MARK}\n`,
  "named/zq-marker-named.md": `# Named ${MARK}\n`,
  "shared/zq-marker-sheet.csv": `name,${MARK}\nx,1\n`,
  "0-inbox/meetings/2026-11-30-zq-marker-sync.md": `---\ntype: meeting\n---\n# Sync ${MARK}\n\n## Transcript\n\nAda: ${MARK} words\n`,
  "0-inbox/contacts/zq-marker-bo.md": `---\ntype: contact\n---\n# Bo ${MARK}\n`,
  "index.md": `# Front ${MARK}\n`,
  "shared/zq-marker-pic.png": "\x89PNG\r\n\x1a\n zq-marker-pixels",
};
const RULES = {
  etag: "rows-v1",
  accessVersion: 1,
  folders: [
    { prefix: "diary", visibility: "private" },
    { prefix: "shared", visibility: "team" },
    { prefix: "family", visibility: "@family" },
    { prefix: "0-inbox", visibility: "team" },
  ],
  notes: [
    { path: "named/zq-marker-named.md", visibility: `@${ROW}` },
    { path: "index.md", visibility: "team" },
  ],
};

function workspaceStore() {
  const files = new Map(Object.entries(NOTES));
  files.set(`${AUDIT_PREFIX}2026-11-30T06-00-00Z-a.json`, JSON.stringify({ at: "2026-11-30T06:00:00Z", action: "update_note", paths: ["shared/zq-marker-team.md"], details: { team_visible: true } }));
  const store = {
    async list({ prefix } = {}) {
      const objects = [...files.keys()].filter((key) => !prefix || key.startsWith(prefix)).sort().map((key) => ({ key, size: files.get(key).length, uploaded: new Date(0), etag: `e-${key}` }));
      return { objects, truncated: false };
    },
    async get(key) {
      if (!files.has(key)) return null;
      const body = files.get(key);
      return { etag: `e-${key}`, text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer, size: body.length };
    },
    async head(key) {
      return files.has(key) ? { etag: `e-${key}`, size: files.get(key).length } : null;
    },
  };
  return withPrivacyAuthority(withServedTree(store), { rules: RULES }, { names: askerOwnNames() });
}

function session() {
  return { scope: "team", workspaceId: "ws_ada", workspaceSlug: "ada", workspaceKind: "personal", role: "member", askerOwn: true, grantedGroups: askerOwnNames(), chatNames: null, actorClientId: TEXTS_GROUP_CLIENT_ID, scopes: ["context:read"] };
}

const CALLS = [
  ["orient", {}],
  ["orient", { about: "access" }],
  ["scope_info", {}],
  ["list_notes", {}],
  ["list_notes", { prefix: "shared" }],
  ["search_notes", { query: MARK }],
  ["search", { query: MARK }],
  ["related_notes", { path: "shared/zq-marker-team.md" }],
  ["read_note", { path: "shared/zq-marker-team.md" }],
  ["read_note", { path: "diary/zq-marker-private.md" }],
  ["read_note", { path: "named/zq-marker-named.md" }],
  ["read_note", { path: "family/zq-marker-group.md" }],
  ["read_note", { path: "index.md" }],
  ["read_notes", { paths: ["shared/zq-marker-team.md", "named/zq-marker-named.md"] }],
  ["fetch", { id: "shared/zq-marker-team.md" }],
  ["fetch", { id: "shared/zq-marker-team.md", args: { related: true } }],
  ["fetch", { id: "shared/" }],
  ["fetch", { id: "links:shared/zq-marker-team.md" }],
  ["fetch", { id: "changes:" }],
  ["read_file", { path: "shared/zq-marker-sheet.csv" }],
  ["read_sheet", { path: "shared/zq-marker-sheet.csv" }],
  ["read_image", { note: "shared/zq-marker-team.md", image: "zq-marker-pic.png" }],
  ["render_page", { page: "shared/zq-marker-team.md" }],
  ["list_meetings", {}],
  ["read_meeting", { path: "0-inbox/meetings/2026-11-30-zq-marker-sync.md" }],
  ["list_contacts", {}],
  ["read_contact", { path: "0-inbox/contacts/zq-marker-bo.md" }],
  ["list_changes", {}],
  ["list_changes", { reads: true }],
  ["read_activity", {}],
  ["list_links", {}],
  ["suggest_destination", { title: MARK }],
];

test("a group turn's every read of its asker's own workspace carries none of its notes", async () => {
  for (const [name, args] of CALLS) {
    let text;
    try {
      text = JSON.stringify(await callToolForSession({ name, arguments: args }, workspaceStore(), session()));
    } catch (error) {
      text = String(error?.message ?? error);
    }
    // The marker may come back only as the caller's own words, echoed in a refusal ("no note named ..."), never as a
    // note's: so no answer may carry a title or body line, and none may list one of the paths.
    assert.doesNotMatch(text, /(Private|Team|Family|Named|Sync|Bo|Front) zq-marker|zq-marker words|name,zq-marker/, `${name} ${JSON.stringify(args)}: ${text.slice(0, 300)}`);
    for (const path of Object.keys(NOTES)) {
      if (JSON.stringify(args).includes(path) || path === "index.md") continue; // its own argument echoed, or the front page named in general
      assert.ok(!text.includes(path), `${name} ${JSON.stringify(args)} names ${path}: ${text.slice(0, 300)}`);
    }
  }
});

test("the same reads as the workspace's owner do carry them, so the check above can fail", async () => {
  const owner = { scope: "private", workspaceId: "ws_ada", workspaceSlug: "ada", workspaceKind: "personal", role: "owner", grantedGroups: new Set(), actorClientId: "some-client", scopes: ["context:read", "context:private"] };
  const ownerStore = () => withPrivacyAuthority(withServedTree(workspaceStore()), { rules: RULES });
  const read = JSON.stringify(await callToolForSession({ name: "read_note", arguments: { path: "diary/zq-marker-private.md" } }, ownerStore(), owner));
  assert.match(read, /Private zq-marker/);
  const listed = JSON.stringify(await callToolForSession({ name: "list_notes", arguments: {} }, ownerStore(), owner));
  assert.match(listed, /zq-marker-team/);
});
