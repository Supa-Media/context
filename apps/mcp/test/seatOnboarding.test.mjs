/**
 * Seat onboarding & position memory upgrades:
 * (A) The org chart is the position notes: a holder change in a note holds on the next call, with no publish step
 * (B) Turn-1 seat bootstrap in orient (orgGuide.js: direct report mail, MEMORY.md, about.md mandate, remember hint)
 * (C) One-call position memory in write { action: "remember", args: { scope: "position" } } (remember.js)
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { noteProperties } from "../src/lists/properties.js";
import { positionsFromNotes } from "../src/organization/positionsFromNotes.js";
import { positionMemorySave } from "../src/tools/notes/positionMemorySave.js";
import { orgGuideSection } from "../src/orient/orgGuide.js";
import { toolRemember } from "../src/tools/notes/remember.js";
import { loadPrivacyState } from "../src/privacy/state.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const NOW = Date.parse("2026-12-17T23:00:00Z");

const FOLDERS = [{ prefix: "organization", visibility: "team" }, { prefix: "areas", visibility: "team" }];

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

function makeOrgStore({ notes = {}, bots = [], userId = "user-owner", role = "owner", chartVersion = 11, mailSeats = null, links = [] }) {
  const base = withPrivacyAuthority(withServedTree(createMemoryStore()), { rules: { etag: "rows-v1", accessVersion: 1, folders: FOLDERS, notes: [] } });
  const files = new Map(Object.entries(notes));
  for (const [k, v] of files) base.put(k, v);

  // The workspace object answers a chart read with the owner's grants and the seats the position notes give now
  // (`workspaceStore/orgChart.js`), so this stub reads them from the same files on every call.
  const grants = chartVersion === 0 ? null : { links, authorizedHumans: {}, rules: [], publishedBy: { at: NOW - 10000, by: userId } };
  // A test with no position notes passes `mailSeats`: the seats such notes would give.
  const liveSeats = () => {
    if (mailSeats) return mailSeats;
    const at = (path) => noteProperties(files.get(path));
    const positionPaths = [...files.keys()].filter((path) => path.startsWith("organization/positions/") && path.endsWith("/about.md"));
    const areaPaths = [...files.keys()].filter((path) => path.startsWith("areas/") && path.endsWith("/about.md"));
    const areas = areaPaths.map((path) => ({ position: at(path).position, area: path.slice("areas/".length, -"/about.md".length), metrics: at(path).metrics }));
    return positionsFromNotes(positionPaths.map((path) => ({ path, properties: at(path) })), areas, true).positions;
  };

  const client = {
    readDecision: async ({ decisionId }) => {
      if (decisionId !== "chart") return { ok: false, reason: "missing" };
      const mailSeats = liveSeats();
      if (!grants && !mailSeats.length) return { ok: false, reason: "missing" };
      return { ok: true, decision: { version: grants ? chartVersion : 0, record: { ...(grants ?? { links: [], authorizedHumans: {}, rules: [] }), mailSeats } } };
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
  });
  return store;
}

test("(A) a holder change in a position note holds on the next call, saved by anyone, with nothing to publish", async () => {
  // Dev, 2026-12-20: "keep the notes as the source of truth for the org chart structure, we should not be duplicating
  // state". The Dec 20 CTO swap was saved by a bot; under the stored chart the new holder was refused until an owner
  // republished. Now the note is the chart.
  const cto = (actor) => positionAboutMd({ id: "cto", pos: "pos-3", title: "CTO", kind: "bot", actor, reportsTo: "company-lead" });
  const store = makeOrgStore({ notes: { ...NOTES_268, "organization/positions/cto/about.md": cto("antigravity") }, role: "editor", bots: [] });
  const before = await positionMemorySave(linusView(store), "organization/positions/cto/lessons/ci.md", "# CI\n", { now: NOW });
  assert.ok(before.refusal, "antigravity still holds pos-3");
  store.setNote("organization/positions/cto/about.md", cto("linus"));
  const saved = await positionMemorySave(linusView(store), "organization/positions/cto/lessons/ci.md", "# CI\nUnder $50/mo\n", { now: NOW });
  assert.ok(!saved.refusal, saved.refusal);
  assert.match(saved.content, /^position: "pos-3"$/m);
  assert.match(saved.content, /^written_by: "linus for pos-3"$/m);
  // The former holder is refused on the same call that seats the new one.
  const former = { ...linusView(store), objectReading: { ...store.objectReading, client: { ...store.objectReading.client, mail: { bound: async () => ({ served: true, bots: [{ bot: "antigravity" }] }) } } } };
  assert.ok((await positionMemorySave(former, "organization/positions/cto/lessons/old.md", "# Old\n", { now: NOW })).refusal);
});

test("(A) an area note naming a position gives it the area on the next read, wherever the areas folder is", async () => {
  const store = makeOrgStore({ notes: { ...NOTES_268, "areas/support/about.md": "---\nposition: cto\n---\n# Support\n" }, role: "owner", bots: [] });
  const chart = await store.objectReading.client.readDecision({ decisionId: "chart" });
  assert.deepEqual(chart.decision.record.mailSeats.find((s) => s.id === "pos-3").areas, ["support"]);
  store.setNote("areas/help/about.md", "---\nposition: cto\n---\n# Help\n");
  const again = await store.objectReading.client.readDecision({ decisionId: "chart" });
  assert.deepEqual(again.decision.record.mailSeats.find((s) => s.id === "pos-3").areas.sort(), ["help", "support"]);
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

const NOTES_268 = {
  "organization/positions/company-lead/about.md": positionAboutMd({ id: "company-lead", pos: "pos-1", title: "Company lead", kind: "human", actor: "user-owner" }),
  "organization/positions/cto/about.md": positionAboutMd({ id: "cto", pos: "pos-3", title: "CTO", kind: "bot", actor: "linus", reportsTo: "company-lead" }),
};

/** The newly seated bot's own connection, for positionMemorySave. */
function linusView(ownerStore) {
  return {
    ...ownerStore,
    actor: { ...ownerStore.actor, role: "editor" },
    objectReading: {
      ...ownerStore.objectReading,
      client: { ...ownerStore.objectReading.client, mail: { bound: async () => ({ served: true, bots: [{ bot: "linus" }] }) } },
    },
  };
}
