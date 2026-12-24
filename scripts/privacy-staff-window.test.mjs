/** `privacy-staff-window.mjs`: only none_kept opens are kept, and only counts leave it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, parseAdminEmails, readConvex, readOpens, table, workspaceOf } from "./privacy-staff-window.mjs";

const line = (source) => ({ timestamp: 1, $metadata: { id: "e1" }, source });

test("only a none_kept control-plane open gives its workspace", () => {
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: "jd7abc123def456" })), "jd7abc123def456");
  assert.equal(workspaceOf(line(JSON.stringify({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: "jd7abc123def456" }))), "jd7abc123def456");
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "control_plane", reason: "object_unavailable", workspaceId: "jd7abc123def456" })), null);
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "object", reason: "none_kept", workspaceId: "jd7abc123def456" })), null);
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: "../x" })), null);
});

test("the table holds counts and words, never an id", () => {
  const opens = new Map([["jd7aaaaaaaaaaa1", 3], ["jd7aaaaaaaaaaa2", 1], ["jd7aaaaaaaaaaa3", 2]]);
  const out = table(opens, { flagRow: null, words: ["staff_judged", "not_all_staff", "not_all_staff"] });
  assert.ok(!out.includes("jd7"));
  assert.ok(out.includes("| staff_judged | 1 | 3 |"));
  assert.ok(out.includes("| not_all_staff | 2 | 3 |"));
  assert.ok(out.includes("| all | 3 | 6 |"));
  assert.ok(out.includes("Console row for the flag: none"));
  assert.ok(table(opens, { flagRow: "x<script>", words: ["unknown", "unknown", "unknown"] }).includes("Console row for the flag: other"));
  assert.throws(() => table(opens, { flagRow: null, words: ["unknown"] }));
});

test("pages are followed and only none_kept is asked for", async () => {
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const events = body.offset ? [] : Array.from({ length: 500 }, (_, i) => line({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: `jd7aaaaaaaaa${i % 2}` }));
    return { ok: true, json: async () => ({ success: true, result: { events: { events } } }) };
  };
  const { opens, whole } = await readOpens({ from: 1, to: 2, accountId: "a", token: "t", fetchImpl });
  assert.equal(whole, true);
  assert.deepEqual([...opens.values()], [250, 250]);
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].parameters.filters.map((f) => f.value), ["context-mcp", "workspace_binding_opened", "control_plane", "none_kept"]);
});

const FLAG = "files.privacy-from-object";
const base = () => ({
  homes: [
    { workspaceId: "ws_staff", home: "object" },
    { workspaceId: "ws_mixed", home: "object" },
    { workspaceId: "ws_bucket", home: "bucket" },
    { workspaceId: "ws_empty", home: "object" },
    { workspaceId: "ws_unverified", home: "object" },
  ],
  members: [
    { workspaceId: "ws_staff", userId: "u_staff1" },
    { workspaceId: "ws_staff", userId: "u_staff2" },
    { workspaceId: "ws_mixed", userId: "u_staff1" },
    { workspaceId: "ws_mixed", userId: "u_person" },
    { workspaceId: "ws_bucket", userId: "u_staff1" },
    { workspaceId: "ws_unverified", userId: "u_unverified" },
  ],
  users: [
    { _id: "u_staff1", email: "One@Example.test ", emailVerificationTime: 1 },
    { _id: "u_staff2", email: "two@example.test", emailVerificationTime: 1 },
    { _id: "u_person", email: "person@example.test", emailVerificationTime: 1 },
    { _id: "u_unverified", email: "two@example.test" },
  ],
  flagRows: [],
  flagPeople: [],
  flagGroups: [],
  adminEmails: parseAdminEmails("one@example.test,\n two@example.test"),
});
const IDS = ["ws_staff", "ws_mixed", "ws_bucket", "ws_empty", "ws_unverified", "ws_gone"];

test("judge follows flagOnForEveryMember with the staff default", () => {
  assert.deepEqual(judge(IDS, base()).words, ["staff_judged", "not_all_staff", "not_object", "members_out_of_range", "not_all_staff", "unknown"]);
});

test("too many members is out of range even when all are staff", () => {
  const tables = base();
  for (let i = 0; i < 25; i += 1) tables.members.push({ workspaceId: "ws_staff", userId: "u_staff1" });
  assert.equal(judge(["ws_staff"], tables).words[0], "members_out_of_range");
});

test("a console row of off turns it off for staff; a named person counts as on", () => {
  const off = base();
  off.flagRows = [{ flagId: FLAG, mode: "off" }, { flagId: "other.flag", mode: "everyone" }];
  assert.deepEqual(judge(["ws_staff"], off), { flagRow: "off", named: 0, groups: 0, words: ["not_all_staff"], namedShares: 0, shareOnly: null });
  const people = base();
  people.flagRows = [{ flagId: FLAG, mode: "people" }];
  people.flagPeople = [{ flagId: FLAG, userId: "u_person" }, { flagId: "other.flag", userId: "u_unverified" }];
  people.flagGroups = [{ flagId: FLAG, groupId: "g1" }];
  const answer = judge(["ws_mixed", "ws_unverified"], people);
  assert.deepEqual(answer.words, ["staff_judged", "not_all_staff"]);
  assert.equal(answer.named, 1);
  assert.equal(answer.groups, 1);
  assert.ok(table(new Map([["a", 1], ["b", 2]]), answer).includes("groups named on it: 1"));
});

test("readConvex reads existing tables only and refuses a table one read may have cut", () => {
  const asked = [];
  const run = (args) => {
    asked.push(args.slice(0, 3).join(" "));
    if (args[1] === "env") return "one@example.test\n";
    if (args[2] === "users") return '{"_id":"u1","email":"one@example.test","emailVerificationTime":1}\n';
    return "";
  };
  const tables = readConvex({}, run);
  assert.equal(tables.users.length, 1);
  assert.ok(tables.adminEmails.has("one@example.test"));
  assert.deepEqual(asked, [
    "convex env get",
    "convex data workspaceObjectHomes",
    "convex data workspaceMembers",
    "convex data users",
    "convex data featureFlags",
    "convex data featureFlagPeople",
    "convex data featureFlagGroups",
    "convex data noteShares",
    "convex data nodeAccess",
  ]);
  const full = (args) => (args[1] === "env" ? "" : '{"a":1}\n'.repeat(31999));
  assert.throws(() => readConvex({}, full), /too many rows for one read/);
  assert.throws(() => readConvex({}, () => { throw new Error("secret one@example.test"); }), (error) => !error.message.includes("example"));
});

test("only staff_judged workspaces with a named reader's link live in the window are counted", () => {
  const tables = { ...base(), from: 1000 };
  tables.members.push({ workspaceId: "ws_staff_b", userId: "u_staff2" }, { workspaceId: "ws_staff_c", userId: "u_staff1" });
  tables.homes.push({ workspaceId: "ws_staff_b", home: "object" }, { workspaceId: "ws_staff_c", home: "object" });
  tables.shares = [
    { workspaceId: "ws_staff", recipientKind: "email", status: "active" },
    { workspaceId: "ws_staff_b", recipientKind: "anyone", status: "active" },
    { workspaceId: "ws_staff_b", recipientKind: "name", status: "revoked", revokedAt: 999 },
    { workspaceId: "ws_staff_c", recipientKind: "name", status: "revoked", revokedAt: 1000 },
    { workspaceId: "ws_mixed", recipientKind: "name", status: "active" },
  ];
  const answer = judge(["ws_staff", "ws_staff_b", "ws_staff_c", "ws_mixed"], tables);
  assert.deepEqual(answer.words, ["staff_judged", "staff_judged", "staff_judged", "not_all_staff"]);
  assert.equal(answer.namedShares, 2);
  assert.ok(table(new Map([["a", 1], ["b", 1], ["c", 1], ["d", 1]]), answer).includes("live in the window: 2"));
});

test("share-only notes are counted in the at-risk workspaces only", () => {
  const tables = { ...base(), from: 1000 };
  tables.shares = [{ workspaceId: "ws_staff", recipientKind: "name", status: "active" }, { workspaceId: "ws_mixed", recipientKind: "name", status: "active" }];
  tables.grants = [
    { workspaceId: "ws_staff", nodeId: "n1", source: "share" },
    { workspaceId: "ws_staff", nodeId: "n1", source: "share" },
    { workspaceId: "ws_staff", nodeId: "n2", source: "share" },
    { workspaceId: "ws_staff", nodeId: "n2", source: "privacy.md" },
    { workspaceId: "ws_staff", nodeId: "n3", source: "owner" },
    { workspaceId: "ws_mixed", nodeId: "n4", source: "share" },
  ];
  const answer = judge(["ws_staff", "ws_mixed"], tables);
  assert.equal(answer.shareOnly, 1);
  assert.ok(table(new Map([["a", 1], ["b", 1]]), answer).includes("could read wider): 1"));
  assert.equal(judge(["ws_staff"], { ...tables, grants: [] }).shareOnly, 0);
});
