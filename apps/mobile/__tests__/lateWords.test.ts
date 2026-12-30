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
import { heldSince, withLateWords } from "../features/console/files/liveEditorWeb/lateWords";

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

describe("seeded randomized property tests for the late-words delta merge (SUPA-455)", () => {
  function rng(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const wordsOf = (text: string): string[] => text.match(/[A-Za-z0-9]+/g) ?? [];
  const countOf = (text: string, word: string): number => wordsOf(text).filter((w) => w === word).length;
  const WORDS = ["alpha", "beta", "gamma", "delta", "pack", "book", "done", "old", "call", "the", "office"];

  function safeBoundaries(text: string): number[] {
    const out = new Set<number>([0, text.length]);
    for (const m of text.matchAll(/\S+/g)) {
      if (m.index !== undefined) {
        out.add(m.index);
        out.add(m.index + m[0].length);
      }
    }
    for (const m of text.matchAll(/\n/g)) if (m.index !== undefined) out.add(m.index + 1);
    return [...out].sort((a, b) => a - b);
  }

  function buildCase(seed: number) {
    const rand = rng(seed);
    const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
    const lineCount = 3 + Math.floor(rand() * 5);
    const lines: string[] = [];
    for (let i = 0; i < lineCount; i += 1) {
      if (i > 0 && rand() < 0.25) lines.push(lines[Math.floor(rand() * lines.length)]!);
      else if (rand() < 0.2) lines.push("");
      else {
        const n = 1 + Math.floor(rand() * 4);
        lines.push(Array.from({ length: n }, () => pick(WORDS)).join(" "));
      }
    }
    const sep = rand() < 0.2 ? "\r\n" : "\n";
    const base = lines.join(sep) + (rand() < 0.7 ? sep : "");
    const typedKind = pick(["word", "word", "newline-word", "multi-line", "whitespace"]);
    const tok = (k: number) => `ty${seed}w${k}`;
    let typed = "";
    if (typedKind === "word") typed = ` ${tok(1)} `;
    else if (typedKind === "newline-word") typed = `\n${tok(1)}\n`;
    else if (typedKind === "multi-line") typed = `\n${tok(1)}\n${tok(2)}\n`;
    else typed = pick(["   ", "\n\n", " \n "]);
    const bounds = safeBoundaries(base);
    const typedAt = pick(bounds);
    const shown = base.slice(0, typedAt) + typed + base.slice(typedAt);
    const peerKind = pick(["insert", "replace", "delete-line", "append", "blank-line"]);
    const ptok = `pe${seed}p1`;
    let incoming = base;
    if (peerKind === "insert") {
      const near = bounds.filter((b) => Math.abs(b - typedAt) <= 6);
      const at = near.length && rand() < 0.7 ? pick(near) : pick(bounds);
      incoming = base.slice(0, at) + ` ${ptok} ` + base.slice(at);
    } else if (peerKind === "replace") {
      const matches = [...base.matchAll(/[A-Za-z0-9]+/g)];
      const m = matches.length ? pick(matches) : null;
      if (m && m.index !== undefined) incoming = base.slice(0, m.index) + ptok + base.slice(m.index + m[0].length);
      else incoming = base + ` ${ptok}`;
    } else if (peerKind === "delete-line") {
      const at = base.indexOf(sep);
      incoming = at === -1 ? base + ` ${ptok}` : sep + base.slice(at + sep.length);
    } else if (peerKind === "append") {
      incoming = `${base}${base.endsWith(sep) ? "" : sep}${ptok}${sep}`;
    } else {
      const at = pick(bounds);
      incoming = base.slice(0, at) + sep + sep + base.slice(at);
    }
    if (incoming === base) incoming = `${base} ${ptok}`;
    return { base, shown, incoming, typed, ptok, anchor: typedAt };
  }

  test("each typed word appears once and the arriving peer text is kept in order", () => {
    // Seeds beyond the first 120 include 200, 1847 and 2660, which failed before the check 5 fixes.
    for (let seed = 1; seed <= 3000; seed += 1) {
      const { base, shown, incoming, typed, ptok } = buildCase(seed);
      const answered = withLateWords({ shown, incoming, own: [base], agreed: base });
      const result = answered?.text ?? incoming;
      const typedWords = wordsOf(typed);
      for (const w of typedWords) expect({ seed, w, n: countOf(result, w) }).toEqual({ seed, w, n: 1 });
      expect({ seed, got: wordsOf(result).filter((w) => !typedWords.includes(w)) }).toEqual({ seed, got: wordsOf(incoming) });
      expect({ seed, peer: countOf(result, ptok) }).toEqual({ seed, peer: countOf(incoming, ptok) });
    }
  });

  test("with no known common text both versions are kept and no typed word is dropped", () => {
    for (let seed = 201; seed <= 230; seed += 1) {
      const { shown, incoming, typed, ptok } = buildCase(seed);
      const answered = withLateWords({ shown, incoming, own: [] });
      const result = answered?.text ?? incoming;
      for (const w of wordsOf(typed)) expect(countOf(result, w)).toBe(1);
      for (const w of new Set(wordsOf(incoming))) expect({ seed, w, n: countOf(result, w) > 0 }).toEqual({ seed, w, n: true });
      if (countOf(incoming, ptok) > 0) expect(countOf(result, ptok)).toBeGreaterThanOrEqual(1);
    }
  });

  test("binding a live room keeps each typed word once and every arriving word in order", () => {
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
    const seeds = [...Array.from({ length: 60 }, (_, i) => 301 + i), 200, 1847, 2660];
    for (const seed of seeds) {
      const { base, shown, incoming, typed } = buildCase(seed);
      const joined = bind(incoming, shown, base);
      const typedWords = wordsOf(typed);
      for (const w of typedWords) expect({ seed, w, n: countOf(joined.room, w) }).toEqual({ seed, w, n: 1 });
      expect({ seed, result: wordsOf(joined.room).filter((w) => !typedWords.includes(w)) }).toEqual({ seed, result: wordsOf(incoming) });
      expect({ seed, shownRoom: joined.shown.replace(/\r\n/g, "\n") }).toEqual({ seed, shownRoom: joined.room.replace(/\r\n/g, "\n") });
    }
  });
});

describe("adversarial cases for the deterministic delta rule (SUPA-455)", () => {
  const wordsOf = (text: string): string[] => text.match(/[A-Za-z0-9]+/g) ?? [];
  const countOf = (text: string, word: string): number => wordsOf(text).filter((w) => w === word).length;
  function check(shown: string, incoming: string, typedWords: string[], base?: string) {
    const answered = withLateWords({ shown, incoming, own: [base ?? ""], ...(base === undefined ? {} : { agreed: base }) });
    const result = answered?.text ?? incoming;
    for (const w of typedWords) expect({ w, n: countOf(result, w) }).toEqual({ w, n: 1 });
    expect({ got: wordsOf(result).filter((w) => !typedWords.includes(w)) }).toEqual({
      got: wordsOf(incoming).filter((w) => !typedWords.includes(w)),
    });
    return result;
  }

  test("blank-line neighbour and the same word elsewhere do not swallow a typed word", () => {
    const base = "# Trip\n\npack\nbook done\n";
    expect(check("# Trip\n\npack tydone\nbook done\n", "# Trip!\n\npack\nbook done\n", ["tydone"], base)).toBe(
      "# Trip!\n\npack tydone\nbook done\n",
    );
  });

  test("repeated identical lines and a peer's edit on one line", () => {
    const base = "pack\npack\n";
    expect(check("pack typack\npack\n", "pack\npack other\n", ["typack"], base)).toBe("pack typack\npack other\n");
  });

  test("peer edits before, on and after the caret lock", () => {
    const base = "# Trip\ncall old office\n";
    const shown = "# Trip\ncall tylock old office\n";
    expect(check(shown, "# Trip\ncalled tylock old office\n", ["tylock"], base)).toBe("# Trip\ncalled tylock old office\n");
    expect(check(shown, shown, ["tylock"], base)).toBe(shown);
    expect(check(shown, "# Trip\ncall tylock old office team\n", ["tylock"], base)).toBe("# Trip\ncall tylock old office team\n");
  });

  test("multi-line insert over a peer's edited line above", () => {
    const base = "# Trip\nold\n";
    expect(check("# Trip\nold\ntym1\ntym2\n", "# Trip\nolder\ntym1\ntym2\n", ["tym1", "tym2"], base)).toBe(
      "# Trip\nolder\ntym1\ntym2\n",
    );
  });

  test("CRLF arrives and the typed word is kept once", () => {
    const base = "# Trip\r\none two\r\n";
    expect(check("# Trip\r\none two tycrlf\r\n", "# Trip\r\none two\r\npeer\r\n", ["tycrlf"], base)).toBe(
      "# Trip\none two tycrlf\npeer\n",
    );
    const already = check("# Trip\r\none two tycrlf\r\n", "# Trip\r\none two tycrlf\r\npeer\r\n", ["tycrlf"], base);
    expect(wordsOf(already)).toEqual(["Trip", "one", "two", "tycrlf", "peer"]);
  });

  test("whitespace-only insert adds no word and loses no peer word", () => {
    const base = "# Trip\none two";
    const result = check("# Trip\none   two", "# Trip\none two\npeer", [], base);
    expect(wordsOf(result)).toEqual(["Trip", "one", "two", "peer"]);
  });
});


describe("CTO-seat typing-review check 5 F1: replacements and whitespace tokens keep their paired delete (SUPA-455)", () => {
  const late = (shown: string, incoming: string, since: string) => withLateWords({ shown, incoming, own: [since], agreed: since })?.text ?? incoming;

  test("mid-word typing already in the room keeps every peer letter and line", () => {
    const since = "beta pack\n";
    const shown = "beta pxack\n";
    expect(late(shown, "beta pxack\npe63\n", since)).toBe("beta pxack\npe63\n");
    expect(late(shown, "beta pxack\npack\n", since)).toBe("beta pxack\npack\n");
    expect(late(shown, "beta pxack\ntoday\n", since)).toBe("beta pxack\ntoday\n");
    expect(late(shown, "beta pack\npe63\n", since)).toBe("beta pxack\npe63\n");
  });

  test("a letter typed at the end of a word is not dropped when the room already has it", () => {
    expect(late("call Samm", "please call Samm", "call Sam")).toBe("please call Samm");
  });

  test("a leading space, tab or spaces on a typed new line keeps the line breaks", () => {
    for (const ws of [" ", "\t", "  "]) {
      const shown = `hello\n${ws}world`;
      expect(late(shown, `hello\n${ws}world\npeer\n`, "hello\n")).toBe(`hello\n${ws}world\npeer\n`);
      expect(late(shown, `hello\n${ws}world and more\npeer\n`, "hello\n")).toBe(`hello\n${ws}world and more\npeer\n`);
    }
  });

  test("binding a live room with a typed replacement or new line keeps the room text whole", () => {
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
    expect(bind("beta pxack\npe63\n", "beta pxack\n", "beta pack\n")).toEqual({
      room: "beta pxack\npe63\n",
      shown: "beta pxack\npe63\n",
    });
    expect(bind("hello\n world\npeer\n", "hello\n world", "hello\n")).toEqual({
      room: "hello\n world\npeer\n",
      shown: "hello\n world\npeer\n",
    });
  });
});

describe("CTO-seat typing-review check 5 F2: a typed paste over WORD_LIMIT is not duplicated (SUPA-455)", () => {
  const since = `${Array.from({ length: 20 }, (_, i) => `w${i}`).join(" ")}\n`;
  const paste = `${Array.from({ length: 520 }, (_, i) => `t${i}`).join(" ")}\n`;
  const shown = since + paste;
  const late = (incoming: string) => withLateWords({ shown, incoming, own: [since], agreed: since })?.text ?? incoming;
  const countOf = (text: string, word: string): number => (text.match(new RegExp(`\\b${word}\\b`, "g")) ?? []).length;

  test("peer prepends to the room that already holds the whole paste, and every word stays once", () => {
    const incoming = "PEER " + shown;
    const result = late(incoming);
    expect(result).toBe(incoming);
    expect(result.length).toBe(incoming.length);
    expect(countOf(result, "t260")).toBe(1);
  });

  test("peer appends, prepends and appends, or changes a word before the paste", () => {
    for (const incoming of [
      `${shown} PEER\n`,
      `PEER ${shown} TAIL\n`,
      `PEER ${since.replace("w0", "w0X")}${paste}`,
      `${since.replace("w0", "w0X")}${paste}`,
    ]) {
      const result = late(incoming);
      expect(result).toBe(incoming);
      expect(countOf(result, "t0")).toBe(1);
      expect(countOf(result, "t519")).toBe(1);
      expect(countOf(result, "t260")).toBe(1);
    }
  });

  test.each([0, 260, 519])("a peer edits word %i in the paste before the room joins", (index) => {
    const incoming = shown.replace(new RegExp(`\\bt${index}\\b`), `t${index}X`);
    expect(late(incoming)).toBe(incoming);
  });

  test("a different replacement inside a paste preserves both variants without replaying the block", () => {
    const incoming = shown.replace("t260", "different");
    expect(late(incoming)).toBe(shown.replace("t260", "t260 different"));
  });

  test.each(["PEER " + shown, shown.replace("t260", "t260X")])("binding a room with a paste and a peer edit keeps it once", (incoming) => {
    const m = mount({ value: shown, editable: true, notePath: "inbox/trip.md" });
    const view = viewIn(m.container);
    const collab = new Compartment();
    view.dispatch({ effects: StateEffect.appendConfig.of(collab.of([])) });
    const doc = new Y.Doc();
    const text = doc.getText("note");
    text.insert(0, incoming);
    bindSharedDocument({
      view: { current: view }, collab: { current: collab }, bound: { current: null }, bindIfWaiting: { current: null },
      latestValue: { current: shown }, settledRef: { current: true }, reported: { current: [shown] }, savedText: { current: since },
      presence: { shared: { doc, text } } as never,
    });
    expect(text.toString()).toBe(incoming);
    expect(view.state.doc.toString()).toBe(incoming);
    m.unmount();
  });
});

describe("seeded property tests with replacements, whitespace tokens and pastes, exercising heldSince (SUPA-455)", () => {
  function rng(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const wordsOf = (text: string): string[] => text.match(/[A-Za-z0-9]+/g) ?? [];
  const countOf = (text: string, word: string): number => wordsOf(text).filter((w) => w === word).length;
  const WORDS = ["alpha", "beta", "gamma", "delta", "pack", "book", "done", "old", "call", "the", "office"];

  function buildCase(seed: number) {
    const rand = rng(seed * 7919 + 13);
    const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
    const victim = `vic${seed}`;
    const lines = [
      `${Array.from({ length: 2 + Math.floor(rand() * 2) }, () => pick(WORDS)).join(" ")} ${victim} ${pick(WORDS)}`,
      Array.from({ length: 2 + Math.floor(rand() * 3) }, () => pick(WORDS)).join(" "),
    ];
    if (rand() < 0.5) lines.push("");
    const sep = rand() < 0.2 ? "\r\n" : "\n";
    const base = lines.join(sep) + (rand() < 0.8 ? sep : "");
    const typedKind = seed % 12 === 0 ? "large-paste" : pick(["midword", "replace", "whitespace-leading", "whitespace-change"]);
    const tok = (k: number) => `ty${seed}e${k}`;
    let shown = base;
    let typedNew: string[] = [];
    let oldVictim: string | null = null;
    if (typedKind === "midword") {
      const newVictim = `v${tok(1)}i${victim}t`;
      shown = base.replace(victim, newVictim);
      typedNew = [newVictim];
      oldVictim = victim;
    } else if (typedKind === "replace") {
      const newVictim = `w${tok(1)}`;
      shown = base.replace(victim, newVictim);
      typedNew = [newVictim];
      oldVictim = victim;
    } else if (typedKind === "whitespace-leading") {
      const ws = pick([" ", "\t", "  ", "\n ", "\n\t"]);
      const head = base.indexOf(victim);
      const atWord = base.slice(0, head).lastIndexOf(" ") + 1;
      shown = base.slice(0, atWord) + `${tok(1)}${ws}` + base.slice(atWord);
      typedNew = [tok(1)];
    } else if (typedKind === "whitespace-change") {
      const ws = pick(["\t", "  ", "\n"]);
      const pos = base.indexOf(victim);
      let wsStart = pos;
      while (wsStart > 0 && /\s/.test(base[wsStart - 1]!)) wsStart -= 1;
      shown = base.slice(0, wsStart) + ws + tok(1) + " " + base.slice(pos);
      typedNew = [tok(1)];
    } else {
      const pasteWords = Array.from({ length: 515 }, (_, i) => `lt${seed}w${i}`);
      shown = base + (base.endsWith(sep) ? "" : sep) + pasteWords.join(" ") + "\n";
      typedNew = pasteWords;
    }
    const ptok = `pe${seed}p1`;
    const peerKind = pick(["echo-prepend", "echo-append", "echo-line", "disjoint-append"]);
    let incoming = base;
    if (peerKind === "echo-prepend") incoming = `pe${seed}p0 ` + shown;
    else if (peerKind === "echo-append") incoming = shown + (shown.endsWith(sep) ? "" : sep) + `${ptok}${sep}`;
    else if (peerKind === "echo-line") incoming = `${ptok}${sep}${shown}`;
    else incoming = `${base}${base.endsWith(sep) ? "" : sep}${ptok}${sep}`;
    return { base, shown, incoming, typedKind, typedNew, oldVictim, ptok, peerKind };
  }

  test("replacements, whitespace-token changes and pastes keep typed words once, keep peer words in order, and exercise the hold path", () => {
    const heldByKind: Record<string, number> = {};
    const kinds = ["midword", "replace", "whitespace-leading", "whitespace-change", "large-paste"];
    for (let seed = 1; seed <= 60; seed += 1) {
      const c = buildCase(seed);
      const held = heldSince(c.base, c.shown, c.incoming);
      if (held !== c.base) heldByKind[c.typedKind] = (heldByKind[c.typedKind] ?? 0) + 1;
      const answered = withLateWords({ shown: c.shown, incoming: c.incoming, own: [c.base], agreed: c.base });
      const result = answered?.text ?? c.incoming;
      const checked = c.typedKind === "large-paste" ? [c.typedNew[0]!, c.typedNew.at(-1)!] : c.typedNew;
      for (const w of checked) expect({ seed, w, n: countOf(result, w) }).toEqual({ seed, w, n: 1 });
      if (c.peerKind !== "disjoint-append") {
        expect({ seed, kind: c.typedKind, peer: c.peerKind, words: wordsOf(result) }).toEqual({
          seed,
          kind: c.typedKind,
          peer: c.peerKind,
          words: wordsOf(c.incoming),
        });
      } else {
        expect({ seed, peer: countOf(result, c.ptok) }).toEqual({ seed, peer: 1 });
        if (c.oldVictim) expect({ seed, old: countOf(result, c.oldVictim) }).toEqual({ seed, old: 0 });
        expect({
          seed,
          words: wordsOf(result).filter((w) => !c.typedNew.includes(w) && w !== c.ptok),
        }).toEqual({
          seed,
          words: wordsOf(c.incoming).filter((w) => w !== c.oldVictim && w !== c.ptok),
        });
      }
    }
    for (const kind of kinds) expect(heldByKind[kind] ?? 0).toBeGreaterThan(0);
  });
});

describe("edits to words already handed to the room", () => {
  test.each([
    ["# Trip\n", "# Trip\none two", "# Trip\none 2 two"],
    ["beta pack\n", "beta pxack\n", "beta pXack\npe63\n"],
    ["call old office\n", "call new office\n", "call newer office\n"],
  ])("an arriving edit of %s is not repeated", (agreed, shown, incoming) => {
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text ?? incoming).toBe(incoming);
  });

  test.each(["one 2 two.", "one 2 two!", "one XX two\n", "one 2 3 two", "one 2 two and three", "one 2 two\nnext"])(
    "a continuation of a shared phrase stays once in %j", (room) => {
      const agreed = "# Trip\n";
      const incoming = agreed + room;
      expect(withLateWords({ agreed, shown: agreed + "one two", incoming, own: [agreed] })?.text ?? incoming).toBe(incoming);
    },
  );

  test("similar independent phrases keep both amounts", () => {
    const agreed = "# Trip\n";
    const incoming = agreed + "payment 10 dollars";
    const shown = agreed + "pay 1 dollar";
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text).toBe(shown + " payment 10 dollars");
  });

  test("conflicting replacements keep both words distinct", () => {
    const agreed = "call old office\n";
    const incoming = "call big office\n";
    const shown = "call new office\n";
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text).toBe("call new big office\n");
  });

  test("concurrent changes to different parts of a word both survive", () => {
    const agreed = "call old office\n";
    const incoming = "call older office\n";
    const shown = "call new office\n";
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text).toBe("call newer office\n");
  });
});
