/** @jest-environment jsdom */
/**
 * Words typed since the app or a live room last heard from the editor are put into the text that arrives, and nobody
 * else's edit is undone for it (SUPA-455). The runs through the whole app are in `newNoteTypedAsItSyncs.test.ts`.
 */
import { describe, expect, test } from "@jest/globals";
import { Compartment, StateEffect } from "@codemirror/state";
import * as Y from "yjs";
import { mount, viewIn } from "./liveEditorMount/fixtures";
import { bindSharedDocument } from "../features/console/files/liveEditorWeb/sharedBinding";
import { withLateWords } from "../features/console/files/liveEditorWeb/lateWords";

const BASE = "# Trip\nold line\none two";

describe("the text that arrives, with the words typed since", () => {
  const late = (shown: string, incoming: string, own: string[], agreed?: string) => withLateWords({ shown, incoming, own, agreed })?.text ?? incoming;

  test("an older text of this editor's own gets what was typed after it", () => {
    expect(late(`${BASE} three`, BASE, [BASE, `${BASE} th`, `${BASE} three`])).toBe(`${BASE} three`);
  });
  test("somebody else's words are kept beside them", () => {
    expect(late(`${BASE} three`, `# Trip\ntheirs\nold line\none two`, [BASE], BASE)).toBe(`# Trip\ntheirs\nold line\none two three`);
  });
  test("typed at one place, both are kept, this person's first", () => {
    expect(late(`${BASE} mine`, `${BASE} theirs`, [BASE], BASE)).toBe(`${BASE} mine theirs`);
  });
  test("a deleted line does not come back, and one they deleted stays gone", () => {
    expect(late(`# Trip\none two`, `${BASE}\ntheirs`, [BASE], BASE)).toBe(`# Trip\none two\ntheirs`);
    expect(late(`${BASE} three`, `# Trip\none two`, [BASE], BASE)).toBe(`# Trip\none two three`);
  });
  test("its own words coming back from a room are not put in twice", () => {
    expect(late(`${BASE} three`, `# Trip\ntheirs\nold line\none two three`, [`${BASE} three`], BASE)).toBe(`# Trip\ntheirs\nold line\none two three`);
  });
  test("typed words that somebody else's new words happen to contain are kept", () => {
    expect(late("# Trip\ncall Sam", "# Trip\ncall mom, then ask Sam", ["# Trip\n"], "# Trip\n")).toMatch(/call Sam[\s\S]*call mom, then ask Sam|call mom, then ask Sam[\s\S]*call Sam/);
    expect(late(`${BASE} and`, `${BASE}\nbread and butter`, [BASE], BASE)).toBe(`${BASE} and\nbread and butter`);
  });
  test("a phone's body gets them under the front matter that arrives", () => {
    const front = "---\ncreated: 2026-12-25\n---\n\n";
    expect(late(`${BASE} three`, front + BASE, [BASE])).toBe(`${front}${BASE} three`);
  });
  test("with no common text known, both are kept and nothing is dropped", () => {
    expect(late("# Trip\nmine here", "# Trip\ntheirs there", ["# Trip\nmine"])).toBe("# Trip\nmine here\ntheirs there");
  });
  test("the caret stays after the words typed", () => {
    const kept = withLateWords({ shown: `${BASE} mine`, incoming: `# Trip\ntheirs\nold line\none two theirs`, own: [BASE], agreed: BASE })!;
    expect(kept.text.slice(0, kept.place(`${BASE} mine`.length))).toBe("# Trip\ntheirs\nold line\none two mine");
  });
});

describe("joining a live room", () => {
  function join(value: string, savedText: string, typed: (at: number) => { from: number; to?: number; insert: string }, room: string) {
    const m = mount({ value, editable: true, notePath: "inbox/trip.md" });
    const view = viewIn(m.container);
    const collab = new Compartment();
    view.dispatch({ effects: StateEffect.appendConfig.of(collab.of([])) });
    view.dispatch({ selection: { anchor: value.length }, userEvent: "select.pointer" });
    const change = typed(value.length);
    view.dispatch({ changes: change, selection: { anchor: change.from + change.insert.length }, userEvent: "input.type" });
    const doc = new Y.Doc();
    const text = doc.getText("note");
    text.insert(0, room);
    const sent: unknown[] = [];
    doc.on("update", (_update: Uint8Array, origin: unknown) => sent.push(origin));
    bindSharedDocument({
      view: { current: view }, collab: { current: collab }, bound: { current: null }, bindIfWaiting: { current: null },
      latestValue: { current: view.state.doc.toString() }, settledRef: { current: true },
      reported: { current: [value, view.state.doc.toString()] }, savedText: { current: savedText },
      presence: { shared: { doc, text } } as never,
    });
    const both = { room: text.toString(), shown: view.state.doc.toString(), caret: view.state.selection.main.head, sent: sent.length };
    m.unmount();
    return both;
  }

  test("somebody else's edit already in it is kept, and the late words are sent once", () => {
    const joined = join(BASE, BASE, (at) => ({ from: at, insert: " three" }), `# Trip\ntheirs\nold line\none two`);
    expect(joined).toEqual({ room: `# Trip\ntheirs\nold line\none two three`, shown: `# Trip\ntheirs\nold line\none two three`, caret: `# Trip\ntheirs\nold line\none two three`.length, sent: 1 });
  });
  test("a line just deleted here does not come back from it", () => {
    const joined = join(BASE, BASE, () => ({ from: 7, to: 16, insert: "" }), `${BASE} theirs`);
    expect(joined.shown).toBe("# Trip\none two theirs");
    expect(joined.room).toBe(joined.shown);
  });
  test("a room whose lines end the Windows way gains the late words and nothing else", () => {
    const room = BASE.replace(/\n/g, "\r\n");
    const joined = join(BASE, BASE, () => ({ from: 15, insert: " more" }), room);
    expect(joined.room).toBe(room.replace("old line", "old line more"));
  });
  test("words typed earlier and not saved yet go in too", () => {
    const joined = join(`${BASE} three`, BASE, (at) => ({ from: at, insert: " four" }), `${BASE}\ntheirs`);
    expect(joined.shown).toBe(`${BASE} three four\ntheirs`);
  });
});

describe("the app's text", () => {
  const start = () => {
    const m = mount({ value: BASE, editable: true, notePath: "inbox/trip.md" });
    const view = viewIn(m.container);
    view.dispatch({ selection: { anchor: BASE.length }, userEvent: "select.pointer" });
    const type = (insert: string) => {
      const at = view.state.selection.main.head;
      view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: "input.type" });
    };
    return { m, view, type, shown: () => view.state.doc.toString() };
  };
  test("a discarded draft is still replaced", () => {
    const { m, type, shown } = start();
    type(" three");
    m.update({ value: `${BASE} three` });
    m.update({ value: BASE });
    expect(shown()).toBe(BASE);
    m.unmount();
  });
  test("another note still replaces it, whatever was typed last", () => {
    const { m, type, shown } = start();
    type(" three");
    m.update({ value: "# Other\n", notePath: "inbox/other.md" });
    expect(shown()).toBe("# Other\n");
    m.unmount();
  });
  test("a letter typed as somebody else's words arrive is kept with them, and the app is told", () => {
    const { m, view, type, shown } = start();
    type("x");
    m.update({ value: `# Trip\ntheirs\nold line\none two` });
    const both = `# Trip\ntheirs\nold line\none twox`;
    expect(shown()).toBe(both);
    expect(view.state.selection.main.head).toBe(both.length);
    expect(m.changes.at(-1)).toBe(both);
    // The app draws the letter alone first, then both.
    m.update({ value: `${BASE}x` });
    m.update({ value: both });
    expect(shown()).toBe(both);
    m.unmount();
  });
});

describe("your own words already in what arrives, after somebody else's change (Torvalds's review of 8e97585b)", () => {
  const late = (shown: string, incoming: string) => withLateWords({ shown, incoming, own: ["# Trip\n"], agreed: "# Trip\n" })?.text ?? incoming;
  test("somebody added to the end of the line they are on", () => {
    expect(late("# Trip\ncall Sam", "# Trip\ncall Sam tomorrow")).toBe("# Trip\ncall Sam tomorrow");
  });
  test("somebody added a line just above them", () => {
    expect(late("# Trip\ncall Sam", "# Trip\nhi\ncall Sam")).toBe("# Trip\nhi\ncall Sam");
  });
});

describe("your own words already in what arrives, and the same line goes on after them (failures/data-integrity review of 76527ceb)", () => {
  const late = (shown: string, incoming: string, since: string) => withLateWords({ shown, incoming, own: ["# Trip\n"], agreed: since })?.text ?? incoming;
  test("a word typed mid-line, with somebody else's change later on that line", () => {
    expect(late("# Trip\ncall Sam today", "# Trip\ncall Sam today!", "# Trip\ncall today")).toBe("# Trip\ncall Sam today!");
  });
  test("typed words ending with a space, and somebody else's word right after them", () => {
    expect(late("# Trip\ncall Sam ", "# Trip\ncall Sam now", "# Trip\ncall ")).toBe("# Trip\ncall Sam now");
  });
  test("a typed word that is the start of somebody else's word is kept once, as their word", () => {
    expect(late("# Trip\ncall Sam", "# Trip\ncall Samantha", "# Trip\n")).toBe("# Trip\ncall Samantha");
    expect(late("# Trip\ncall Sam", "# Trip\ncall Samantha", "# Trip\ncall ")).toBe("# Trip\ncall Samantha");
  });
});

describe("your own words already in what arrives, and somebody else changed another part of the line (CTO and failures/data-integrity reviews of e5c247ba1)", () => {
  const late = (shown: string, incoming: string, since: string) => withLateWords({ shown, incoming, own: ["# Trip\n"], agreed: since })?.text ?? incoming;
  test("somebody changed an apostrophe earlier on the line", () => {
    expect(late("# Trip\nLet's go Sam", "# Trip\nLet’s go Sam", "# Trip\nLet's go")).toBe("# Trip\nLet’s go Sam");
  });
  test("somebody changed a letter earlier on the line, typed at the end", () => {
    expect(late("# Trip\ncall x Sam", "# Trip\ncall X Sam", "# Trip\ncall x")).toBe("# Trip\ncall X Sam");
  });
  test("somebody changed a letter earlier on the line, typed in the middle", () => {
    expect(late("# Trip\ncall x Sam today", "# Trip\ncall X Sam today", "# Trip\ncall x today")).toBe("# Trip\ncall X Sam today");
  });
  test("somebody continued a line typed as a new line", () => {
    expect(late("# Trip\ncall\n", "# Trip\ncall now\n", "# Trip\n")).toBe("# Trip\ncall now\n");
  });
  test("somebody put words before a word typed at the end of the line", () => {
    expect(late("# Trip\nhello world", "# Trip\nhello brave world", "# Trip\nhello")).toBe("# Trip\nhello brave world");
  });
  test("somebody deleted the tail and the space after a word typed mid-line", () => {
    expect(late("# Trip\ncall x Sam today", "# Trip\ncall x Sam", "# Trip\ncall x today")).toBe("# Trip\ncall x Sam");
  });
  test("somebody changed an earlier word on the line of a mid-line insert", () => {
    expect(late("# Trip\ncall Sam the office", "# Trip\nphone Sam the office", "# Trip\ncall the office")).toBe("# Trip\nphone Sam the office");
  });
  test("somebody changed an earlier word on the line of an end-of-line insert", () => {
    expect(late("# Trip\ncall the office Sam", "# Trip\nphone the office Sam", "# Trip\ncall the office")).toBe("# Trip\nphone the office Sam");
  });
  test("somebody put a word before a mid-line insert", () => {
    expect(late("# Trip\ncall Sam the office", "# Trip\ncall big Sam the office", "# Trip\ncall the office")).toBe("# Trip\ncall big Sam the office");
  });
  test("somebody deleted the tail after a mid-line insert, including its typed trailing space", () => {
    expect(late("# Trip\ncall Sam the office", "# Trip\ncall Sam", "# Trip\ncall the office")).toBe("# Trip\ncall Sam");
  });
  test("somebody changed the tail after a mid-line insert", () => {
    expect(late("# Trip\ncall Sam today", "# Trip\ncall Sam tomorrow", "# Trip\ncall today")).toBe("# Trip\ncall Sam tomorrow");
  });
  test("somebody changed an apostrophe and added to the end of the line", () => {
    expect(late("# Trip\nLet's go Sam", "# Trip\nLet’s go Sam!", "# Trip\nLet's go")).toBe("# Trip\nLet’s go Sam!");
  });
  test("somebody changed an earlier word and added to the end of the line", () => {
    expect(late("# Trip\ncall Sam the office", "# Trip\nphone Sam the office!", "# Trip\ncall the office")).toBe("# Trip\nphone Sam the office!");
  });
});

describe("a typed new line or several lines the room already holds, under a peer's edit on the line above (CTO review of 732e97f89)", () => {
  const late = (shown: string, incoming: string, since: string) => withLateWords({ shown, incoming, own: ["# Trip\n"], agreed: since })?.text ?? incoming;
  test("a peer continued the line before a typed new line", () => {
    expect(late("# Trip\nold\ncall", "# Trip\nolder\ncall", "# Trip\nold")).toBe("# Trip\nolder\ncall");
  });
  test("a peer continued the line before several typed new lines", () => {
    expect(late("# Trip\nold\ncall\nnow", "# Trip\nolder\ncall\nnow", "# Trip\nold")).toBe("# Trip\nolder\ncall\nnow");
  });
});

describe("binding a live room that already holds a typed new line under a peer's edit (CTO review of 732e97f89)", () => {
  function bind(roomText: string, mine: string, saved: string) {
    const m = mount({ value: mine, editable: true, notePath: "inbox/trip.md" });
    const view = viewIn(m.container);
    const collab = new Compartment();
    view.dispatch({ effects: StateEffect.appendConfig.of(collab.of([])) });
    const doc = new Y.Doc();
    const text = doc.getText("note");
    text.insert(0, roomText);
    bindSharedDocument({
      view: { current: view }, collab: { current: collab }, bound: { current: null }, bindIfWaiting: { current: null },
      latestValue: { current: mine }, settledRef: { current: true }, reported: { current: [mine] }, savedText: { current: saved },
      presence: { shared: { doc, text } } as never,
    });
    const both = { room: text.toString(), shown: view.state.doc.toString() };
    m.unmount();
    return both;
  }
  test("a peer continued the line before one typed new line", () => {
    expect(bind("# Trip\nolder\ncall", "# Trip\nold\ncall", "# Trip\nold")).toEqual({
      room: "# Trip\nolder\ncall",
      shown: "# Trip\nolder\ncall",
    });
  });
  test("a peer continued the line before two typed new lines", () => {
    expect(bind("# Trip\nolder\ncall\nnow", "# Trip\nold\ncall\nnow", "# Trip\nold")).toEqual({
      room: "# Trip\nolder\ncall\nnow",
      shown: "# Trip\nolder\ncall\nnow",
    });
  });
});

describe("a nearby line that only looks like the caret's line (CTO seat F1 review of ecf8d4ef5)", () => {
  const late = (shown: string, incoming: string, since: string) => withLateWords({ shown, incoming, own: [since], agreed: since })?.text ?? incoming;
  test("a line below a blank line ends with the same typed word", () => {
    expect(late("# Trip\n\npack done\nbook done\n", "# Trip!\n\npack\nbook done\n", "# Trip\n\npack\nbook done\n")).toBe(
      "# Trip!\n\npack done\nbook done\n",
    );
  });
  test("a peer types the same word on another line", () => {
    expect(late("# Trip\n\npack done\nbook\n", "# Trip!\n\npack\nbook done\n", "# Trip\n\npack\nbook\n")).toBe(
      "# Trip!\n\npack done\nbook done\n",
    );
  });
  test("a repeated line nearby already holds the same prefix and word", () => {
    expect(late("# Trip\n\npack done\npack\n", "# Trip!\n\npack\npack done\n", "# Trip\n\npack\npack\n")).toBe(
      "# Trip!\n\npack done\npack done\n",
    );
  });
});

describe("binding a live room with a nearby repeated line (CTO seat F1 review of ecf8d4ef5)", () => {
  function bind(roomText: string, mine: string, saved: string) {
    const m = mount({ value: mine, editable: true, notePath: "inbox/trip.md" });
    const view = viewIn(m.container);
    const collab = new Compartment();
    view.dispatch({ effects: StateEffect.appendConfig.of(collab.of([])) });
    const doc = new Y.Doc();
    const text = doc.getText("note");
    text.insert(0, roomText);
    bindSharedDocument({
      view: { current: view }, collab: { current: collab }, bound: { current: null }, bindIfWaiting: { current: null },
      latestValue: { current: mine }, settledRef: { current: true }, reported: { current: [mine] }, savedText: { current: saved },
      presence: { shared: { doc, text } } as never,
    });
    const both = { room: text.toString(), shown: view.state.doc.toString() };
    m.unmount();
    return both;
  }
  test("a typed word on one line is kept when the room's next line ends with the same word", () => {
    expect(bind("# Trip!\n\npack\nbook done\n", "# Trip\n\npack done\nbook done\n", "# Trip\n\npack\nbook done\n")).toEqual({
      room: "# Trip!\n\npack done\nbook done\n",
      shown: "# Trip!\n\npack done\nbook done\n",
    });
  });
  test("a typed word on the first of two repeated lines is kept when the room changed the second", () => {
    expect(bind("# Trip!\n\npack\npack done\n", "# Trip\n\npack done\npack\n", "# Trip\n\npack\npack\n")).toEqual({
      room: "# Trip!\n\npack done\npack done\n",
      shown: "# Trip!\n\npack done\npack done\n",
    });
  });
});
