/**
 * The margin's comment card for screenshots (projects/doc-collaboration, part 1, `artboard-margin-*`):
 * `/e2e-fixture?screen=comment-card`. The real card (`popoverDom.ts` `buildCard`) in the editor's own comment
 * stylesheet, on a thread with a delegate's reply, and a mention list of people whose cards name a delegate, a bot,
 * and one person who can't open the note; above it, the note's icon row with the Subscribe bell on. Type `@` in the
 * box to see the list, `@Ada ` for the refusal. Web only; nothing is written anywhere.
 */

import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import { parseComments } from "@context/shared/src/comments.cjs";
import { FrameIconButton } from "../app/appFrame/controls";
import { buildCard, type CardModel } from "../console/files/comments/popoverDom";
import { commentStyles } from "../console/files/comments/styles";
import { popoverStyles } from "../console/files/comments/popoverStyles";
import { texInNoteHost, type Mentionable, type TexInNoteHost } from "../console/files/comments/tex/contract";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { comments, setActiveThread } from "../console/files/comments/extension";
import { commentSheet } from "../console/files/comments/sheet";
import { useColors } from "../design/theme";
import { fonts, space } from "../design/tokens";

const NOTE = [
  "Replies inside a thread are grouped. <!--c:fw12-->Following the whole doc is an explicit Subscribe.<!--/c:fw12-->",
  "",
  "```comments",
  'fw12 "Following the whole doc is an explicit Subscribe."',
  "- 2026-12-03T10:31:00Z @john: Should this default on for the doc owner?",
  "- 2026-12-03T10:40:00Z Billy for @sayo: Sayo's view: owners already get new threads, so no.",
  "```",
  "",
].join("\n");

const PEOPLE: Mentionable[] = [
  { handle: "@seyi", name: "Seyi", delegate: "Grok Bot" },
  { handle: "@sayo", name: "Sayo", delegate: "Billy" },
  { handle: "@shyohs-muse", name: "Shyoh's Muse", kind: "bot" },
  { handle: "@ada", name: "Ada", cantOpen: true },
];

const noop = () => null;

/** A phone: the note in the editor with the thread open in its bottom sheet (`sheet.ts`), the same list in it. */
function mountSheet(root: HTMLElement, style: HTMLStyleElement) {
  const host: TexInNoteHost = { run: async function* () {}, runs: async () => [], note: () => null, people: () => PEOPLE };
  const view = new EditorView({
    parent: root,
    state: EditorState.create({ doc: NOTE, extensions: [EditorView.lineWrapping, comments({ author: () => "@john" }), commentSheet({ placement: "viewport" }), texInNoteHost.of(host)] }),
  });
  view.dispatch({ effects: setActiveThread.of("fw12") });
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
    const thread = parseComments(NOTE).threads[0] ?? null;
    const model: CardModel = {
      draft: false,
      thread,
      prefill: "",
      viewer: "@john",
      editable: true,
      tex: false,
      people: PEOPLE,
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
