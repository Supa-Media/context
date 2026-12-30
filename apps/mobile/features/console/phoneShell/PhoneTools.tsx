import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { useKeyboardRoom } from "../../design/keyboardRoom";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { TexChatTab } from "../../tex/chat/TexChatTabEntry";
import { ChatOnPage } from "../../tex/chat/chatPage";
import { useEditorReach } from "../files/editorReach";
import { noteWriter } from "../files/noteWriter";
import { capabilitiesForRole } from "../capabilities";
import { useNoteBarPresence } from "../presence/noteBarPresence";
import type { ConsoleData } from "../types";
import { openThreads, withEvent } from "./noteThreads";
import { PhoneComments } from "./PhoneComments";
import type { ToolsPane } from "./PhoneShellContext";

/** Questions ready to ask about the note on screen. */
const ASKS = [
  { label: "Summarize", ask: "Summarize this note" },
  { label: "What is left to do?", ask: "What is left to do in this note?" },
  { label: "Draft an update", ask: "Draft a short update on this note" },
] as const;

/** Beside an open note, one swipe left: Tex, who can see the note, and the note's comments. */
export function PhoneTools({
  data,
  open,
  pane,
  onPane,
  wanted,
  tex,
  author,
}: {
  data: ConsoleData;
  open: boolean;
  pane: ToolsPane;
  onPane: (pane: ToolsPane) => void;
  /** The comment whose words were pressed in the note. */
  wanted: string | null;
  /** The person's chat with Tex; `null` where they have none, and the drawer is then the comments alone. */
  tex: Omit<ComponentProps<typeof TexChatTab>, "active" | "aboveBox" | "placeholder" | "empty"> | null;
  /** Whose name a comment is signed with; `null` for somebody who cannot comment. */
  author: string | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const root = useRef<View>(null);
  const keyboard = useKeyboardRoom(root);
  // Fetched and connected when the drawer is first opened, then kept.
  const [met, setMet] = useState(false);
  useEffect(() => {
    if (open && pane === "tex") setMet(true);
  }, [open, pane]);
  const path = data.files.editor.path;
  const [askedOn, setAskedOn] = useState<string | null>(null);

  const presence = useNoteBarPresence() ?? undefined;
  const reach = useEditorReach();
  const text = presence?.collaboration?.text ?? data.files.editor.draft;
  const threads = useMemo(() => openThreads(text), [text]);
  const write = author === null ? undefined : noteWriter(data.files, presence);
  const reply = write === undefined ? undefined : (thread: string, body: string) => (reach === null ? write((now) => withEvent(now, thread, author!, body)) : reach.reply(thread, body));
  const resolve = write === undefined ? undefined : (thread: string) => (reach === null ? write((now) => withEvent(now, thread, author!, null)) : reach.resolve(thread));

  const moderator = capabilitiesForRole(data.contexts.find((each) => each.id === data.selectedContextId)?.role).isOwner;

  const shown: ToolsPane = tex === null ? "comments" : pane;
  const options = [
    ...(tex === null ? [] : [{ value: "tex" as const, label: "Tex" }]),
    { value: "comments" as const, label: "Comments", count: threads.length === 0 ? null : threads.length },
  ];
  return (
    <View ref={root} style={[styles.root, { paddingTop: insets.top + space.x1, paddingBottom: Math.max(insets.bottom, keyboard, space.x2) }]}>
      <ViewSwitch options={options} value={shown} onChange={onPane} label="Beside this note" minOptionHeight={layout.minTouchTarget} minOptionWidth={layout.minTouchTarget} labelSize={touchType.ui} style={styles.head} testID="phone-tools-pane" />
      {tex === null || !met ? null : (
        <View style={shown === "tex" ? styles.pane : styles.away}>
          <ChatOnPage.Provider value>
            <TexChatTab
              {...tex}
              active={open && shown === "tex"}
              placeholder="Ask about this note"
              empty={
                <View style={styles.empty} testID="phone-tex-empty">
                  <Icon name="sparkle" size={layout.minTouchTarget / 2} color={styles.emptyMark.color} />
                  <Text style={styles.emptyWords}>Ask about this note</Text>
                </View>
              }
              aboveBox={(send) =>
                askedOn === path ? null : (
                  <View style={styles.asks}>
                    {ASKS.map(({ label, ask }) => (
                      <Pressable
                        key={label}
                        onPress={() => {
                          setAskedOn(path);
                          send(ask);
                        }}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.ask, pressed && styles.pressed]}
                      >
                        <Text style={styles.askWords}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                )
              }
            />
          </ChatOnPage.Provider>
        </View>
      )}
      {shown === "comments" ? <PhoneComments threads={threads} wanted={wanted} me={author} moderator={moderator} onReply={reply} onResolve={resolve} /> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1 },
    head: { paddingHorizontal: space.x4 },
    pane: { flex: 1, minHeight: 0 },
    away: { display: "none" },
    asks: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, paddingHorizontal: space.x4, paddingVertical: space.x2 },
    ask: { minHeight: layout.minTouchTarget, justifyContent: "center", paddingHorizontal: space.x4, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.surface },
    pressed: { backgroundColor: colors.chipFill },
    empty: { alignItems: "center", gap: space.x2 },
    emptyMark: { color: colors.accentText },
    emptyWords: { fontFamily: fonts.reading, fontSize: touchType.h3, color: colors.text },
    askWords: { fontFamily: fonts.body, fontSize: layout.phoneChip, color: colors.text },
  });
