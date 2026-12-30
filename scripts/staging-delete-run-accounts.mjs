/**
 * Delete test accounts that older staging runs left behind, by name.
 *
 * Runs from `.github/workflows/staging-delete-run-accounts.yml`. The live sign-up scripts delete their own accounts now
 * (`staging-run-accounts.mjs`) and name any that stay. This takes those names (`1a2b3c4d-web`), signs in to each with a
 * mailed code, confirms with a second one, and deletes it the way a person would. Only an account the staff list shows
 * is touched, and only `+ctx-e2e-` addresses on the shared test inbox can be named, so nobody else's account can be.
 *
 * Deleting can't be undone: name accounts somebody has agreed to lose. Logs carry names, never an address or a code.
 */

import assert from "node:assert/strict";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { deleteRunAccounts, mailedCode, namedAccounts, reasonOf, runAccountName, runAccountsLeft } from "./staging-run-accounts.mjs";
import { stagingSignInCode } from "./staging-sign-in-code.mjs";
import { STAGING_STAFF as STAFF } from "./staging-staff.mjs";

const deployment = process.env.STAGING_CONVEX_DEPLOYMENT;
const agentmailKey = process.env.AGENTMAIL_API_KEY;
const sharedInbox = (process.env.AGENTMAIL_INBOX ?? "").trim().toLowerCase();
assert.equal(process.env.APP_ENV, "staging", "APP_ENV must be staging");
assert.ok(deployment && /^[a-z0-9-]+$/.test(deployment), "STAGING_CONVEX_DEPLOYMENT is required");
assert.ok(agentmailKey, "AGENTMAIL_API_KEY is required (GitHub staging environment)");
assert.ok(/^[^\s@+]+@[^\s@]+$/.test(sharedInbox), "AGENTMAIL_INBOX is required");

const ref = (name) => makeFunctionReference(name);
const client = () => new ConvexHttpClient(`https://${deployment}.convex.cloud`, { logger: false });

async function listMail() {
  const url = `https://api.agentmail.to/v0/inboxes/${encodeURIComponent(sharedInbox)}/messages?limit=50`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${agentmailKey}` } });
  if (!response.ok) throw new Error(`AgentMail: ${response.status}`);
  return (await response.json()).messages;
}

const [local, domain] = sharedInbox.split("@");
const addressOf = (name) => `${local}+ctx-e2e-${name}@${domain}`;

async function signIn(email) {
  const convex = client();
  const send = () => convex.action(ref("auth:signIn"), { provider: "email", params: { email } });
  const code = await mailedCode(send, email, { listMail });
  const signed = await convex.action(ref("auth:signIn"), { provider: "email", params: { email, code } });
  if (!signed.tokens?.token) throw new Error("the mailed code did not sign in");
  convex.setAuth(signed.tokens.token);
  return convex;
}

const staff = client();
const staffSigned = await staff.action(ref("auth:signIn"), { provider: "email", params: { email: STAFF, code: stagingSignInCode(STAFF) } });
assert.ok(staffSigned.tokens?.token, "the staff persona could not sign in; run Seed Staging Personas");
staff.setAuth(staffSigned.tokens.token);

let clean = true;
try {
  // Only an account whose one address is exactly the one signed in to below: never one that has another address too,
  // and never one made from another inbox, which signing in here would make afresh.
  const onStaging = (await runAccountsLeft(staff, ref)).filter((account) => account.email === addressOf(account.name)).map((account) => account.name);
  const { found, missing } = namedAccounts(process.env.ACCOUNTS ?? "", onStaging);
  for (const name of missing) console.log(`  not deleted: ${name} is not among the test accounts staff can see here`);
  if (missing.length > 0) clean = false;
  // A run at a time, its first account last: a host owns the workspace its teammate is in.
  for (const run of new Set(found.map((name) => name.split("-")[0]))) {
    const accounts = [];
    // Staff's list is newest first.
    for (const name of onStaging.filter((held) => found.includes(held) && held.startsWith(`${run}-`)).reverse()) {
      try {
        accounts.push({ convex: await signIn(addressOf(name)), email: addressOf(name) });
      } catch (error) {
        clean = false;
        console.log(`  could not sign in to ${name}: ${reasonOf(error)}`);
      }
    }
    console.log(`run ${run}: deleting ${accounts.length} account(s)`);
    if (!(await deleteRunAccounts(accounts, { run, staff, ref, listMail, only: accounts.map((account) => runAccountName(account.email)) }))) clean = false;
  }
  const left = (await runAccountsLeft(staff, ref)).map((account) => account.name);
  const still = found.filter((name) => left.includes(name));
  console.log(`${found.length - still.length} of ${found.length} named account(s) deleted; ${left.length} test account(s) on staging`);
  for (const name of left) console.log(`  ${name}`);
  if (still.length > 0) clean = false;
} catch (error) {
  clean = false;
  console.log(`FAIL  ${reasonOf(error)}`);
} finally {
  await staff.action(ref("auth:signOut"), {}).catch(() => {});
}
if (!clean) process.exitCode = 1;
