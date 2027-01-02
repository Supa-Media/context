/**
 * A project's comments are the comment threads of its front note (`projects/` plan, 2026-12-07): read them out of the
 * note, start one anchored on its title, reply, resolve, and say who a thread is waiting on.
 *
 * Sabotage: anchoring on the body instead of the H1 fails "a new comment is anchored on the title words".
 */

import { describe, expect, test } from "@jest/globals";
import { parseComments } from "../../../packages/shared/src/texShared/comments.cjs";
import { panelText } from "../features/console/files/folderPage/panel/panelModel";
import {
  mentionAt,
  insertMention,
  projectThreads,
  withNewProjectComment,
  withProjectEvent,
} from "../features/console/files/folderPage/panel/commentThreads";
import { personName } from "../../../packages/mail/screens/page/commentInbox";
import { askLine } from "../features/console/files/comments/askState";

// Fake names only (an e2eFixtureNames check refuses real people): Ada, Bo, Lint Bot, Mail Bot.
const HARBOR = `---
status: in progress
owner: "@ada"
---
# Harbor refit

Refit the harbour kitchen before the season.

\`\`\`comments
ab12 "Harbor refit"
- 2026-12-07T09:00:00Z Ada: @lint-bot can you check the kitchen plan links before Monday?
    Two of them look old.
- 2026-12-07T09:05:00Z Lint Bot: Checked: 2 links were broken, both fixed in kitchen-plan.md.
- 2026-12-07T09:20:00Z Ada: Thanks!
cd34 "Refit the harbour kitchen"
- 2026-12-06T16:00:00Z Bo: @mail-bot draft the opening-week newsletter?
ef56 "before the season"
- 2026-12-05T10:00:00Z Bo: Is the season date fixed?
- 2026-12-05T11:00:00Z Ada resolved
\`\`\`
`;

const line = (thread: { source: Parameters<typeof askLine>[0] }) => askLine(thread.source, "@cy", personName);

describe("a project's threads", () => {
  test("open threads, newest activity first; resolved ones apart", () => {
    const { open, resolved } = projectThreads(HARBOR);
    expect(open.map((thread) => thread.id)).toEqual(["ab12", "cd34"]);
    expect(resolved.map((thread) => thread.id)).toEqual(["ef56"]);
  });

  test("messages are the comments only, in the order written, with their authors", () => {
    const [first] = projectThreads(HARBOR).open;
    expect(first!.messages.map((message) => [message.author, message.text])).toEqual([
      ["Ada", "@lint-bot can you check the kitchen plan links before Monday?\nTwo of them look old."],
      ["Lint Bot", "Checked: 2 links were broken, both fixed in kitchen-plan.md."],
      ["Ada", "Thanks!"],
    ]);
  });

  test("a thread waits on a tagged bot that has not answered since its tag", () => {
    const threads = projectThreads(HARBOR).open;
    expect(line(threads.find((thread) => thread.id === "cd34")!)).toBe("Waiting on Mail Bot");
  });

  test("a bot's reply, signed with its name, answers the tag, and thanks accept it: nothing is waited on", () => {
    expect(line(projectThreads(HARBOR).open.find((thread) => thread.id === "ab12")!)).toBeNull();
  });

  test("a person tagged who has answered leaves it with whoever asked, and nothing is waited on without a tag", () => {
    const text = `\`\`\`comments
kk11 "Kitchen"
- 2026-12-07T09:00:00Z Ada: @bo can you price the hood?
- 2026-12-07T09:30:00Z Bo: Priced, see the sheet.
kk22 "Hood"
- 2026-12-07T10:00:00Z Ada: Thanks for looking at this.
\`\`\`
`;
    const { open } = projectThreads(text);
    expect(open.map((thread) => [thread.id, line(thread)])).toEqual([
      ["kk22", null],
      ["kk11", "Waiting for Ada to accept the answer"],
    ]);
  });

  test("no comments block: no threads", () => {
    expect(projectThreads("# Harbor refit\n\nWords.\n")).toEqual({ open: [], resolved: [] });
  });
});

describe("the words the side panel shows", () => {
  test("the comments block is left out: its threads are drawn in the Comments section", () => {
    const shown = panelText(HARBOR, "Harbor refit");
    expect(shown).not.toContain("```comments");
    expect(shown).not.toContain("Lint Bot");
    expect(shown.trim()).toBe("Refit the harbour kitchen before the season.");
  });
});

describe("starting a comment", () => {
  test("anchored on the H1's words, signed as the viewer", () => {
    const next = withNewProjectComment(HARBOR, "@bo", "Can we move the date?");
    expect("error" in next).toBe(false);
    const parsed = parseComments((next as { text: string }).text);
    const added = parsed.threads.find((thread) => thread.events.some((event) => event.text === "Can we move the date?"));
    expect(added).toMatchObject({ quote: "Harbor refit", anchored: true });
    expect(added!.events[0]!.author).toBe("@bo");
  });

  test("a note with no H1 gets a point at the start of its body, after the frontmatter", () => {
    const text = "---\nstatus: to do\n---\nJust words.\n";
    const next = withNewProjectComment(text, "@bo", "Start here.");
    const { text: out } = next as { text: string };
    expect(out.indexOf("<!--c:")).toBe(text.indexOf("Just words."));
    const [thread] = parseComments(out).threads;
    expect(thread).toMatchObject({ quote: "", anchored: true });
  });

  test("an H1 inside a code block is not the title", () => {
    const text = "```\n# Not a title\n```\n\n# Real title\n\nWords.\n";
    const { text: out } = withNewProjectComment(text, "@bo", "Hi") as { text: string };
    const [thread] = parseComments(out).threads;
    expect(thread).toMatchObject({ quote: "Real title", anchored: true });
  });

  test("an empty comment is refused", () => {
    expect(withNewProjectComment(HARBOR, "@bo", "   ")).toEqual({ error: "a comment needs some text" });
  });
});

describe("a reply, a resolve or a reopen", () => {
  test("a reply lands in the thread", () => {
    const next = withProjectEvent(HARBOR, "cd34", "@ada", "comment", "Mail Bot is on it.");
    const thread = parseComments((next as { text: string }).text).threads.find((each) => each.id === "cd34")!;
    expect(thread.events.at(-1)).toMatchObject({ kind: "comment", author: "@ada", text: "Mail Bot is on it." });
  });

  test("resolve closes the thread, reopen opens it", () => {
    const resolved = withProjectEvent(HARBOR, "cd34", "@ada", "resolved") as { text: string };
    expect(projectThreads(resolved.text).resolved.map((thread) => thread.id).sort()).toEqual(["cd34", "ef56"]);
    const reopened = withProjectEvent(resolved.text, "cd34", "@ada", "reopened") as { text: string };
    expect(projectThreads(reopened.text).open.map((thread) => thread.id).sort()).toEqual(["ab12", "cd34"]);
  });

  test("an unknown thread is refused", () => {
    expect(withProjectEvent(HARBOR, "zz99", "@ada", "comment", "Hi")).toEqual({ error: 'there is no comment thread "zz99" on this note' });
  });
});

describe("the @ being typed at the end of the box", () => {
  test("the word after the last @ is the query", () => {
    expect(mentionAt("Can @li")).toEqual({ start: 4, query: "li" });
    expect(mentionAt("ask @")).toEqual({ start: 4, query: "" });
  });

  test("an @ inside a word or an email is not a mention", () => {
    expect(mentionAt("ada@example")).toBeNull();
    expect(mentionAt("done @lint-bot ")).toBeNull();
  });

  test("picking a row replaces the typed word with the handle and a space", () => {
    expect(insertMention("Can @li", 4, "lint-bot")).toBe("Can @lint-bot ");
  });
});

