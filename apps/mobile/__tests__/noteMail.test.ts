/**
 * Mail in the editor (`files/mail/`): the log at the end of a note, folded to
 * one line, opened in place, and written to from a box at its end.
 *
 * The format and the gateway's half are covered in
 * `apps/mcp/test/noteMail.test.mjs`. What matters here is that the block is
 * out of sight and out of the caret's way, that the folded line says what is
 * there, and that sending is one appended line signed by the viewer.
 */

import { describe as group, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { parseMail } from "@context/shared/src/mail.cjs";
import { comments } from "../features/console/files/comments/extension";
import { mailOpen, mailParsed, noteMail, sendTransaction, setMailOpen, startsOpen } from "../features/console/files/mail/extension";
import { PHONE_READER_MAX } from "../features/console/files/mockFrame/device";
import { foldedSummary, mailBody, positionTitles, recipientLabel, recipients, senderLabel, timeLabel } from "../features/console/files/mail/model";

const NOTE = [
  "# Launch plan",
  "",
  "Ship on Tuesday.",
  "",
  "```mail",
  "- 2026-10-15T09:40:00.000Z lead (Claude) joined",
  "- 2026-10-15T09:40:30.000Z lead (Claude) to everyone: We check mail every 10 minutes.",
  "- 2026-10-15T09:41:00.000Z builder (Codex) joined",
  "- 2026-10-15T09:42:00.000Z builder (Codex) to lead: Got it.",
  "    Starting on pricing.",
  "```",
  "",
].join("\n");

function stateFor(doc: string, author: string | null = "@nora", readOnly = false) {
  return EditorState.create({
    doc,
    extensions: [comments({ author: () => author }), noteMail(), EditorState.readOnly.of(readOnly)],
  });
}

group("the folded line", () => {
  const { events } = parseMail(NOTE);
  const now = Date.parse("2026-10-15T09:46:00.000Z");

  test("counts messages, not joins, and names the last sender", () => {
    expect(foldedSummary(events, now)).toBe("Mail · 2 · last from builder 4 min ago");
  });

  test("says who joined when nobody has written yet", () => {
    const joins = events.filter((event) => event.kind === "joined");
    expect(foldedSummary(joins, now)).toBe("Mail · lead and builder joined");
  });

  test("a time today is the clock; another day carries its date", () => {
    const today = timeLabel("2026-10-15T09:42:00.000Z", now);
    expect(today).toMatch(/\d/);
    expect(today).not.toMatch(/Oct/);
    expect(timeLabel("2026-10-01T09:42:00.000Z", now)).toMatch(/Oct/);
  });

  test("a message can go to everyone or anybody who joined", () => {
    expect(recipients(events)).toEqual(["everyone", "lead", "builder"]);
  });

  test("a name that left the note's mail is no longer one to write to", () => {
    const left = parseMail("# x\n\n```mail\n- 2026-10-15T18:00:00.000Z lead (Claude) joined\n- 2026-10-15T18:05:00.000Z lead (Claude) left\n```\n").events;
    expect(left.map((event) => event.kind)).toEqual(["joined", "left"]);
    expect(recipients(left)).toEqual(["everyone"]);
  });
});

group("the editor", () => {
  test("parses the block and starts folded", () => {
    const state = stateFor(NOTE);
    expect(state.field(mailParsed).events).toHaveLength(4);
    expect(state.field(mailOpen)).toBe(false);
    expect(state.update({ effects: setMailOpen.of(true) }).state.field(mailOpen)).toBe(true);
  });

  test("sending appends one line before the closing fence, signed with the viewer's handle", () => {
    const state = stateFor(NOTE);
    const spec = sendTransaction(state, "Keep it on Tuesday.", "everyone", "2026-10-15T09:50:00.000Z");
    expect("error" in spec).toBe(false);
    const after = state.update(spec as never).state.doc.toString();
    expect(after).toBe(
      NOTE.replace(
        "    Starting on pricing.\n```",
        "    Starting on pricing.\n- 2026-10-15T09:50:00.000Z @nora to everyone: Keep it on Tuesday.\n```",
      ),
    );
    expect(after.startsWith(NOTE.slice(0, NOTE.indexOf("```mail")))).toBe(true);
  });

  test("to one name, and only a name that joined", () => {
    const state = stateFor(NOTE);
    const to = sendTransaction(state, "Thanks", "builder", "2026-10-15T09:50:00.000Z");
    expect(state.update(to as never).state.doc.toString()).toContain("@nora to builder: Thanks");
    expect(sendTransaction(state, "hi", "reviewer")).toEqual({ error: "Nobody joined this note's mail as reviewer." });
  });

  test("nobody signed in, a read-only note, or an empty message sends nothing", () => {
    expect("error" in sendTransaction(stateFor(NOTE, null), "hi", "everyone")).toBe(true);
    expect("error" in sendTransaction(stateFor(NOTE, "@nora", true), "hi", "everyone")).toBe(true);
    expect("error" in sendTransaction(stateFor(NOTE), "   ", "everyone")).toBe(true);
  });

  test("a note with no mail has no mail section", () => {
    expect(stateFor("# Plain\n").field(mailParsed).block).toBeNull();
  });
});

group("a note that is only its mail opens on a phone (N-P2)", () => {
  const MAIL_ONLY = ["# Mail with Steve", "", ...NOTE.split("\n").slice(4)].join("\n");
  const block = (doc: string) => parseMail(doc).block;

  test("on a phone, a mail-only note opens with its log showing", () => {
    expect(startsOpen(MAIL_ONLY, block(MAIL_ONLY), 390)).toBe(true);
    expect(startsOpen(MAIL_ONLY, block(MAIL_ONLY), PHONE_READER_MAX)).toBe(true);
    const fronted = "---\nkind: mail\n---\n" + MAIL_ONLY;
    expect(startsOpen(fronted, block(fronted), 390)).toBe(true);
  });

  test("a note with words of its own keeps the folded line, on a phone too", () => {
    expect(startsOpen(NOTE, block(NOTE), 390)).toBe(false);
  });

  test("wider than a phone, or with no width known, it stays folded", () => {
    expect(startsOpen(MAIL_ONLY, block(MAIL_ONLY), PHONE_READER_MAX + 1)).toBe(false);
    expect(startsOpen(MAIL_ONLY, block(MAIL_ONLY), 1440)).toBe(false);
    expect(startsOpen(MAIL_ONLY, block(MAIL_ONLY), undefined)).toBe(false);
  });

  test("no mail block, nothing to open", () => {
    expect(startsOpen("# Just a title\n", null, 390)).toBe(false);
  });

  test("an editor handed its note after it was made opens the log when it arrives", () => {
    const scope = globalThis as { window?: unknown };
    const had = scope.window;
    scope.window = { innerWidth: 390 };
    try {
      const empty = stateFor("");
      expect(empty.field(mailOpen)).toBe(false);
      const loaded = empty.update({ changes: { from: 0, insert: MAIL_ONLY } }).state;
      expect(loaded.field(mailOpen)).toBe(true);
      // Somebody folds it; new mail arriving keeps it folded.
      const folded = loaded.update({ effects: setMailOpen.of(false) }).state;
      const more = folded.update({ changes: { from: folded.doc.length, insert: "\n" } }).state;
      expect(more.field(mailOpen)).toBe(false);
    } finally {
      scope.window = had;
    }
  });
});

group("how a line reads (Dev2, 2026-12-16: formatting and position titles)", () => {
  test("the topic becomes a subject, and Markdown bots write is drawn, never read as HTML", () => {
    const { topic, blocks } = mailBody(
      "[topic: Brief reconciled] Reconciled `brief.md` today.\n\n- **Revision:** r-1\n- see https://example.com/a.\n\n1. one\n2. two\n\n<b>raw</b>",
    );
    expect(topic).toBe("Brief reconciled");
    expect(blocks.map((block) => block.kind)).toEqual(["p", "ul", "ol", "p"]);
    const first = blocks[0];
    expect(first.kind === "p" && first.lines[0]).toEqual([
      { kind: "text", text: "Reconciled " },
      { kind: "code", text: "brief.md" },
      { kind: "text", text: " today." },
    ]);
    const list = blocks[1];
    expect(list.kind === "ul" && list.items[0][0]).toEqual({ kind: "strong", text: "Revision:" });
    expect(list.kind === "ul" && list.items[1][1]).toEqual({ kind: "link", text: "https://example.com/a", href: "https://example.com/a" });
    const last = blocks[3];
    expect(last.kind === "p" && last.lines[0]).toEqual([{ kind: "text", text: "<b>raw</b>" }]);
    expect(mailBody("No topic here.").topic).toBeNull();
  });

  test("a position reads as its title from the note's front matter, else its id", () => {
    const doc = '---\npositions:\n  pos-4: "Design lead"\n  pos-20: Product lead\n---\n# Mail between Design lead and Product lead\n';
    const titles = positionTitles(doc);
    expect(recipientLabel("role:pos-4", titles)).toBe("Design lead");
    expect(recipientLabel("role:pos-20", titles)).toBe("Product lead");
    expect(recipientLabel("role:pos-7", titles)).toBe("pos-7");
    expect(recipientLabel("everyone", titles)).toBe("everyone");
    expect(positionTitles("# No front matter\n").size).toBe(0);
  });

  test("the sender reads as its own name, with its owner after", () => {
    expect(senderLabel("steve-jobs", "Steve Jobs · @lee")).toEqual({ name: "Steve Jobs", detail: "@lee" });
    expect(senderLabel("lead", "Claude")).toEqual({ name: "Claude", detail: null });
    expect(senderLabel("@nora", undefined)).toEqual({ name: "@nora", detail: null });
  });
});
