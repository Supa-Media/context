// Whose agent wrote a line (Dev, 2026-11-26: mail from Claude should show the Claude logo and whose Claude it is).
// The gateway signs a line's app with the sender's `@handle` (`tools/notes/mail.js` `appFor`), and the app reads it
// back apart (`splitApp`). Sabotage, confirmed: `appWithOwner` returning the app alone → the first case fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";

const { appWithOwner, splitApp, appendMail, parseMail } = mail;

test("an app is signed with the person whose it is, and read back apart", () => {
  assert.equal(appWithOwner("Claude Code", "@nora"), "Claude Code · @nora");
  assert.deepEqual(splitApp("Claude Code · @nora"), { app: "Claude Code", owner: "@nora" });
  assert.deepEqual(splitApp("Claude"), { app: "Claude", owner: null });
  assert.deepEqual(splitApp(null), { app: null, owner: null });
});

test("a long app is cut short so the person always fits", () => {
  const signed = appWithOwner("A very long client name that goes on and on", "@someone");
  assert.ok(signed.length <= 40, signed);
  assert.equal(splitApp(signed).owner, "@someone");
});

test("no person, or not a handle: the app alone, as before", () => {
  assert.equal(appWithOwner("Codex", null), "Codex");
  assert.equal(appWithOwner("Codex", "nora"), "Codex");
  assert.equal(appWithOwner("", "@nora"), null);
});

test("the owner is signed into the line and survives a parse", () => {
  const text = "# Plan\n\n```mail\n```\n";
  const result = appendMail(text, { from: "builder", app: appWithOwner("Claude Code", "@nora"), kind: "mail", to: "everyone", text: "hi", at: "2026-11-26T18:00:00.000Z" });
  assert.equal(result.error, undefined);
  let out = text;
  for (const change of [...result.changes].sort((a, b) => b.from - a.from)) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  assert.match(out, /builder \(Claude Code · @nora\) to everyone: hi/);
  const [event] = parseMail(out).events;
  assert.deepEqual(splitApp(event.app), { app: "Claude Code", owner: "@nora" });
});

// A client's name is what the client asserted at registration (`oauth/registration.js` `normalizeClientName`, which
// marks a first-party name but keeps the rest), and `appFor` signs a line with it. The owner mark is this function's
// own punctuation, so a name that carries one must not come back out of `splitApp` as a handle: a line signed by a
// client calling itself "Claude Code · @nora" would otherwise read, to the person and to any agent reading the log,
// as @nora's Claude. Sabotage, confirmed: dropping the owner-mark fold in `appName` → both cases fail.
test("an asserted app name cannot sign itself as somebody's", () => {
  assert.equal(splitApp(appWithOwner("Claude Code · @nora", null)).owner, null);
  assert.equal(splitApp(appWithOwner("Claude Code · @nora", "@attacker")).owner, "@attacker");
  assert.ok(!appWithOwner("Claude Code · @nora", "@attacker").includes("Code · @nora"));
});
