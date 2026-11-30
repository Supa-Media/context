/**
 * The egress marks a group chat's own words leave untouched, and a page, a mail or a file marks (`src/privacy/egress.js`).
 * The chat's learned-skills folder and its turn wiring are Tex's and are tested with Tex.
 *
 * ## Sabotage record
 *
 *   `markChatWords` setting `outside` → "the chat's own words are not outside it; a page, a mail or a file is" fails
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { markChatWords, markUntrusted, newLedger, recordRead } from "../src/privacy/egress.js";

const ok = { content: [{ type: "text", text: "written" }] };

test("the chat's own words are not outside it; a page, a mail or a file is", () => {
  const chat = newLedger();
  markChatWords(chat);
  assert.equal(chat.untrusted, true, "its sends stay held");
  assert.equal(chat.outside, false);
  const page = newLedger();
  markChatWords(page);
  markUntrusted(page);
  assert.equal(page.outside, true);
  const mail = newLedger();
  recordRead(mail, { name: "read_contact", args: {}, result: ok });
  assert.equal(mail.untrusted && mail.outside, true);
});
