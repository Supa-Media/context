import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { FrameFillsParent } from "../../app/appFrame/fillParent";
import { Icon } from "../../design/components/Icon";
import { viewportHeight } from "../../design/css";
import { dismissKeyboard } from "../../design/keyboardSticky";
import { takeThreads } from "../files/editorReach";
import type { MailRoute } from "../mailPage/MailRouteContext";
import { useNewMail } from "../mailPage/useNewMail";
import type { ConsoleData } from "../types";
import { entryAt } from "../files/tree";
import { DragTrack } from "./DragTrack";
import { NoteLineProvider, noteLine } from "./noteLine";
import { PhoneFiles } from "./PhoneFiles";
import { PhoneShellProvider } from "./PhoneShellContext";
import { PhoneTabBar, type NewKey, type PhoneTab } from "./PhoneTabBar";
import { PhoneTools } from "./PhoneToolsEntry";
import { PhoneYou } from "./PhoneYou";
import { useHardwareBack } from "./useHardwareBack";
import type { PhoneShellState } from "./usePhoneShellState";

/**
 * THE PHONE, AS THREE LISTS AND TWO DRAWERS (the mock Dev2 approved on 2026-12-24).
 *
 * Notes, Mail and You each have a list, and a bar under them moves between the three. Everything opened from a list
 * takes the whole screen. The files are a swipe right of Notes and of an open note; Tex and the comments are a swipe
 * left of an open note. It goes around the console's own frame, which draws every page as it did before, so nothing
 * here decides what a note or a chat is.
 */
export function PhoneShell({ shell, children, ...rest }: { shell: PhoneShellState; children: ReactNode } & ShellParts) {
  if (!shell.on) return <>{children}</>;
  return (
    <PhoneShellProvider value={shell}>
      <Drawn shell={shell} {...rest}>
        {children}
      </Drawn>
    </PhoneShellProvider>
  );
}

interface ShellParts {
  data: ConsoleData;
  /** Which list Notes is on: its own, a note opened from it, or some other page with its own way back. */
  page: "list" | "note" | "other";
  mail: MailRoute | undefined;
  files: Pick<ComponentProps<typeof PhoneFiles>, "onSearch" | "switcherProps">;
  tools: Pick<ComponentProps<typeof PhoneTools>, "tex" | "author">;
  you: Omit<ComponentProps<typeof PhoneYou>, "data">;
  /** Begins a note; `null` for somebody who cannot write here. */
  newNote: { onPress: () => void; onIntent?: () => void } | null;
  /** Starts recording a meeting; `null` where nothing records. */
  onRecord: (() => void) | null;
}

function Drawn({ shell, data, page, mail, files, tools, you, newNote, onRecord, children }: { shell: PhoneShellState; children: ReactNode } & ShellParts) {
  const mailOpen = mail?.open === true;
  const tab: PhoneTab = shell.you ? "you" : mailOpen ? "mail" : "notes";
  const list = shell.you || (mailOpen ? shell.mailNew !== null : page === "list");
  const note = tab === "notes" && page === "note";
  const [wanted, setWanted] = useState<string | null>(null);
  const { openTools, setYou, setSide } = shell;
  useEffect(
    () =>
      takeThreads((thread) => {
        setWanted(thread);
        openTools("comments");
      }),
    [openTools],
  );
  useEffect(() => {
    if (shell.side !== "right") setWanted(null);
  }, [shell.side]);
  const canLeft = tab === "notes" && page !== "other";
  const drawer = (shell.side === "left" && canLeft) || (shell.side === "right" && note);
  useHardwareBack(drawer || shell.you, () => (drawer ? setSide("page") : setYou(false)));
  // The app leaves its keyboard up over a drawer for a box that has gone off the screen with the page; a browser's is its own.
  const lastSide = useRef(shell.side);
  useEffect(() => {
    if (lastSide.current === shell.side) return;
    lastSide.current = shell.side;
    if (Platform.OS !== "web") dismissKeyboard();
  }, [shell.side]);

  const path = note ? data.files.selectedPath : null;
  const line = path === null ? null : noteLine(path, entryAt(data.files.listings, path)?.updatedAt, Date.now());

  const go = (next: PhoneTab) => {
    if (next === tab) return;
    if (next === "you") return setYou(true);
    setYou(false);
    if (next === "mail" && !mailOpen) mail?.openMail();
    if (next === "notes" && mailOpen) mail?.closeMail();
  };
  const begin = (then: () => void) => {
    if (tab === "you") go("notes");
    then();
  };
  const mailNew = shell.mailNew;
  const newKey: NewKey | null =
    tab === "mail"
      ? mailNew === null
        ? null
        : {
            label: "New message",
            icon: "pencil",
            onPress: () => mailNew("message"),
            more: {
              items: [
                { id: "message", label: "New message", leading: <Icon name="pencil" size={20} /> },
                { id: "group", label: "New group", leading: <Icon name="people" size={20} /> },
              ],
              onSelect: (id) => mailNew(id === "group" ? "group" : "message"),
            },
          }
      : newNote === null
        ? null
        : {
            label: "New note",
            icon: "compose",
            onPress: () => begin(newNote.onPress),
            onIntent: newNote.onIntent,
            ...(onRecord === null
              ? {}
              : {
                  more: {
                    items: [
                      { id: "note", label: "New note", leading: <Icon name="compose" size={20} /> },
                      { id: "record", label: "Record a meeting", leading: <Icon name="mic" size={20} /> },
                    ],
                    onSelect: (id: string) => begin(id === "record" ? onRecord : newNote.onPress),
                  },
                }),
          };

  return (
    <View style={[styles.root, viewportHeight()]} testID="phone-shell">
      <FrameFillsParent.Provider value>
        <DragTrack
          side={shell.side}
          onSide={setSide}
          canLeft={canLeft}
          canRight={note}
          left={
            <PhoneFiles
              files={data.files}
              open={shell.side === "left"}
              onSearch={() => {
                setSide("page");
                files.onSearch();
              }}
              onOpened={() => setSide("page")}
              switcherProps={files.switcherProps}
            />
          }
          right={note ? <PhoneTools data={data} open={shell.side === "right"} pane={shell.pane} onPane={shell.setPane} wanted={wanted} {...tools} /> : null}
        >
          <NoteLineProvider value={line}>{children}</NoteLineProvider>
          {shell.you ? (
            <View style={styles.over}>
              <PhoneYou data={data} {...you} />
            </View>
          ) : null}
          {list ? (
            mail === undefined ? (
              <PhoneTabBar tab={tab} onTab={go} tabs={["notes", "you"]} newKey={newKey} />
            ) : (
              <BarWithMail mail={mail} tab={tab} onTab={go} newKey={newKey} />
            )
          ) : null}
        </DragTrack>
      </FrameFillsParent.Provider>
    </View>
  );
}

/** The bar with Mail's count on it, which is only asked for where there is mail. */
function BarWithMail({ mail, ...bar }: { mail: MailRoute } & Omit<ComponentProps<typeof PhoneTabBar>, "tabs" | "waiting">) {
  return <PhoneTabBar {...bar} waiting={useNewMail(mail)} />;
}

const styles = StyleSheet.create({
  root: { overflow: "hidden" },
  over: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
});
