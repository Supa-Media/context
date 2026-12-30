import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteRunAccounts, namedAccounts, reasonOf, runAccountName, runAccountsLeft } from "./staging-run-accounts.mjs";

const RUN = "1a2b3c4d";
const address = (role, run = RUN) => `inbox+ctx-e2e-${run}-${role}@example.com`;
const ref = (name) => name;
const pause = async () => {};

/** Staging as the scripts meet it: a deletion without a mailed code is refused the way Convex refuses it. */
function world({ deletesAfter = 0, older = [], mailArrives = true, silentFor = [], listFails = 0 } = {}) {
  const mail = [];
  const deleted = [];
  let reads = 0;
  const people = new Map(older.map((email) => [email, { emails: [email], joinedAt: 0 }]));
  let looks = 0;
  const gone = new Set();
  const account = (role) => {
    const email = address(role);
    people.set(email, { emails: [email], joinedAt: 1000 });
    mail.unshift({ message_id: `signin-${role}`, to: [email], subject: "111111 is your Context code" });
    const code = String(222222 + mail.length);
    let proven = false;
    return {
      email,
      convex: {
        action: async (name, args) => {
          if (name === "functions/emailProof:startEmailProof") {
            if (mailArrives && !silentFor.includes(role)) mail.unshift({ message_id: `proof-${role}`, to: `Someone <${email}>`, subject: `${code} is your Context code` });
            return { status: "sent" };
          }
          proven = args.code === code;
          return { status: proven ? "confirmed" : "wrong" };
        },
        mutation: async (name) => {
          assert.equal(name, "functions/account:deleteAccount");
          if (!proven) throw Object.assign(new Error("[Request ID: x] Server Error"), { data: { code: "EMAIL_PROOF_REQUIRED" } });
          gone.add(email);
          deleted.push(role);
          return { deleted: true };
        },
      },
    };
  };
  const staff = {
    query: async (_name, { search }) => {
      looks += 1;
      if (looks > deletesAfter) for (const email of gone) people.delete(email);
      return [...people.values()].filter((p) => p.emails.some((e) => e.includes(search)));
    },
  };
  const listMail = async () => {
    reads += 1;
    if (reads > 1 && reads <= 1 + listFails) throw new Error("AgentMail GET: 502");
    // The newest first, with everybody's mail in one box.
    return [...mail];
  };
  return { account, staff, listMail, deleted };
}

async function run(w, roles) {
  const lines = [];
  const clean = await deleteRunAccounts(roles.map(w.account), { run: RUN, staff: w.staff, ref, listMail: w.listMail, log: (l) => lines.push(l), pause });
  return { clean, log: lines.join("\n") };
}

test("each account is confirmed with the new mail's code, not the sign-in's, and is gone", async () => {
  const w = world({ deletesAfter: 3 });
  const { clean, log } = await run(w, ["web", "tex"]);
  assert.equal(clean, true);
  assert.deepEqual(w.deleted, ["tex", "web"], "the last made goes first");
  assert.match(log, /2 account\(s\) are gone/);
});

test("a code that never arrives is told, and the run is not clean", async () => {
  const { clean, log } = await run(world({ mailArrives: false }), ["web"]);
  assert.equal(clean, false);
  assert.match(log, /could not delete 1a2b3c4d-web: the code's mail did not arrive/);
  assert.match(log, /FAIL {2}still on staging from this run: 1a2b3c4d-web/);
});

test("a deletion that is taken and never finishes is not clean", async () => {
  const { clean, log } = await run(world({ deletesAfter: 1000 }), ["web"]);
  assert.equal(clean, false);
  assert.match(log, /FAIL {2}still on staging/);
});

test("older runs' accounts are listed by run and role, never by address, and do not fail this run", async () => {
  const { clean, log } = await run(world({ older: [address("host", "deadbeef")] }), ["web"]);
  assert.equal(clean, true);
  assert.match(log, /deadbeef-host {2}1970-01-01T00:00:00\.000Z/);
  assert.doesNotMatch(log, /@/);
});

test("the server's reason is read from the error's data", () => {
  assert.equal(reasonOf(Object.assign(new Error("[Request ID: x] Server Error"), { data: { code: "EMAIL_PROOF_REQUIRED" } })), "EMAIL_PROOF_REQUIRED");
  assert.equal(reasonOf(new Error("plain")), "plain");
});

test("only these runs' addresses have a name", () => {
  assert.equal(runAccountName(address("web")), "1a2b3c4d-web");
  assert.equal(runAccountName("somebody@example.com"), null);
});

test("somebody else's code is never typed for this account", async () => {
  const w = world({ silentFor: ["web"] });
  const accounts = [w.account("web"), w.account("tex")];
  // Another run's code lands in the same box while "web" waits.
  const listMail = async () => [{ message_id: `other-${Math.random()}`, to: [address("host", "deadbeef")], subject: "999999 is your Context code" }, ...(await w.listMail())];
  const lines = [];
  assert.equal(await deleteRunAccounts(accounts, { run: RUN, staff: w.staff, ref, listMail, log: (l) => lines.push(l), pause }), false);
  assert.match(lines.join("\n"), /1a2b3c4d-web: the code's mail did not arrive/);
  assert.deepEqual(w.deleted, ["tex"]);
});

test("one refused deletion does not name the others as left while theirs is still queued", async () => {
  const { clean, log } = await run(world({ silentFor: ["web"], deletesAfter: 3 }), ["web", "tex"]);
  assert.equal(clean, false);
  assert.match(log, /still on staging from this run: 1a2b3c4d-web$/m);
});

test("a failed read of the inbox is tried again", async () => {
  assert.equal((await run(world({ listFails: 2 }), ["web"])).clean, true);
});

test("an address in an error is never printed, whole or cut", () => {
  for (const at of ["@", "%40"]) {
    const told = reasonOf(new Error(`AgentMail GET /inboxes/shared-box${at}example.com/messages: 403 ${"x".repeat(50)} shared-box${at}example.com`));
    assert.doesNotMatch(told, /shared-box|example\.com/);
  }
});

test("an account with an address of its own beside a run's is not offered as one to delete", async () => {
  const w = world();
  w.account("web");
  const person = { emails: ["somebody@example.com", address("host")], joinedAt: 1 };
  const staff = { query: async (...args) => [...(await w.staff.query(...args)), person] };
  const held = await runAccountsLeft(staff, ref);
  assert.deepEqual(held.map((a) => [a.name, a.email]), [["1a2b3c4d-web", address("web")], ["1a2b3c4d-host", null]]);
});

test("deleting some of a run's accounts does not wait for the ones not named", async () => {
  const w = world();
  w.account("host");
  const lines = [];
  const clean = await deleteRunAccounts([w.account("web")], { run: RUN, staff: w.staff, ref, listMail: w.listMail, log: (l) => lines.push(l), pause, only: ["1a2b3c4d-web"] });
  assert.equal(clean, true);
  assert.deepEqual(w.deleted, ["web"]);
});

test("only run accounts staging holds are taken by name; anything else is refused or told", () => {
  const held = ["1a2b3c4d-web", "1a2b3c4d-tex"];
  assert.deepEqual(namedAccounts("1a2b3c4d-web, deadbeef-host\n1a2b3c4d-web", held), { found: ["1a2b3c4d-web"], missing: ["deadbeef-host"] });
  for (const typed of ["", " , ", "alpha", "1a2b3c4d-web somebody@example.com", "all", "1a2b3c4d-"]) assert.throws(() => namedAccounts(typed, held));
});
