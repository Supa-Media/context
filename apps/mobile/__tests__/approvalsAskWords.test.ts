/** What a held call would do, in words (`features/approvals/askWords.ts`), from summaries as the gateway writes them. */

import { expect, test } from "@jest/globals";
import { askSentence, askTitle, linkShareLine, noteOf, waitingHead } from "../features/approvals/askWords";

test.each([
  ['send an email to orla@example.com, "Timber for the ramp"', "Email to Orla: Timber for the ramp"],
  ['send an email to harbor.office@example.com and 2 more, "He said \\"yes\\", then no"', 'Email to Harbor Office and 2 more: He said \\"yes\\", then no'],
  ['send an email to Orla Finch <of@example.com>, ""', "Email to Orla Finch"],
  ["send a bug report to the Context team", "Send a bug report to the Context team"],
])("a row says %s as %s", (summary, title) => expect(askTitle({ summary })).toBe(title));

test("a note is said by its name, and its path is still there to read", () => {
  const share = { summary: "share projects/slipway/slipway-plan.md with anyone who has the link", args: { path: "projects/slipway/slipway-plan.md" } };
  expect(askSentence(share)).toBe("Share Slipway plan with anyone who has the link");
  expect(noteOf(share)).toBe("projects/slipway/slipway-plan.md");
  // A path the summary does not name is not swapped in or claimed.
  expect(noteOf({ ...share, args: { path: "other.md" } })).toBeNull();
  expect(askSentence({ summary: "let Claude use your key", args: null })).toBe("Let Claude use your key");
});

test.each([
  ["send an email to a@example.com", "nothing sends"],
  ["share a.md with every member by link", "nothing is shared"],
  ["make a.md visible to the team", "nothing is shared"],
  ["let @kim open a.md", "nothing is shared"],
  ["let Claude use your Stripe key on api.example.com", "nothing happens"],
  ["move the folder a into @harbor", "nothing happens"],
])("the head over %s says %s", (summary, nothing) => expect(waitingHead(summary)).toBe(`Waiting for you · ${nothing} until you say so`));

test("only a share to anyone with the link says how wide it is", () => {
  expect(linkShareLine("share a.md with anyone who has the link, and take answers from them")).toBe("Anyone with the link will be able to open it.");
  expect(linkShareLine("share a.md with every member by link")).toBeNull();
  expect(linkShareLine('send an email to a@example.com, "share it with anyone who has the link"')).toBeNull();
});
