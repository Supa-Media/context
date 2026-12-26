import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FrameFillsParent } from "../../app/appFrame/fillParent";
import { viewportHeight } from "../../design/css";
import { space } from "../../design/tokens";
import { dismissKeyboard } from "../../design/keyboardSticky";
import { takeThreads } from "../files/editorReach";
import { SelectActionsBar } from "../files/SelectActionsBar";
import { useSelectBar } from "../files/selectActions";
import type { MailRoute } from "../mailPage/MailRouteContext";
import { stopWaitingForMail } from "../mailPage/openWhenHere";
import { useNewMail } from "../mailPage/useNewMail";
import type { ConsoleData } from "../types";
import { entryAt } from "../files/tree";
import { barGapFor } from "./barRoom";
import { Covered } from "./Covered";
import { DragTrack } from "./DragTrack";
import { FootFade } from "./PageFades";
import { InkIcon, makeIds, makeItem, runMake, type MakeId, type Makes } from "./makeMenu";
import { NoteLineProvider, noteLine } from "./noteLine";
import { PhoneFiles } from "./PhoneFiles";
import { PhoneShellProvider } from "./PhoneShellContext";
import { PhoneTabBar, type NewKey, type PhoneTab } from "./PhoneTabBar";
import { PhoneTex } from "./PhoneTexEntry";
import { PhoneTools } from "./PhoneToolsEntry";
import { PhoneYou } from "./PhoneYou";
import { TabFade } from "./TabFade";
import { useHardwareBack } from "./useHardwareBack";
import type { PhoneShellState } from "./usePhoneShellState";

/**
 * THE PHONE, AS FOUR TABS AND TWO DRAWERS (the two mocks Dev2 approved on 2026-12-24).
 *
 * Notes, Mail and You each have a list and Tex has a chat, and a bar under them moves between the four. Everything
 * opened from a list takes the whole screen. The files are a swipe right of Notes and of an open note; Tex and the comments are a swipe
 * left of an open note. It goes around the console's own frame, which draws every page as it did before, so nothing
 * here decides what a note or a chat is.
 */
export function PhoneShell({ shell, children, ...rest }: { shell: PhoneShellState; children: ReactNode } & ShellParts) {
  const texTab = rest.tools.tex !== null;
  const api = useMemo(() => ({ ...shell, texTab, openTex: () => shell.setOver("tex") }), [shell, texTab]);
  if (!shell.on) return <>{children}</>;
  return (
    <PhoneShellProvider value={api}>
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
  /** What the New key begins, and holding it offers. */
  makes: Makes;
}

function Drawn({ shell, data, page, mail, files, tools, you, makes, children }: { shell: PhoneShellState; children: ReactNode } & ShellParts) {
  const mailOpen = mail?.open === true;
  const over = shell.over === "tex" && tools.tex === null ? null : shell.over;
  const tab: PhoneTab = over ?? (mailOpen ? "mail" : "notes");
  const list = over !== null || (mailOpen ? shell.mailNew !== null : page === "list");
  const note = tab === "notes" && page === "note";
  const [wanted, setWanted] = useState<string | null>(null);
  const { openTools, setOver, setSide } = shell;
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
  const picking = useSelectBar();
  const selecting = tab === "notes" && page === "list" && shell.selecting;
  useHardwareBack(drawer || over !== null || selecting, () => (drawer ? setSide("page") : over !== null ? setOver(null) : shell.setSelecting(false)));
  // The app leaves its keyboard up over a drawer for a box that has gone off the screen with the page; a browser's is its own.
  const lastSide = useRef(shell.side);
  useEffect(() => {
    if (lastSide.current === shell.side) return;
    lastSide.current = shell.side;
    if (Platform.OS !== "web") dismissKeyboard();
  }, [shell.side]);
  // Tex's tab is kept once it has been opened, so what is being said there is still there on the way back.
  const [met, setMet] = useState(false);
  if (over === "tex" && !met) setMet(true);
  const [talk, setTalk] = useState(0);
  const insets = useSafeAreaInsets();

  const path = note ? data.files.selectedPath : null;
  const line = path === null ? null : noteLine(path, entryAt(data.files.listings, path)?.updatedAt, Date.now());

  const go = (next: PhoneTab) => {
    // Any tab pressed ends a wait for Mail, the one already on screen included.
    stopWaitingForMail();
    if (next === tab) return;
    if (over === "tex" && Platform.OS !== "web") dismissKeyboard();
    if (next === "you" || next === "tex") return setOver(next);
    setOver(null);
    if (next === "mail" && !mailOpen) mail?.openMail();
    if (next === "notes" && mailOpen) mail?.closeMail();
  };
  // What is made is a note or a folder, so it is made over Notes.
  const make = (id: MakeId) => {
    go("notes");
    runMake(makes, id);
  };
  const mailNew = shell.mailNew;
  const ids = makeIds(makes, true);
  const more = ids.length < 2 ? {} : { more: { items: ids.map(makeItem), onSelect: (id: string) => make(id as MakeId) } };
  const newKey: NewKey | null =
    tab === "mail"
      ? mailNew === null
        ? null
        : {
            label: "New message",
            onPress: () => mailNew("message"),
            more: {
              items: [
                { id: "message", label: "New message", leading: <InkIcon name="pencil" /> },
                { id: "group", label: "New group", leading: <InkIcon name="people" /> },
              ],
              onSelect: (id) => mailNew(id === "group" ? "group" : "message"),
            },
          }
      : tab === "tex"
        ? { label: "New chat", onPress: () => setTalk((was) => was + 1), ...more }
        : makes.note === undefined
          ? null
          : { label: "New note", onPress: () => make("note"), onIntent: makes.note.onIntent, ...more };
  const bar: Omit<ComponentProps<typeof PhoneTabBar>, "tabs"> = { tab, onTab: go, newKey, waiting: { tex: tools.tex?.approvals?.items.length ?? 0 } };
  const tabs = (["notes", "mail", "tex", "you"] as const).filter((each) => (each === "mail" ? mail !== undefined : each === "tex" ? tools.tex !== null : true));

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
          <NoteLineProvider value={line}>
            <Covered covered={over !== null}>{children}</Covered>
          </NoteLineProvider>
          {met && tools.tex !== null ? (
            <TabFade shown={over === "tex"}>
              <PhoneTex tex={tools.tex} open={over === "tex"} name={data.viewer.name} talk={talk} />
            </TabFade>
          ) : null}
          {over === "you" ? (
            <TabFade shown>
              <PhoneYou data={data} {...you} />
            </TabFade>
          ) : null}
          {list && over !== "tex" ? <FootFade /> : null}
          {selecting && picking !== null ? (
            <View style={[styles.picking, { bottom: barGapFor(insets.bottom) }]}>
              <SelectActionsBar bar={picking} glass />
            </View>
          ) : !list || selecting ? null : mail === undefined ? (
            <PhoneTabBar {...bar} tabs={tabs} />
          ) : (
            <BarWithMail mail={mail} {...bar} tabs={tabs} />
          )}
        </DragTrack>
      </FrameFillsParent.Provider>
    </View>
  );
}

/** The bar with Mail's count on it, which is only asked for where there is mail. */
function BarWithMail({ mail, waiting, ...bar }: { mail: MailRoute } & ComponentProps<typeof PhoneTabBar>) {
  return <PhoneTabBar {...bar} waiting={{ ...waiting, mail: useNewMail(mail) }} />;
}

const styles = StyleSheet.create({
  root: { overflow: "hidden" },
  picking: { position: "absolute", left: space.x4, right: space.x4 },
});
