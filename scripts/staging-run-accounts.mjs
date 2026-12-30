/**
 * Removing the accounts a staging run made, shared by the live scripts that sign up with real mail
 * (`staging-starter-notes-live`, `staging-signup-channels-live`, `staging-waitlist-live`).
 *
 * Deleting an account is a big change, so the server asks for a code mailed to the account first
 * (`apps/convex/functions/lib/emailProof.ts`). The app shows "Check it's you"; here the code is read from the shared
 * test inbox. Without it every deletion was refused, the reason hidden behind "Server Error", and the run still read
 * as clean, so a run now says why a deletion failed, checks that its accounts are gone, and names what is left.
 *
 * This repository's logs are public: an account is named by its run and role (`1a2b3c4d-web`), never by its address.
 */

const CODE_SUBJECT = /^(\d{6}) is your Context code$/;

/** `<run>-<role>` of an address these runs made, or null for anybody else's. */
export function runAccountName(email) {
  return /\+ctx-e2e-([0-9a-f]{8}-[a-z]+)@/.exec(String(email).toLowerCase())?.[1] ?? null;
}

const codeMailsTo = (messages, email) =>
  messages.filter((m) => {
    const to = Array.isArray(m.to) ? m.to : [m.to];
    return to.some((entry) => String(entry ?? "").toLowerCase().includes(email)) && CODE_SUBJECT.test(m.subject ?? "");
  });

/**
 * The server's own reason: Convex puts it in `data` and says only "Server Error" in the message. AgentMail's errors
 * name the shared inbox, so addresses go before the cut: a cut one would slip past GitHub's secret masking.
 */
export const reasonOf = (error) =>
  String(error?.data?.code ?? error?.message ?? error)
    .replace(/[^\s"'/<>]+(?:@|%40)[^\s"'/<>]*/gi, "(address)")
    .slice(0, 120);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ask for a code with `send`, and read it out of the shared inbox. Sign-in and "Check it's you" codes come to the same
 * address under the same subject, so only a mail that was not there before the ask counts.
 */
export async function mailedCode(send, email, { listMail, pause = wait, tries = 45 }) {
  const before = new Set(codeMailsTo(await listMail(), email).map((m) => m.message_id));
  await send();
  for (let i = 0; i < tries; i++) {
    // One failed read of the inbox is not the end of the wait.
    const mail = codeMailsTo(await listMail().catch(() => []), email).find((m) => !before.has(m.message_id));
    if (mail) return CODE_SUBJECT.exec(mail.subject)[1];
    await pause(4000);
  }
  throw new Error("the code's mail did not arrive");
}

/** Confirm with a mailed code, as "Check it's you" does. `listMail` reads the shared inbox's newest messages. */
export async function proveByMail(convex, email, { ref, listMail, pause = wait, tries = 45 }) {
  const send = async () => {
    const started = await convex.action(ref("functions/emailProof:startEmailProof"), {});
    if (started.status !== "sent") throw new Error(`no confirmation code was sent: ${started.status}`);
  };
  const code = await mailedCode(send, email, { listMail, pause, tries });
  const { status } = await convex.action(ref("functions/emailProof:confirmEmailProof"), { code });
  if (status !== "confirmed") throw new Error(`the mailed code was not accepted: ${status}`);
}

/**
 * The names typed for `staging-delete-run-accounts.mjs`, split by what staging holds now. A name that is not a run
 * account's is refused outright. One staging does not list is never signed in to: that could make it.
 */
export function namedAccounts(typed, onStaging) {
  const names = [...new Set(String(typed).split(/[\s,]+/).filter((name) => name !== ""))];
  if (names.length === 0) throw new Error("name at least one account, as <run>-<role>");
  if (names.some((name) => !/^[0-9a-f]{8}-[a-z]+$/.test(name))) throw new Error("every name must be a test run's account, as <run>-<role>");
  return { found: names.filter((name) => onStaging.includes(name)), missing: names.filter((name) => !onStaging.includes(name)) };
}

/**
 * The accounts of these runs still on staging, newest first, as staff see them: fifty at most (`listPeople`'s page).
 * `email` is null for an account with any other address too: that one could be a person's. */
export async function runAccountsLeft(staff, ref, search = "+ctx-e2e-") {
  const people = await staff.query(ref("functions/admin:listPeople"), { search });
  return people.flatMap((person) => {
    const name = person.emails.map(runAccountName).find((found) => found !== null);
    return name === undefined ? [] : [{ name, joined: new Date(person.joinedAt).toISOString(), email: person.emails.length === 1 ? person.emails[0].toLowerCase() : null }];
  });
}

/**
 * Delete this run's accounts (`{ convex, email }`, last made first) and answer whether all of them are gone. A
 * deletion is queued behind the workspace objects, so it is looked for a little while before it counts as left.
 */
export async function deleteRunAccounts(accounts, { run, staff, ref, listMail, log = console.log, pause = wait, looks = 30, only = null }) {
  let clean = true;
  const refused = new Set();
  for (const { convex, email } of [...accounts].reverse()) {
    try {
      await proveByMail(convex, email, { ref, listMail, pause });
      await convex.mutation(ref("functions/account:deleteAccount"), {});
    } catch (error) {
      clean = false;
      refused.add(runAccountName(email));
      log(`  could not delete ${runAccountName(email) ?? "a run account"}: ${reasonOf(error)}`);
    }
  }
  if (staff === null) return clean;
  // `only` narrows the look to accounts named by hand; a live run looks for anything of its own.
  const mineLeft = async () => (await runAccountsLeft(staff, ref, `+ctx-e2e-${run}-`)).filter((a) => only === null || only.includes(a.name));
  try {
    let mine = await mineLeft();
    for (let i = 0; mine.some((a) => !refused.has(a.name)) && i < looks; i++) {
      await pause(3000);
      mine = await mineLeft();
    }
    if (mine.length > 0) clean = false;
    log(mine.length === 0 ? `  this run's ${accounts.length} account(s) are gone` : `FAIL  still on staging from this run: ${mine.map((a) => a.name).join(", ")}`);
    const left = only === null ? await runAccountsLeft(staff, ref) : [];
    if (left.length > 0) log(`  test accounts on staging, this run's and older ones (${left.length}):`);
    for (const account of left) log(`    ${account.name}  ${account.joined}`);
  } catch (error) {
    clean = false;
    log(`  could not check what is left on staging: ${reasonOf(error)}`);
  }
  return clean;
}
