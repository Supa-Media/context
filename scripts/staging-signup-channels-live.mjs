/**
 * Each invite door's sign-up channel (SUPA-121), live against staging with real mail.
 *
 * Runs from `.github/workflows/signup-channels-staging.yml`. Staging runs with `SIGNUP_CHANNEL_SPLIT` on
 * (`deploy-staging.yml`), so three new accounts made through real mailed codes and links must each land on their
 * own channel, in the `signupChannels` table and in the usage export sign-ups.csv is written from
 * (`usagePeople.exportRows`):
 *  - a teammate who signs in from a workspace invitation's link reads `invitation`;
 *  - a friend who signs in after a referral reads `referral`;
 *  - the host, whom nothing was waiting for, sends a shared-note (`/s`) first touch and reads `invite`.
 * The fourth door, a Tex guest pass, needs a live guest chat and a texted code to a real number, so it is proven by
 * `apps/convex/__tests__/guestPass.test.ts` instead.
 *
 * Who plays whom: the host, teammate and friend are `+tag` addresses on the shared AgentMail inbox the waitlist run
 * uses (`AGENTMAIL_INBOX`), tagged with this run's id; staff is the seeded persona in `staging-staff.mjs`, which gives
 * the host the invite a referral needs. Staging's sign-up may be open or invite-only: an address is let in either way
 * (open, or by its invitation or referral, and staff admit the host when it is not).
 *
 * Everything it makes is removed at the end, whatever happened: the three accounts delete themselves, with their
 * workspaces. Logs carry roles and channels only, never an address.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { stagingSignInCode } from "./staging-sign-in-code.mjs";
import { deleteRunAccounts } from "./staging-run-accounts.mjs";
import { STAGING_STAFF as STAFF } from "./staging-staff.mjs";
import { needsAdmission, readDoors, referralSent } from "./staging-signup-channels.mjs";
import { channelFor, convex as convexCli } from "./staging-text-signup-live.mjs";

const AGENTMAIL = "https://api.agentmail.to/v0";
const MAIL_TIMEOUT_MS = 3 * 60 * 1000;

const deployment = process.env.STAGING_CONVEX_DEPLOYMENT;
const agentmailKey = process.env.AGENTMAIL_API_KEY;
const sharedInbox = (process.env.AGENTMAIL_INBOX ?? "").trim().toLowerCase();
assert.equal(process.env.APP_ENV, "staging", "APP_ENV must be staging");
assert.ok(deployment && /^[a-z0-9-]+$/.test(deployment), "STAGING_CONVEX_DEPLOYMENT is required");
assert.ok(agentmailKey, "AGENTMAIL_API_KEY is required (GitHub staging environment)");
assert.ok(/^[^\s@+]+@[^\s@]+$/.test(sharedInbox), "AGENTMAIL_INBOX (the shared test inbox's address) is required");

const CONVEX_URL = `https://${deployment}.convex.cloud`;
const ref = (name) => makeFunctionReference(name);
const client = () => new ConvexHttpClient(CONVEX_URL, { logger: false });
const pass = (label) => console.log(`PASS  ${label}`);
const run = randomBytes(4).toString("hex");

async function agentmail(method, path) {
  const response = await fetch(`${AGENTMAIL}${path}`, { method, headers: { Authorization: `Bearer ${agentmailKey}` } });
  if (!response.ok) {
    const why = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`AgentMail ${method} ${path}: ${response.status} ${why}`);
  }
  return response.json();
}

function newInbox(role) {
  const [local, domain] = sharedInbox.split("@");
  return { role, email: `${local}+ctx-e2e-${run}-${role}@${domain}`, seen: new Set() };
}

function addressedTo(message, email) {
  const to = Array.isArray(message.to) ? message.to : [message.to];
  return to.some((entry) => String(entry ?? "").toLowerCase().includes(email));
}

async function waitForMail(inbox, subject) {
  const deadline = Date.now() + MAIL_TIMEOUT_MS;
  const box = encodeURIComponent(sharedInbox);
  while (Date.now() < deadline) {
    const list = await agentmail("GET", `/inboxes/${box}/messages?limit=50`);
    const hit = list.messages.find((m) => addressedTo(m, inbox.email) && subject.test(m.subject ?? "") && !inbox.seen.has(m.message_id));
    if (hit) {
      inbox.seen.add(hit.message_id);
      return agentmail("GET", `/inboxes/${box}/messages/${encodeURIComponent(hit.message_id)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  throw new Error(`no mail matching ${subject} reached the ${inbox.role}`);
}

function linkIn(mail, path) {
  const body = `${mail.text ?? ""}\n${mail.html ?? ""}`;
  const links = [...body.matchAll(/https:\/\/[^\s"<>)]+/g)].map((match) => new URL(match[0].replace(/&amp;/g, "&")));
  const link = links.find((url) => path.test(url.pathname));
  assert.ok(link, `no ${path} link in "${mail.subject}"`);
  return link;
}

/** `@convex-dev/auth`'s subject is `<userId>|<sessionId>`. */
function userIdOf(jwt) {
  const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
  return String(payload.sub).split("|")[0];
}

const signedIn = [];
async function signInWithMailedCode(inbox) {
  const convex = client();
  await convex.action(ref("auth:signIn"), { provider: "email", params: { email: inbox.email } });
  const mail = await waitForMail(inbox, /is your Context code$/);
  const code = /^(\d{6}) /.exec(mail.subject)?.[1];
  assert.ok(code, "the sign-in mail carries no code in its subject");
  const signed = await convex.action(ref("auth:signIn"), { provider: "email", params: { email: inbox.email, code } });
  assert.ok(signed.tokens?.token, `sign-in with the mailed code failed for the ${inbox.role}`);
  convex.setAuth(signed.tokens.token);
  signedIn.push({ convex, email: inbox.email });
  return { convex, userId: userIdOf(signed.tokens.token) };
}

let staff = null;

try {
  staff = client();
  const staffSigned = await staff.action(ref("auth:signIn"), { provider: "email", params: { email: STAFF, code: stagingSignInCode(STAFF) } });
  assert.ok(staffSigned.tokens?.token, "the staff persona could not sign in; run Seed Staging Personas");
  staff.setAuth(staffSigned.tokens.token);

  // 1. The host: a new address nothing was waiting for, let in (staff admit it if sign-up is invite-only).
  const hostInbox = newInbox("host");
  const entered = await client().mutation(ref("functions/waitlist:enter"), { email: hostInbox.email, source: "homepage" });
  if (needsAdmission(entered)) {
    const rows = await staff.query(ref("functions/admin:listWaitlist"), { status: "waiting" });
    const row = rows.rows.find((r) => r.email === hostInbox.email);
    assert.ok(row, "the host's waitlist row is not in the staff Waitlist");
    await staff.mutation(ref("functions/admin:admitWaitlist"), { ids: [row.id] });
  }
  console.log(`  sign-up on staging is ${needsAdmission(entered) ? "invite-only" : "open"}`);
  const host = await signInWithMailedCode(hostInbox);
  // What the signed-in page sends once for an account that landed on a shared note's `/s/<token>` link.
  await host.convex.mutation(ref("functions/signupChannels:fromApp"), { touch: { path: "/s" } });
  pass("the host signed in with a mailed code and sent a shared-note first touch");

  // 2. A teammate invited into the host's shared workspace, signed in by the invitation link alone.
  await host.convex.mutation(ref("functions/workspaces:createWorkspace"), { slug: `e2e${run}`, displayName: `E2E ${run}`, kind: "personal" });
  const team = await host.convex.mutation(ref("functions/workspaces:createWorkspace"), {
    slug: `e2e${run}-studio`,
    displayName: `E2E Studio ${run}`,
    kind: "shared",
  });
  const teammateInbox = newInbox("teammate");
  await host.convex.mutation(ref("functions/invitations:inviteMember"), { workspaceId: team.workspaceId, invitee: teammateInbox.email, role: "editor" });
  const invitation = linkIn(await waitForMail(teammateInbox, /./), /^\/invite\//);
  const linkCode = invitation.searchParams.get("code");
  assert.ok(linkCode, "the invitation link does not sign its holder in");
  const teammate = client();
  const byLink = await teammate.action(ref("auth:signIn"), { provider: "magic-link", params: { code: linkCode } });
  assert.ok(byLink.tokens?.token, "the invitation link did not sign the teammate in");
  teammate.setAuth(byLink.tokens.token);
  signedIn.push({ convex: teammate, email: teammateInbox.email });
  await teammate.mutation(ref("functions/invitations:acceptInvitation"), { token: decodeURIComponent(invitation.pathname.slice("/invite/".length)) });
  pass("the teammate signed in from the invitation link and joined");

  const doors = [
    { role: "teammate", userId: userIdOf(byLink.tokens.token), expected: "invitation" },
    { role: "host (/s)", userId: host.userId, expected: "invite" },
  ];

  // 3. A friend the host refers to Context, signed in with a mailed code. With sign-up open nobody needs a referral,
  // so `referrals.send` answers `already`, sends nothing and the door can't be walked here.
  await staff.mutation(ref("functions/admin:grantInvites"), { userId: host.userId, add: 1 });
  const friendInbox = newInbox("friend");
  const referral = await host.convex.mutation(ref("functions/referrals:send"), { email: friendInbox.email });
  if (referralSent(referral)) {
    await waitForMail(friendInbox, /invited you to Context\.LC/);
    const friend = await signInWithMailedCode(friendInbox);
    doors.push({ role: "friend", userId: friend.userId, expected: "referral" });
    pass("the friend got the referral mail and signed in");
  } else {
    console.log("SKIP  referral: sign-up is open on staging, so no referral is sent; the Convex suite proves this door");
  }

  // 4. Each door's channel, in the table and in the export.
  const deadline = Date.now() + 30_000;
  let table = "";
  while (Date.now() < deadline) {
    table = convexCli(["data", "signupChannels", "--limit", "200", "--order", "desc", "--format", "jsonLines"], process.env);
    if (doors.every((door) => channelFor(table, door.userId) !== null)) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  const exported = JSON.parse(convexCli(["run", "functions/usagePeople:exportRows", JSON.stringify({ since: Date.now() - 60 * 60 * 1000 })], process.env));
  const { lines, wrong } = readDoors(table, exported, doors);
  for (const line of lines) console.log(`  ${line}`);
  assert.deepEqual(wrong, [], `wrong sign-up channel for: ${wrong.join(", ")}`);
  pass(`sign-up channels: ${doors.map((door) => door.expected).join(", ")} for ${doors.map((door) => door.role).join(", ")}, in the table and the export`);
} finally {
  const accountsGone = await deleteRunAccounts(signedIn, {
    run,
    staff,
    ref,
    listMail: async () => (await agentmail("GET", `/inboxes/${encodeURIComponent(sharedInbox)}/messages?limit=50`)).messages,
  });
  // A run that leaves accounts behind is a failed run, or nobody notices.
  if (!accountsGone) process.exitCode = 1;
  if (staff !== null) {
    const rows = await staff.query(ref("functions/admin:listWaitlist"), { status: "admitted" }).catch(() => ({ rows: [] }));
    const ours = rows.rows.filter((r) => r.email.includes(`+ctx-e2e-${run}-`)).map((r) => r.id);
    if (ours.length > 0) await staff.mutation(ref("functions/admin:removeFromWaitlist"), { ids: ours }).catch(() => {});
    await staff.action(ref("auth:signOut"), {}).catch(() => {});
  }
  for (const { convex } of signedIn) await convex.action(ref("auth:signOut"), {}).catch(() => {});
}
