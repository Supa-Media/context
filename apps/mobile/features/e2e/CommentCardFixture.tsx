/**
 * The margin's comment card for screenshots (projects/doc-collaboration, part 1, `artboard-margin-*`):
 * `/e2e-fixture?screen=comment-card`. The real card (`popoverDom.ts` `buildCard`) in the editor's own comment
 * stylesheet, on a thread with a delegate's reply, and a mention list of people whose cards name a delegate, a bot,
 * and one person who can't open the note; above it, the note's icon row with the Subscribe bell on. Type `@` in the
 * box to see the list, `@Ada ` for the refusal, `@steve` for a name nobody here has. Web only; nothing is written anywhere.
 * `&waits=` draws a thread by who owes what (SUPA-493): `you`, `them`, `answered`, `accept`, or `draft`, a new comment.
 */

import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import { parseComments } from "@context/shared/src/comments.cjs";
import { FrameIconButton } from "../app/appFrame/controls";
import { mentionCast } from "../console/files/comments/mentionMenu";
import { buildCard, type CardModel } from "../console/files/comments/popoverDom";
import { commentStyles } from "../console/files/comments/styles";
import { popoverStyles } from "../console/files/comments/popoverStyles";
import { texInNoteHost, type Mentionable, type TexInNoteHost } from "../console/files/comments/tex/contract";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { askLine, mayResolve } from "../console/files/comments/askState";
import { comments, setActiveThread, setDraft } from "../console/files/comments/extension";
import { commentSheet } from "../console/files/comments/sheet";
import { useColors } from "../design/theme";
import { fonts, space } from "../design/tokens";

const NOTE = [
  "Replies inside a thread are grouped. <!--c:fw12-->Following the whole doc is an explicit Subscribe.<!--/c:fw12-->",
  "",
  "```comments",
  'fw12 "Following the whole doc is an explicit Subscribe."',
  "- 2026-12-03T10:31:00Z @jon: Should this default on for the doc owner?",
  "- 2026-12-03T10:40:00Z Billy for @grace: Grace's view: owners already get new threads, so no.",
  "```",
  "",
].join("\n");

const PEOPLE: Mentionable[] = [
  { handle: "@ada", name: "Ada", delegate: "Grok Bot" },
  { handle: "@grace", name: "Grace", delegate: "Billy" },
  { handle: "@lins-muse", name: "Lin's Muse", kind: "bot" },
  { handle: "@ada", name: "Ada", cantOpen: true },
];

const ASKED = "- 2026-12-27T09:00:00Z @jon: @grace should this default on for the doc owner?";
const ANSWERED = "- 2026-12-27T09:20:00Z @grace: No, owners already get new threads.";
const WAITS: Readonly<Record<string, { lines: readonly string[]; viewer: string }>> = {
  you: { lines: [ASKED], viewer: "@grace" },
  them: { lines: [ASKED], viewer: "@jon" },
  answered: { lines: [ASKED, ANSWERED], viewer: "@jon" },
  accept: { lines: [ASKED, ANSWERED], viewer: "@grace" },
  draft: { lines: [ASKED], viewer: "@jon" },
};
const waitsNow = () => new URLSearchParams(window.location.search).get("waits") ?? "";
const noteOf = (waits: string) => (WAITS[waits] === undefined ? NOTE : NOTE.replace(/- 2026[\s\S]*?(?=\n```)/, WAITS[waits]!.lines.join("\n")));

/** The gateway's part, pretended: the list is whole, and a tag nobody in it has reaches nobody. */
const REACH: Pick<TexInNoteHost, "peopleKnown" | "unreached"> = {
  peopleKnown: () => true,
  unreached: async (names) => new Set(names.filter((name) => !PEOPLE.some((each) => each.handle === `@${name}`))),
};
const HOST: TexInNoteHost = { run: async function* () {}, runs: async () => [], note: () => null, people: () => PEOPLE, ...REACH };

const noop = () => null;

/** A phone: the note in the editor with the thread open in its bottom sheet (`sheet.ts`), the same list in it. */
function mountSheet(root: HTMLElement, style: HTMLStyleElement) {
  const waits = waitsNow();
  const doc = noteOf(waits);
  const view = new EditorView({
    parent: root,
    state: EditorState.create({ doc, extensions: [EditorView.lineWrapping, comments({ author: () => WAITS[waits]?.viewer ?? "@jon" }), commentSheet({ placement: "viewport" }), texInNoteHost.of(HOST)] }),
  });
  view.dispatch({ effects: waits === "draft" ? setDraft.of({ from: 0, to: 7 }) : setActiveThread.of("fw12") });
  return () => {
    view.destroy();
    style.remove();
  };
}

export function CommentCardFixture() {
  const colors = useColors();
  const host = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const root = host.current as unknown as HTMLElement | null;
    if (root === null) return;
    const style = document.createElement("style");
    style.textContent = `${commentStyles(colors, fonts.body)}\n${popoverStyles(colors, fonts.body)}`;
    document.head.append(style);
    if (window.innerWidth < 600) return mountSheet(root, style);
    const waits = waitsNow();
    const viewer = WAITS[waits]?.viewer ?? "@jon";
    const thread = waits === "draft" ? null : (parseComments(noteOf(waits)).threads[0] ?? null);
    const model: CardModel = {
      draft: thread === null,
      thread,
      prefill: "",
      viewer,
      ask: thread && askLine(thread, viewer),
      mayResolve: thread === null || mayResolve(thread, viewer, false),
      asks: true,
      editable: true,
      tex: false,
      people: PEOPLE,
      cast: mentionCast(HOST),
      run: null,
      texStates: (thread?.events ?? []).map(() => null),
      deletable: (thread?.events ?? []).map(() => false),
    };
    const card = buildCard(model, { send: noop, close: () => {}, resolve: noop, keep: noop, undo: noop, remove: noop });
    card.root.style.position = "relative";
    card.root.dataset.testid = "comment-card";
    root.append(card.root);
    return () => {
      card.root.remove();
      style.remove();
    };
  }, [colors]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.ground, padding: space.x4, gap: space.x4 }}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.x1 }} testID="comment-card-icons">
        <FrameIconButton icon="eye" label="Read" onPress={() => {}} />
        <FrameIconButton icon="bellOn" label="Subscribed to comments" on onPress={() => {}} />
        <FrameIconButton icon="bell" label="Subscribe to comments" onPress={() => {}} />
        <FrameIconButton icon="copy" label="Copy text" onPress={() => {}} />
      </View>
      <View ref={host} style={{ maxWidth: 420, width: "100%", alignSelf: "flex-end" }} />
    </View>
  );
}
