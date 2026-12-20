/**
 * Seat onboarding & position memory upgrades:
 * (A) Auto-syncing the published org chart when an owner saves a position note (positionNoteSync.js)
 * (B) Turn-1 seat bootstrap in orient (orgGuide.js: direct report mail, MEMORY.md, about.md mandate, remember hint)
 * (C) One-call position memory in write { action: "remember", args: { scope: "position" } } (remember.js)
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { syncPublishedChartOnPositionSave } from "../src/projects/positionNoteSync.js";
import { positionMemorySave } from "../src/tools/notes/positionMemorySave.js";
import { orgGuideSection } from "../src/orient/orgGuide.js";
import { toolRemember } from "../src/tools/notes/remember.js";
import { loadPrivacyState } from "../src/privacy/state.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const NOW = Date.parse("2026-12-17T23:00:00Z");

const FOLDERS = [{ prefix: "organization", visibility: "team" }];

function positionAboutMd({ id, pos, title, kind, actor, reportsTo = null, body = "" }) {
  return [
    "---",
    `id: ${id}`,
    `pos: ${pos}`,
    `title: ${title}`,
    `kind: ${kind}`,
    ...(actor ? [`actor: ${actor}`] : []),
    ...(reportsTo ? [`reports_to: ${reportsTo}`] : []),
    "---",
    `# ${title}`,
    "",
    body || `${title} mandate.`,
    "",
  ].join("\n");
}

function makeOrgStore({ notes = {}, bots = [], userId = "user-owner", role = "owner", chartVersion = 11, mailSeats, links = [] }) {
  const base = withPrivacyAuthority(withServedTree(createMemoryStore()), { rules: { etag: "rows-v1", accessVersion: 1, folders: FOLDERS, notes: [] } });
  const files = new Map(Object.entries(notes));
  for (const [k, v] of files) base.put(k, v);

  let decision = {
    version: chartVersion,
    record: {
      binding: "b0",
      ids: mailSeats.map((s) => s.id),
      links,
      authorizedHumans: {},
      rules: [],
      mailSeats,
      publishedBy: { at: NOW - 10000, by: userId },
    },
  };

  const client = {
    readDecision: async ({ decisionId }) =>
      decisionId === "chart" ? { ok: true, decision } : { ok: false, reason: "missing" },
    replaceDecision: async ({ decisionId, expectedVersion, record }) => {
      if (decisionId !== "chart" || expectedVersion !== decision.version) {
        return { ok: false, reason: "conflict" };
      }
      decision = { version: decision.version + 1, record };
      return { ok: true, decision };
    },
    listTree: async ({ prefix = "" }) => {
      const entries = [];
      for (const key of files.keys()) {
        if (!prefix || key.startsWith(prefix)) entries.push({ path: key, etag: `e-${key}`, visibility: "team" });
      }
      return { ok: true, entries };
    },
    readNote: async ({ path }) => {
      if (!files.has(path)) return { ok: false, reason: "missing" };
      return { ok: true, content: files.get(path), etag: `e-${path}`, visibility: "team" };
    },
    mail: {
      bound: async () => ({ served: true, bots: bots.map((bot) => ({ bot })) }),
    },
  };

  const store = Object.assign(base, {
    env: { CONTEXT_ORG_CORE: "on" },
    actor: {
      workspaceId: "ws-supa",
      workspaceSlug: "supa",
      userId,
      clientId: "connector",
      grantId: "grant-test",
      role,
    },
    objectReading: { home: "object", workspaceId: "ws-supa", scope: "team", userId, client },
    setNote(path, content) {
      files.set(path, content);
      base.put(path, content);
    },
    getDecision() {
      return decision;
    },
  });
  return store;
}

test("(A) owner saving position about.md auto-syncs the published org chart and unblocks the new holder", async () => {
  const initialSeats = [
    { id: "pos-1", kind: "human", actor: "user-owner", parent: null, areas: [], path: "organization/positions/company-lead/about.md", aliases: ["company-lead"], title: "Company lead" },
    { id: "pos-3", kind: "bot", actor: "antigravity", parent: "pos-1", areas: [], path: "organization/positions/cto/about.md", aliases: ["cto"], title: "CTO" },
  ];
  const notes = {
    "organization/positions/company-lead/about.md": positionAboutMd({ id: "company-lead", pos: "pos-1", title: "Company lead", kind: "human", actor: "user-owner" }),
    "organization/positions/cto/about.md": positionAboutMd({ id: "cto", pos: "pos-3", title: "CTO", kind: "bot", actor: "linus", reportsTo: "company-lead" }),
  };

  // Non-owner editor cannot trigger auto-sync.
  const editorStore = makeOrgStore({ notes, role: "editor", mailSeats: initialSeats });
  const editorRes = await syncPublishedChartOnPositionSave(editorStore, "organization/positions/cto/about.md");
  assert.equal(editorRes.synced, false);
  assert.equal(editorStore.getDecision().version, 11);

  // Human owner save syncs v11 -> v12 immediately.
  const ownerStore = makeOrgStore({ notes, role: "owner", bots: [], mailSeats: initialSeats });
  const syncRes = await syncPublishedChartOnPositionSave(ownerStore, "organization/positions/cto/about.md");
  assert.equal(syncRes.synced, true);
  assert.equal(syncRes.version, 12);
  const updatedPos3 = ownerStore.getDecision().record.mailSeats.find((s) => s.id === "pos-3");
  assert.equal(updatedPos3.actor, "linus");

  // Re-running with no binding change (pure prose edit) does not bump version again.
  const noopRes = await syncPublishedChartOnPositionSave(ownerStore, "organization/positions/cto/about.md");
  assert.equal(noopRes.synced, false);
  assert.equal(ownerStore.getDecision().version, 12);

  // Newly seated bot immediately passes positionMemorySave against the updated chart.
  const linusStore = {
    ...ownerStore,
    actor: { ...ownerStore.actor, role: "editor" },
    objectReading: {
      ...ownerStore.objectReading,
      client: {
        ...ownerStore.objectReading.client,
        mail: { bound: async () => ({ served: true, bots: [{ bot: "linus" }] }) },
      },
    },
  };
  const saved = await positionMemorySave(linusStore, "organization/positions/cto/lessons/ci.md", "# CI\nUnder $50/mo\n", { now: NOW });
  assert.ok(!saved.refusal);
  assert.match(saved.content, /^position: "pos-3"$/m);
  assert.match(saved.content, /^written_by: "linus for pos-3"$/m);
});

test("(B) orient orgGuideSection bootstraps Turn-1 seat onboarding: MEMORY.md, about.md mandate, direct report mail, remember hint", async () => {
  const seats = [
    { id: "pos-1", kind: "human", actor: "user-owner", parent: null, areas: [], path: "organization/positions/company-lead/about.md", aliases: ["company-lead"], title: "Company lead" },
    { id: "pos-3", kind: "bot", actor: "linus", parent: "pos-1", areas: ["devops/Architecture"], path: "organization/positions/cto/about.md", aliases: ["cto"], title: "CTO" },
    { id: "pos-4", kind: "bot", actor: "bug-basher", parent: "pos-3", areas: [], path: "organization/positions/devops-lead/about.md", aliases: ["devops-lead"], title: "DevOps lead" },
  ];
  const store = makeOrgStore({
    bots: ["linus"],
    mailSeats: seats,
    notes: {
      "organization/positions/cto/about.md": positionAboutMd({
        id: "cto",
        pos: "pos-3",
        title: "CTO",
        kind: "bot",
        actor: "linus",
        reportsTo: "company-lead",
        body: "Done means live in prod. Own engineering, DevOps, and Tex quality.",
      }),
      "organization/positions/cto/MEMORY.md": "---\ndescription: CTO index\n---\n# cto memory\n\n## Notes\n\n- [lessons/cto-scope.md](lessons/cto-scope.md)\n",
    },
  });

  const out = await orgGuideSection(store, { bots: ["linus"], who: "Linus", now: NOW });
  assert.match(out, /direct report mail \(`inbox\/mail\/direct`\): `to: "role:devops-lead"` \(pos-4 DevOps lead\)/);
  assert.match(out, /### Seat onboarding/);
  assert.match(out, /Mandate \(`organization\/positions\/cto\/about\.md`\): Done means live in prod\./);
  assert.match(out, /Memory \(`organization\/positions\/cto\/MEMORY\.md`\):/);
  assert.match(out, /lessons\/cto-scope\.md/);
  assert.match(out, /write \{ action: "remember", args: \{ fact, kind, scope: "position", title \} \}/);

  // Respects sees(): hidden MEMORY.md is not leaked into orient.
  const hiddenOut = await orgGuideSection(store, {
    bots: ["linus"],
    who: "Linus",
    now: NOW,
    sees: (p) => !p.endsWith("MEMORY.md"),
  });
  assert.doesNotMatch(hiddenOut, /lessons\/cto-scope\.md/);
});

test("(C) write remember with scope: position creates signed lesson and auto-indexes MEMORY.md in one call", async () => {
  const seats = [
    { id: "pos-1", kind: "human", actor: "user-owner", parent: null, areas: [], path: "organization/positions/company-lead/about.md", aliases: ["company-lead"], title: "Company lead" },
    { id: "pos-3", kind: "bot", actor: "linus", parent: "pos-1", areas: [], path: "organization/positions/cto/about.md", aliases: ["cto"], title: "CTO" },
  ];
  const store = makeOrgStore({
    bots: ["linus"],
    role: "editor",
    mailSeats: seats,
    notes: {
      "organization/positions/cto/MEMORY.md": "---\ndescription: CTO index\n---\n\n# cto memory\n\n## Notes\n\n- [lessons/cto-scope.md](lessons/cto-scope.md)\n",
    },
  });

  const { rules: RULES, overrides: OVERRIDES } = await loadPrivacyState(store);

  // First call: creates lesson note (signed) + appends link to MEMORY.md under ## Notes.
  const r1 = await toolRemember(store, "team", RULES, OVERRIDES, {
    fact: "Keep Tex CI spend under $50/month and deploys under 15 minutes.",
    kind: "stated",
    scope: "position",
    title: "Tex CI Budget",
  });
  assert.equal(r1.isError, undefined, r1.content?.[0]?.text);
  assert.match(r1.content[0].text, /organization\/positions\/cto\/lessons\/tex-ci-budget\.md/);
  assert.match(r1.content[0].text, /indexed in organization\/positions\/cto\/MEMORY\.md/);

  const lessonText = await (await store.get("organization/positions/cto/lessons/tex-ci-budget.md")).text();
  assert.match(lessonText, /^position: "pos-3"$/m);
  assert.match(lessonText, /^written_by: "linus for pos-3"$/m);
  assert.match(lessonText, /Keep Tex CI spend under \$50\/month/);

  const memText = await (await store.get("organization/positions/cto/MEMORY.md")).text();
  assert.match(memText, /- \[lessons\/tex-ci-budget\.md\]\(lessons\/tex-ci-budget\.md\) — Tex CI Budget/);

  // Second call with same title appends to the existing lesson and does NOT duplicate MEMORY.md link.
  const r2 = await toolRemember(store, "team", RULES, OVERRIDES, {
    fact: "Run pnpm check locally before pushing to avoid paid CI minutes.",
    kind: "inferred",
    scope: "position",
    title: "Tex CI Budget",
  });
  assert.equal(r2.isError, undefined, r2.content?.[0]?.text);
  const lessonText2 = await (await store.get("organization/positions/cto/lessons/tex-ci-budget.md")).text();
  assert.match(lessonText2, /Run pnpm check locally/);
  const memText2 = await (await store.get("organization/positions/cto/MEMORY.md")).text();
  assert.equal(memText2.split("lessons/tex-ci-budget.md").length - 1, 2); // once in link text, once in URL

  // Unseated bot is refused cleanly.
  const unseated = makeOrgStore({ bots: ["stranger"], role: "editor", mailSeats: seats });
  const r3 = await toolRemember(unseated, "team", RULES, OVERRIDES, {
    fact: "Unauthorized lesson.",
    kind: "inferred",
    scope: "position",
  });
  assert.equal(r3.isError, true);
  assert.match(r3.content[0].text, /permission denied/);

  // Multi-seat bot without position: gets ambiguous error; with position: succeeds.
  const multiSeats = [
    ...seats,
    { id: "pos-9", kind: "bot", actor: "linus", parent: "pos-1", areas: [], path: "organization/positions/security-lead/about.md", aliases: ["security-lead"], title: "Security lead" },
  ];
  const multiStore = makeOrgStore({ bots: ["linus"], role: "editor", mailSeats: multiSeats });
  const rAmbig = await toolRemember(multiStore, "team", RULES, OVERRIDES, {
    fact: "Rotate keys quarterly.",
    kind: "stated",
    scope: "position",
  });
  assert.equal(rAmbig.isError, true);
  assert.match(rAmbig.content[0].text, /ambiguous/);

  const rNamed = await toolRemember(multiStore, "team", RULES, OVERRIDES, {
    fact: "Rotate keys quarterly.",
    kind: "stated",
    scope: "position",
    position: "security-lead",
    title: "Key Rotation",
  });
  assert.equal(rNamed.isError, undefined, rNamed.content?.[0]?.text);
  assert.match(rNamed.content[0].text, /organization\/positions\/security-lead\/lessons\/key-rotation\.md/);
  const createdMem = await (await multiStore.get("organization/positions/security-lead/MEMORY.md")).text();
  assert.match(createdMem, /lessons\/key-rotation\.md/);
});

test("(SUPA-268) a save under organization/ outside positions republishes on a seat change; off restores the old trigger", async () => {
  const initialSeats = [
    { id: "pos-1", kind: "human", actor: "user-owner", parent: null, areas: [], path: "organization/positions/company-lead/about.md", aliases: ["company-lead"], title: "Company lead" },
    { id: "pos-3", kind: "bot", actor: "antigravity", parent: "pos-1", areas: [], path: "organization/positions/cto/about.md", aliases: ["cto"], title: "CTO" },
  ];
  const notes = {
    "organization/positions/company-lead/about.md": positionAboutMd({ id: "company-lead", pos: "pos-1", title: "Company lead", kind: "human", actor: "user-owner" }),
    "organization/positions/cto/about.md": positionAboutMd({ id: "cto", pos: "pos-3", title: "CTO", kind: "bot", actor: "linus", reportsTo: "company-lead" }),
  };
  const off = makeOrgStore({ notes, role: "owner", bots: [], mailSeats: initialSeats });
  off.env = { ...off.env, CONTEXT_ORG_AUTOPUBLISH: "off" };
  assert.equal((await syncPublishedChartOnPositionSave(off, "organization/areas/devops/about.md")).synced, false);
  const on = makeOrgStore({ notes, role: "owner", bots: [], mailSeats: initialSeats });
  assert.equal((await syncPublishedChartOnPositionSave(on, "organization/areas/devops/about.md")).synced, true);
  assert.equal((await syncPublishedChartOnPositionSave(on, "organization/areas/devops/about.md")).synced, false);
  assert.equal((await syncPublishedChartOnPositionSave(on, "projects/x/about.md")).synced, false);
  assert.equal(on.getDecision().version, 12);
});

test("(SUPA-268) a save under organization/ outside positions republishes on a seat change; off restores the old trigger", async () => {
  const initialSeats = [
    { id: "pos-1", kind: "human", actor: "user-owner", parent: null, areas: [], path: "organization/positions/company-lead/about.md", aliases: ["company-lead"], title: "Company lead" },
    { id: "pos-3", kind: "bot", actor: "antigravity", parent: "pos-1", areas: [], path: "organization/positions/cto/about.md", aliases: ["cto"], title: "CTO" },
  ];
  const notes = {
    "organization/positions/company-lead/about.md": positionAboutMd({ id: "company-lead", pos: "pos-1", title: "Company lead", kind: "human", actor: "user-owner" }),
    "organization/positions/cto/about.md": positionAboutMd({ id: "cto", pos: "pos-3", title: "CTO", kind: "bot", actor: "linus", reportsTo: "company-lead" }),
  };
  const off = makeOrgStore({ notes, role: "owner", bots: [], mailSeats: initialSeats });
  off.env = { ...off.env, CONTEXT_ORG_AUTOPUBLISH: "off" };
  assert.equal((await syncPublishedChartOnPositionSave(off, "organization/areas/devops/about.md")).synced, false);
  const on = makeOrgStore({ notes, role: "owner", bots: [], mailSeats: initialSeats });
  assert.equal((await syncPublishedChartOnPositionSave(on, "organization/areas/devops/about.md")).synced, true);
  assert.equal((await syncPublishedChartOnPositionSave(on, "organization/areas/devops/about.md")).synced, false);
  assert.equal((await syncPublishedChartOnPositionSave(on, "projects/x/about.md")).synced, false);
  assert.equal(on.getDecision().version, 12);
});
