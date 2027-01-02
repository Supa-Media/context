import { createPageMemory, PageMemoryProvider } from "@context/sdk/page";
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
import type { MailRoute } from "../appDoors/mail/route";
import { stopWaitingForMail } from "../appDoors/mail/route";
import { useNewMail } from "../appDoors/mail/newMail";
import { TexHomeProvider } from "../../tex/chat/texHome";
import type { ConsoleData } from "../types";
import { entryAt } from "../files/tree";
import { useOffersPillRoom } from "../../meetings/components/pillRoom";
import { barGapFor } from "./barRoom";
import { Covered } from "./Covered";
import { DragTrack } from "./DragTrack";
import { FootFade } from "./PageFades";
import type { Makes } from "./makeMenu";
import { newKeyFor } from "./newThings";
import { NoteLineProvider, noteLine } from "./noteLine";
import { PhoneFiles } from "./PhoneFiles";
import { PhoneShellProvider } from "./PhoneShellContext";
import { PhoneTabBar, type PhoneTab } from "./PhoneTabBar";
import { PhoneTools } from "./PhoneToolsEntry";
import { PhoneYou } from "./PhoneYou";
import { TabFade } from "./TabFade";
import { useHardwareBack } from "./useHardwareBack";
import type { PhoneShellState } from "./usePhoneShellState";
import type { PhoneWork } from "./usePhoneWork";

/**
 * THE PHONE, AS FOUR TABS AND TWO DRAWERS (the mocks Dev2 approved on 2026-12-24 and Dev on 2026-12-27).
 *
 * Home is the notes, Mail has Tex among its chats, Work is the projects and the organization, and Profile is the
 * person's own page; a bar under them moves between the four. Everything opened from one takes the whole screen. The
 * files are a swipe right of Home and of an open note; Tex and the comments are a swipe left of an open note. It goes around the console's own frame, which draws every page as it did before, so nothing
 * here decides what a note or a chat is.
 */
export function PhoneShell({ shell, children, ...rest }: { shell: PhoneShellState; children: ReactNode } & ShellParts) {
  const { work, files } = rest;
  const onSearch = useRef(files.onSearch);
  onSearch.current = files.onSearch;
  const recordMeeting = rest.makes.record;
  const api = useMemo(() => ({ ...shell, covered: shell.side !== "page" || shell.over !== null, work, recordMeeting, search: () => onSearch.current() }), [shell, work, recordMeeting]);
  // What each page was last drawn from, for as long as this person is signed in here.
  const [pages] = useState(createPageMemory);
  if (!shell.on) return <>{children}</>;
  return (
    <PhoneShellProvider value={api}>
      <TexHomeProvider>
        <PageMemoryProvider value={pages}>
          <Drawn shell={shell} {...rest}>
            {children}
          </Drawn>
        </PageMemoryProvider>
      </TexHomeProvider>
    </PhoneShellProvider>
  );
}

interface ShellParts {
  data: ConsoleData;
  /** What the console is on: the list of notes, a page of the Work tab, an open note, or some other page with its own way back. */
  page: "list" | "work" | "note" | "other";
  work: PhoneWork;
  goHome: () => void;
  mail: MailRoute | undefined;
  files: Pick<ComponentProps<typeof PhoneFiles>, "onSearch" | "switcherProps">;
  tools: Pick<ComponentProps<typeof PhoneTools>, "tex" | "author">;
  you: Omit<ComponentProps<typeof PhoneYou>, "data">;
  /** A new workspace; absent for somebody who can't have one. */
  onNewWorkspace: (() => void) | undefined;
  /** What the New key begins on Home. */
  makes: Makes;
}

function Drawn({ shell, data, page, work, goHome, mail, files, tools, you, onNewWorkspace, makes, children }: { shell: PhoneShellState; children: ReactNode } & ShellParts) {
  const mailOpen = mail?.open === true;
  const { over, workPage } = shell;
  const tab: PhoneTab = over ?? (mailOpen ? "mail" : page === "work" ? "work" : "home");
  const list = over !== null || (mailOpen ? shell.mailNew !== null : page === "list" || (page === "work" && (workPage?.back ?? null) === null));
  const note = tab === "home" && page === "note";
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
  // How much of the top bar the recording pill may have, over each page.
  useOffersPillRoom(tab === "work" && workPage?.back == null ? "beside" : note || tab === "work" || (mailOpen && !list) ? "time" : "words");
  const canLeft = tab === "home" && page !== "other";
  const drawer = (shell.side === "left" && canLeft) || (shell.side === "right" && note);
  const picking = useSelectBar();
  const selecting = tab === "home" && page === "list" && shell.selecting;
  useHardwareBack(drawer || over !== null || selecting, () => (drawer ? setSide("page") : over !== null ? setOver(null) : shell.setSelecting(false)));
  // What is open over a page of Work may have no address to go back from: a project beside its list, a metric, the teams.
  const workBack = tab === "work" ? (workPage?.back ?? null) : null;
  useHardwareBack(workBack !== null, () => workBack?.());
  // The app leaves its keyboard up over a drawer for a box that has gone off the screen with the page; a browser's is its own.
  const lastSide = useRef(shell.side);
  useEffect(() => {
    if (lastSide.current === shell.side) return;
    lastSide.current = shell.side;
    if (Platform.OS !== "web") dismissKeyboard();
  }, [shell.side]);
  // Work opens on the one of its two pages that was last on screen.
  const lastWork = useRef<"projects" | "org">("projects");
  if (work.at !== null) lastWork.current = work.at;
  const insets = useSafeAreaInsets();

  const path = note ? data.files.selectedPath : null;
  const line = path === null ? null : noteLine(path, entryAt(data.files.listings, path)?.updatedAt, Date.now());

  const go = (next: PhoneTab) => {
    // Any tab pressed ends a wait for Mail, the one already on screen included.
    stopWaitingForMail();
    if (next === tab) return;
    if (next === "you") return setOver("you");
    setOver(null);
    // Already under Profile: putting that away is all there is to do.
    if (next === (mailOpen ? "mail" : page === "work" ? "work" : page === "list" ? "home" : null)) return;
    if (next === "home") goHome();
    else if (next === "mail") mail?.openMail();
    else (work[lastWork.current] ?? work.projects ?? work.org)?.();
  };
  const { mailNew } = shell;
  const newKey =
    tab === "mail"
      ? newKeyFor(mailNew === null ? {} : { message: () => mailNew("message"), group: () => mailNew("group") })
      : tab === "work"
        ? newKeyFor(workPage?.news ?? {})
        : tab === "you"
          ? newKeyFor({ workspace: onNewWorkspace })
          : newKeyFor({ note: makes.note?.onPress, csv: makes.csv, drawing: makes.drawing, meeting: makes.record }, makes.note?.onIntent);
  // Tex is one of Mail's chats, so what it waits for is counted there.
  const bar: Omit<ComponentProps<typeof PhoneTabBar>, "tabs"> = { tab, onTab: go, newKey, waiting: { mail: tools.tex?.approvals?.items.length ?? 0 } };
  const tabs = (["home", "mail", "work", "you"] as const).filter((each) => (each === "mail" ? mail !== undefined : each === "work" ? work.projects !== null || work.org !== null : true));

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
          {over === "you" ? (
            <TabFade shown>
              <PhoneYou data={data} {...you} />
            </TabFade>
          ) : null}
          {list && !(tab === "work" && work.at === "org") ? <FootFade /> : null /* The chart has one of its own, under its key. */}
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

/** The bar with new mail in Mail's count, which is only asked for where there is mail. */
function BarWithMail({ mail, waiting, ...bar }: { mail: MailRoute } & ComponentProps<typeof PhoneTabBar>) {
  return <PhoneTabBar {...bar} waiting={{ ...waiting, mail: (waiting?.mail ?? 0) + useNewMail(mail) }} />;
}

const styles = StyleSheet.create({
  root: { overflow: "hidden" },
  picking: { position: "absolute", left: space.x4, right: space.x4 },
});
