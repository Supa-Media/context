import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteRunAccounts, reasonOf, runAccountName } from "./staging-run-accounts.mjs";

const RUN = "1a2b3c4d";
const address = (role, run = RUN) => `inbox+ctx-e2e-${run}-${role}@example.com`;
const ref = (name) => name;
const pause = async () => {};

/** Staging as the scripts meet it: a deletion without a mailed code is refused the way Convex refuses it. */
function world({ deletesAfter = 0, older = [], mailArrives = true } = {}) {
  const mail = [];
  const people = new Map(older.map((email) => [email, { emails: [email], joinedAt: 0 }]));
  let looks = 0;
  const gone = new Set();
  const account = (role) => {
    const email = address(role);
    people.set(email, { emails: [email], joinedAt: 1000 });
    mail.unshift({ message_id: `signin-${role}`, to: [email], subject: "111111 is your Context code" });
    let proven = false;
    return {
      email,
      convex: {
        action: async (name, args) => {
          if (name === "functions/emailProof:startEmailProof") {
            if (mailArrives) mail.unshift({ message_id: `proof-${role}`, to: `Someone <${email}>`, subject: "222222 is your Context code" });
            return { status: "sent" };
          }
          proven = args.code === "222222";
          return { status: proven ? "confirmed" : "wrong" };
        },
        mutation: async (name) => {
          assert.equal(name, "functions/account:deleteAccount");
          if (!proven) throw Object.assign(new Error("[Request ID: x] Server Error"), { data: { code: "EMAIL_PROOF_REQUIRED" } });
          gone.add(email);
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
  return { account, staff, listMail: async () => mail };
}

async function run(w, roles) {
  const lines = [];
  const clean = await deleteRunAccounts(roles.map(w.account), { run: RUN, staff: w.staff, ref, listMail: w.listMail, log: (l) => lines.push(l), pause });
  return { clean, log: lines.join("\n") };
}

test("each account is confirmed with the new mail's code, not the sign-in's, and is gone", async () => {
  const { clean, log } = await run(world({ deletesAfter: 3 }), ["web", "tex"]);
  assert.equal(clean, true);
  assert.match(log, /2 account\(s\) are gone/);
});

test("a code that never arrives is told, and the run is not clean", async () => {
  const { clean, log } = await run(world({ mailArrives: false }), ["web"]);
  assert.equal(clean, false);
  assert.match(log, /could not delete 1a2b3c4d-web: the confirmation code's mail did not arrive/);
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
