import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// The mail key never sits in the `preview` environment (guards.mjs refuses it
// on a preview). The one job that mails, the preview sign-in code, binds an
// environment of its own, `preview-mail`, restricted to main, so the key can
// leave repository level without reaching a preview (2026-12-05).
const WORKFLOWS = new URL("../../../.github/workflows/", import.meta.url);
const read = (name) => readFileSync(new URL(name, WORKFLOWS), "utf8");

test("the preview sign-in mailer binds preview-mail, not preview", () => {
  const workflow = read("preview-sign-in-code.yml");
  assert.match(workflow, /^\s+environment: preview-mail\s*$/m);
  assert.doesNotMatch(workflow, /^\s+environment: preview\s*$/m);
});

test("no workflow job bound to the preview environment reads the mail key", () => {
  for (const name of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    const text = read(name);
    if (!/^\s+environment: preview\s*$/m.test(text)) continue;
    assert.doesNotMatch(text, /secrets\.RESEND_API_KEY/, `${name} binds preview and reads RESEND_API_KEY`);
  }
});
