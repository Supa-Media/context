import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MailApp } from "../console/agentMail/MailApp";
import { fakeMail } from "../console/agentMail/fake/api";
import { FAKE_THREADS, manyThreads } from "../console/agentMail/fake/mail";
import { fakePorts } from "../console/agentMail/fake/ports";
import { ConsoleNavProvider, type ConsoleNav } from "../console/ConsoleNavContext";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import { fixtureVoicePage } from "../console/E2EFixtureScreen";
import { editorReducer } from "../console/files/editor";
import { useStaticFileBrowser } from "../console/files/useDemoFileBrowser";
import { MailRouteProvider, routeMail, type MailRoute } from "../console/mailPage/MailRouteContext";
import { MAIL_HOME, type MailAddress } from "../console/mailPage/mailAddress";
import { forgetPageReturn, pageReturnFor } from "../console/pageReturnMemory";
import { forgetPageScrolls } from "../console/panes/browsePane/pageScroll";
import { BrowsePane } from "../console/panes/BrowsePane";
import { PhoneShell } from "../console/phoneShell/PhoneShell";
import { PhoneShellForced, usePhoneShellState } from "../console/phoneShell/usePhoneShellState";
import { listing, teamFile, type DemoContextTree } from "../console/placeholderData/treeHelpers";
import type { ConsoleRouter } from "../console/layout/types";
import type { ConsoleData } from "../console/types";
import { visibilityTierForRole } from "../console/visibility";
import { densityFor } from "../app/frame";
import { useFlagWhereConnected } from "../flags/useFlag";
import { forgetContextCopies, forgetDepartedContexts, forgetLocalCopies, forgetSavedCopies } from "../offline/forget";
import { VoiceHostProvider, type VoiceHost } from "../voice/VoiceHost";
import type { AddressPort } from "../console/agentMail/data/useMailAddress";
import { FakeTex } from "./AgentMailFixture";
import { fixtureFlags } from "./fixtureFlags";
import { NO_GATEWAY } from "./phoneShellTex";
import {
  buildHarnessResult,
  mailAddressFromHref,
  round1,
  type BehaviourChecks,
  type HarnessDetails,
  type HarnessResult,
  type SwitchKind,
  type SwitchSample,
} from "./pageReturnHarness";

/**
 * `/e2e-fixture?screen=page-return-memory` — SUPA-527 route A: the fixture-only Notes↔Mail switching surface and its
 * return timing harness, for the dev-slot Browser CI build at an exact PR head.
 *
 * **Fixture-only synthetic evidence.** It renders inside the E2E fixture route (`EXPO_PUBLIC_E2E_FIXTURE=1`, never in a
 * normal build), on made-up personas and synthetic notes, with a simulated phone viewport (390px) and a 1440px desktop
 * viewport. It is not live authentication, not production delivery and not integrations. No production screen, server,
 * gateway, flag, config or guard is changed.
 *
 * **What it exercises.** The real page-return paths the feature touches: `BrowsePane` → `BrowseDocument` →
 * `NoteEditor` (`notePageReturn`, `useNoteScroll`, the web editor's `rememberEditorScroll`); the real `routeMail` with
 * its `pageReturn` handle (last Mail address); `MailApp` with `useDrafts` and `useMailScrolls` over `pageReturnFor`
 * wired exactly as `useLivePorts` wires it; and the real clears in `offline/forget.ts` (`forgetLocalCopies`,
 * `forgetSavedCopies`, `forgetDepartedContexts`, `forgetContextCopies`). Only the Convex flag answer (fixture stub),
 * the mail API (the existing `fakeMail`), the synthetic note tree and the session are fixture plumbing.
 *
 * **Protocol.** Each cold trial mounts the shell fresh with page-return memory cleared (a reload starts empty): it
 * waits for the synthetic note, measures first-open Mail (Notes→Mail), returns to Notes, then repeats warm
 * Notes→Mail→Notes cycles. A switch's time runs from the press to the first animation frame on which the destination's
 * content is on screen; every frame in that span is sampled and a frame with an empty content region is counted as a
 * blank frame. After the timing trials one check pass measures note/list scroll, keeps a typed Mail draft, verifies
 * both survive Notes→Mail→Notes, and runs the real account-change and workspace-change clears.
 *
 * Parameters: `flags` (default `app.page-return-memory`; comma-separated fixture allow-list), `trials` (default 12),
 * `cycles` (default 2). The result is written to `window.__pageReturnHarnessResult` and drawn as JSON at
 * `data-testid="page-return-result"`; `pageReturnHarness.mjs` opens this screen at both viewports and prints it.
 */

const FLAG = "app.page-return-memory";
const WORKSPACE = "harbor-crew";
const WORKSPACE_SLUG = "harbor-crew";
const OTHER_WORKSPACE = "harbor-other";
const READER = "@ada";
const NOTE_PATH = "notes/return-note.md";
const SCROLL_PROBE_KEY = "harness:probe";
const SCROLL_PROBE_STAMP = "probe\u001f1";
const DEFAULT_TRIALS = 12;
const DEFAULT_CYCLES = 2;
const SWITCH_TIMEOUT_MS = 10_000;
const CHECK_TIMEOUT_MS = 8_000;

const SYNTHETIC_BODY =
  "# Synthetic return note\n\n" +
  "Made-up words for the SUPA-527 page-return fixture. Nothing here is anybody’s note.\n\n" +
  Array.from(
    { length: 110 },
    (_, i) =>
      `## Made-up section ${i + 1}\n\nLine ${i + 1} stands in for a paragraph of a note long enough to scroll on a phone and on a desktop. ` +
      `The page-return memory keeps this note’s scroll position while Mail is open and puts it back on return.\n`,
  ).join("\n");

const SYNTHETIC_TREE: DemoContextTree = {
  listings: {
    "": listing("", "team", [
      { kind: "folder", path: "notes", name: "notes", visibility: "team", inherited: "team", exception: false, readOnly: false },
    ]),
    notes: listing("notes", "team", [teamFile(NOTE_PATH, { updatedAt: Date.now() })]),
  },
  notes: { [NOTE_PATH]: SYNTHETIC_BODY },
  defaultSelection: NOTE_PATH,
  defaultExpanded: ["notes"],
  readOnlyReason: "",
};

const q = <T extends Element = HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
const byTestId = (id: string): HTMLElement | null => q<HTMLElement>(`[data-testid="${id}"]`);
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));

async function waitFor(test: () => boolean, timeout: number, what: string): Promise<void> {
  const started = performance.now();
  while (!test()) {
    if (performance.now() - started > timeout) throw new Error(`timed out waiting for ${what}`);
    await sleep(16);
  }
}

function click(id: string): void {
  const node = byTestId(id);
  if (node === null) throw new Error(`missing fixture control ${id}`);
  node.click();
}

/** The synthetic note's body is drawn by the real web editor (`.cm-content`). */
const notesContentPresent = (): boolean => {
  const content = q<HTMLElement>(".cm-content");
  return content !== null && (content.textContent ?? "").trim().length > 30;
};

/** Mail's list has drawn its rows. */
const mailListReady = (): boolean => byTestId("agent-mail-list") !== null && q('[data-testid^="agent-mail-chat-"]') !== null;

/** A Mail chat is open (composer or thread shown). */
const mailChatReady = (): boolean => byTestId("agent-mail-words") !== null || byTestId("agent-mail-thread") !== null;

/** A frame with nothing drawn in the content region. */
const stageEmpty = (): boolean => {
  const stage = byTestId("page-return-stage");
  if (stage === null) return true;
  if ((stage.textContent ?? "").trim() !== "") return false;
  return stage.querySelector("textarea, input, .cm-content, [data-testid]") === null;
};

/** Press, then sample animation frames until the destination is on screen. */
async function measureSwitch(target: "notes" | "mail", kind: SwitchKind, ready: () => boolean, press: () => void): Promise<SwitchSample> {
  const started = performance.now();
  press();
  let frames = 0;
  let blankFrames = 0;
  const landed = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`switch to ${target} did not land in ${SWITCH_TIMEOUT_MS}ms`)), SWITCH_TIMEOUT_MS);
    const tick = () => {
      frames += 1;
      if (ready()) {
        clearTimeout(timer);
        resolve(performance.now());
        return;
      }
      if (stageEmpty()) blankFrames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return {
    direction: target === "mail" ? "notes->mail" : "mail->notes",
    kind,
    ms: round1(landed - started),
    frames,
    blankFrames,
  };
}

function typeInto(field: HTMLElement | null, value: string): void {
  if (field === null) throw new Error("no Mail composer field to type in");
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The scroller the synthetic note actually scrolls in: the phone's page scroller or the web editor's own. */
function noteScroller(): { element: HTMLElement; name: string } {
  const candidates: [string, HTMLElement | null][] = [
    ["note-scroll", byTestId("note-scroll")],
    ["cm-scroller", q<HTMLElement>(".cm-scroller")],
  ];
  for (const [name, element] of candidates) {
    if (element !== null && element.scrollHeight - element.clientHeight > 80) return { element, name };
  }
  for (const [name, element] of candidates) if (element !== null) return { element, name };
  throw new Error("no synthetic note scroller found");
}

function scrollToY(element: HTMLElement, y: number): number {
  const max = Math.max(0, element.scrollHeight - element.clientHeight);
  const target = Math.min(y, Math.max(20, max - 20));
  element.scrollTop = target;
  element.dispatchEvent(new Event("scroll", { bubbles: true }));
  return element.scrollTop;
}

async function waitScroll(element: () => HTMLElement | null, expected: number, timeout: number): Promise<number> {
  const started = performance.now();
  let seen = element()?.scrollTop ?? 0;
  while (performance.now() - started < timeout) {
    const node = element();
    if (node !== null) {
      seen = node.scrollTop;
      if (Math.abs(seen - expected) <= 3) return seen;
    }
    await sleep(20);
  }
  return seen;
}

/** Fixture Convex client: answers `myFlags` from the fixture flag helper, and nothing else. */
function createClient(flags: readonly string[]): ConvexReactClient {
  return {
    watchQuery: (query: FunctionReference<"query">) => ({
      onUpdate: () => () => {},
      localQueryResult: () => (getFunctionName(query).endsWith(":myFlags") ? flags : undefined),
    }),
    action: async () => ({ results: [], sources: [] }),
    query: async () => null,
    mutation: async () => null,
  } as unknown as ConvexReactClient;
}

/** The static synthetic tree never edits; this keeps the words typed over the note it has open, as `useHarbor` does. */
function useDraft(opened: ConsoleData["files"]["editor"]): [ConsoleData["files"]["editor"], (text: string) => void] {
  const [draft, dispatch] = useReducer(
    (now: { from: typeof opened; editor: typeof opened }, action: { opened: typeof opened } | { text: string }) =>
      "opened" in action ? { from: action.opened, editor: action.opened } : { ...now, editor: editorReducer(now.editor, { type: "edited", text: action.text }) },
    { from: opened, editor: opened },
  );
  useEffect(() => dispatch({ opened }), [opened]);
  const [edit] = useState(() => (text: string) => dispatch({ text }));
  return [draft.from === opened ? draft.editor : opened, edit];
}

function useSyntheticHarbor(): ConsoleData {
  const demo = useE2EFixtureConsoleData();
  const tree = useMemo(() => SYNTHETIC_TREE, []);
  const browser = useStaticFileBrowser(tree, WORKSPACE);
  const [draft, edit] = useDraft(browser.editor);
  return {
    ...demo,
    demo: false,
    endpoint: NO_GATEWAY,
    referrals: undefined,
    sharedInbox: undefined,
    activity: undefined,
    selectedContextId: WORKSPACE,
    contexts: [
      { id: WORKSPACE, slug: WORKSPACE_SLUG, displayName: "Harbor crew", role: "owner", kind: "shared", status: "ok" },
      { id: OTHER_WORKSPACE, slug: OTHER_WORKSPACE, displayName: "Other synthetic notes", role: "owner", kind: "personal", status: "ok" },
    ],
    viewer: { ...demo.viewer, name: READER, initial: "A" },
    storage: { ...demo.storage, noteCount: 1 } as ConsoleData["storage"],
    files: {
      ...browser,
      selectedPath: browser.selectedPath === "" ? null : browser.selectedPath,
      editor: draft,
      setDraft: edit,
      canEdit: true,
      canShare: true,
      canSetVisibility: true,
    },
  };
}

const syntheticMail = () => fakeMail({ threads: [...FAKE_THREADS, ...manyThreads(24)] });

const noop = () => {};

/** One mounted notes/mail surface, with the real page-return wiring for both pages. */
function Surface() {
  const { width } = useWindowDimensions();
  const phone = densityFor(width) === "compact";
  const data = useSyntheticHarbor();
  const current = data.contexts.find((each) => each.id === data.selectedContextId) ?? null;

  // The same gate and handle `useLivePorts` and `useConsoleMailRoute` build for Mail.
  const keepPages = useFlagWhereConnected(FLAG);
  const tier = visibilityTierForRole(current?.role);
  const pageReturn = useMemo(
    () => (keepPages && tier !== "unknown" ? pageReturnFor(WORKSPACE, tier, READER) : null),
    [keepPages, tier],
  );

  const [address, setAddress] = useState<MailAddress | null>(null);
  const mailOpen = address !== null;
  const router = useMemo(
    () =>
      ({
        push: (href: string) => setAddress(mailAddressFromHref(href)),
        replace: (href: string) => setAddress(mailAddressFromHref(href)),
        setParams: noop,
        back: noop,
        forward: noop,
        canGoBack: () => false,
        canGoForward: () => false,
      }) as unknown as ConsoleRouter,
    [],
  );
  const route: MailRoute = useMemo(
    () =>
      routeMail(router, mailOpen, WORKSPACE, WORKSPACE_SLUG, {
        me: READER,
        address: address ?? MAIL_HOME,
        behind: null,
        cleanUrls: true,
        pageReturn,
      }),
    [router, mailOpen, address, pageReturn],
  );
  // A stable AddressPort reading the latest route, so the mail ports keep their identity across address changes.
  const live = useRef<{ current: MailAddress; go?: MailRoute["go"] }>({ current: address ?? MAIL_HOME });
  live.current = { current: address ?? MAIL_HOME, ...(route.go === undefined ? {} : { go: route.go }) };
  const addressPort = useMemo<AddressPort>(
    () => ({
      get current() {
        return live.current.current;
      },
      go: (to, how) => live.current.go?.(to, how),
    }),
    [],
  );
  const mail = useMemo(() => syntheticMail(), []);
  const ports = useMemo(
    () => fakePorts(mail, { Tex: FakeTex, pageReturn, address: addressPort }),
    [mail, pageReturn, addressPort],
  );

  const nav = useMemo<ConsoleNav>(
    () => ({
      follow: (path) => {
        data.files.select(path);
      },
      followed: null,
      back: noop,
      forward: noop,
      canBack: false,
      canForward: false,
    }),
    [data.files],
  );
  const voiceHost: VoiceHost = useMemo(
    () => ({ page: fixtureVoicePage(data.files, current), onRecordMeeting: noop }),
    [data.files, current],
  );

  const liveNotes = () => {
    if (mailOpen) route.closeMail();
  };
  const openMail = () => {
    if (!mailOpen) route.openMail();
  };

  // Keep the real phone shell around the compact surface: Mail's phone list and the note's phone scroller are its.
  const shell = usePhoneShellState({ phone, signedIn: true, page: mailOpen ? "other" : "note" });
  const stage = (
    <View style={styles.stage} testID="page-return-stage">
      {mailOpen ? (
        <MailApp ports={ports} onBack={() => route.closeMail()} />
      ) : (
        <VoiceHostProvider value={voiceHost}>
          <ConsoleNavProvider value={nav}>
            <BrowsePane data={data} onOpenSettings={noop} />
          </ConsoleNavProvider>
        </VoiceHostProvider>
      )}
    </View>
  );
  const shelled = phone ? (
    <PhoneShellForced.Provider value>
      <PhoneShell
        shell={shell}
        data={data}
        page={mailOpen ? "other" : "note"}
        work={{ at: null, projects: null, org: null }}
        goHome={liveNotes}
        mail={route}
        files={{ onSearch: noop, switcherProps: { data, label: "Harbor crew", onOpenContext: noop } }}
        tools={{ tex: { workspaceId: "ada", endpoint: data.endpoint }, author: READER }}
        you={{ onWorkspace: noop, onSettings: noop }}
        makes={{ note: { onPress: noop } }}
        onNewWorkspace={noop}
      >
        {stage}
      </PhoneShell>
    </PhoneShellForced.Provider>
  ) : (
    stage
  );

  return (
    <MailRouteProvider value={route}>
      <View style={styles.root}>
        {shelled}
        <View style={styles.controls} pointerEvents="box-none" testID="page-return-controls">
          <Pressable testID="page-return-to-notes" accessibilityLabel="Switch to Notes" onPress={liveNotes} style={styles.key}>
            <Text style={styles.keyWords}>Notes</Text>
          </Pressable>
          <Pressable testID="page-return-to-mail" accessibilityLabel="Switch to Mail" onPress={openMail} style={styles.key}>
            <Text style={styles.keyWords}>Mail</Text>
          </Pressable>
        </View>
      </View>
    </MailRouteProvider>
  );
}

/** One cold timing trial: fresh mount, first-open Mail, then warm return cycles. */
function TrialSurface({ cycles, onSamples, onError }: { cycles: number; onSamples: (samples: SwitchSample[]) => void; onError: (error: Error) => void }) {
  const latest = useRef({ onSamples, onError });
  latest.current = { onSamples, onError };
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await waitFor(notesContentPresent, CHECK_TIMEOUT_MS, "synthetic note on Notes");
      await nextFrame();
      const samples: SwitchSample[] = [];
      samples.push(
        await measureSwitch("mail", "first-open", mailListReady, () => click("page-return-to-mail")),
      );
      samples.push(
        await measureSwitch("notes", "return", notesContentPresent, () => click("page-return-to-notes")),
      );
      for (let cycle = 0; cycle < cycles; cycle += 1) {
        samples.push(
          await measureSwitch("mail", "return", mailListReady, () => click("page-return-to-mail")),
        );
        samples.push(
          await measureSwitch("notes", "return", notesContentPresent, () => click("page-return-to-notes")),
        );
      }
      if (!cancelled) latest.current.onSamples(samples);
    };
    void run().catch((error: Error) => {
      if (!cancelled) latest.current.onError(error);
    });
    return () => {
      cancelled = true;
    };
    // One trial per mount; the parent remounts with a new key for the next.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Surface />;
}

/** One correctness pass: note scroll, Mail scroll, a typed draft, and the real account/workspace clears. */
function CheckSurface({
  onChecks,
  onError,
}: {
  onChecks: (checks: BehaviourChecks, details: HarnessDetails) => void;
  onError: (error: Error) => void;
}) {
  const latest = useRef({ onChecks, onError });
  latest.current = { onChecks, onError };
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const details: HarnessDetails = {
        notesScroller: "",
        notesScrollBefore: 0,
        notesScrollAfter: 0,
        mailScrollBefore: 0,
        mailScrollAfter: 0,
        draftWords: "",
        draftAfterReturn: "",
        accountClearCalls: [],
        workspaceClearCalls: [],
      };

      // 1. Scroll the synthetic note, then open Mail, scroll its list, and come back: both offsets must return.
      await waitFor(notesContentPresent, CHECK_TIMEOUT_MS, "synthetic note on Notes");
      await sleep(80);
      const notes = noteScroller();
      details.notesScroller = notes.name;
      scrollToY(notes.element, 360);
      await sleep(250);
      details.notesScrollBefore = notes.element.scrollTop;

      click("page-return-to-mail");
      await waitFor(mailListReady, CHECK_TIMEOUT_MS, "Mail list");
      await sleep(80);
      const rows = byTestId("agent-mail-rows");
      if (rows === null) throw new Error("no Mail list scroller");
      scrollToY(rows, 80);
      await sleep(250);
      details.mailScrollBefore = rows.scrollTop;

      click("page-return-to-notes");
      await waitFor(notesContentPresent, CHECK_TIMEOUT_MS, "Notes after Mail");
      details.notesScrollAfter = await waitScroll(() => (notes.name === "note-scroll" ? byTestId("note-scroll") : q<HTMLElement>(".cm-scroller")), details.notesScrollBefore, 2_000);
      const notesScrollKept = details.notesScrollBefore > 20 && Math.abs(details.notesScrollAfter - details.notesScrollBefore) <= 3;

      click("page-return-to-mail");
      await waitFor(mailListReady, CHECK_TIMEOUT_MS, "Mail list after return");
      details.mailScrollAfter = await waitScroll(() => byTestId("agent-mail-rows"), details.mailScrollBefore, 2_000);
      const mailScrollKept = details.mailScrollBefore > 20 && Math.abs(details.mailScrollAfter - details.mailScrollBefore) <= 3;

      // 2. Open Marlow's chat, start a new topic if the composer asks for it, and type a draft. It must survive a
      // switch to Notes and back, with the last Mail address reopened.
      const marlow = [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].find((each) => (each.textContent ?? "").includes("Marlow"));
      if (marlow === undefined) throw new Error("no Marlow chat row in synthetic Mail");
      marlow.click();
      await waitFor(() => mailChatReady() || byTestId("agent-mail-new-topic") !== null, CHECK_TIMEOUT_MS, "Marlow chat");
      await sleep(60);
      const newTopic = byTestId("agent-mail-new-topic");
      if (newTopic !== null) newTopic.click();
      await waitFor(() => byTestId("agent-mail-words") !== null, CHECK_TIMEOUT_MS, "Mail composer");
      await sleep(60);
      const draft = `synthetic draft ${Date.now() % 100000}`;
      details.draftWords = draft;
      typeInto(byTestId("agent-mail-words"), draft);
      await sleep(120);

      click("page-return-to-notes");
      await waitFor(notesContentPresent, CHECK_TIMEOUT_MS, "Notes before Mail return");
      await sleep(60);
      click("page-return-to-mail");
      await waitFor(mailChatReady, CHECK_TIMEOUT_MS, "Mail chat after return");
      await waitFor(() => (byTestId("agent-mail-words") as HTMLTextAreaElement | null)?.value === draft, 2_000, "kept Mail draft").catch(() => {});
      details.draftAfterReturn = (byTestId("agent-mail-words") as HTMLTextAreaElement | null)?.value ?? "";
      const draftKept = details.draftAfterReturn === draft;

      // 3. Workspace change: departed contexts clear the workspace no longer in the list, keeping the one still in it.
      const page = pageReturnFor(WORKSPACE, "private", READER);
      const other = pageReturnFor(OTHER_WORKSPACE, "private", READER);
      page.keepScroll(SCROLL_PROBE_KEY, 99, SCROLL_PROBE_STAMP);
      other.keepDrafts({ "chat:probe": { subject: "", words: "other synthetic draft" } });
      other.keepScroll(SCROLL_PROBE_KEY, 77, SCROLL_PROBE_STAMP);
      other.keepAddress({ ...MAIL_HOME, thread: "t_probe" });
      await forgetDepartedContexts([WORKSPACE]);
      details.workspaceClearCalls.push("forgetDepartedContexts([harbor-crew])");
      const departedCleared =
        other.drafts() === null &&
        other.scroll(SCROLL_PROBE_KEY, SCROLL_PROBE_STAMP) === null &&
        other.address() === null &&
        page.scroll(SCROLL_PROBE_KEY, SCROLL_PROBE_STAMP) === 99;

      // Leaving a workspace clears only its kept page state.
      await forgetContextCopies(WORKSPACE);
      details.workspaceClearCalls.push("forgetContextCopies(harbor-crew)");
      const leftCleared = page.drafts() === null && page.scroll(SCROLL_PROBE_KEY, SCROLL_PROBE_STAMP) === null && page.address() === null;
      const workspaceChangeCleared = departedCleared && leftCleared;

      // 4. Account change: signing out and switching account clear every workspace's kept page state.
      page.keepDrafts({ "chat:probe": { subject: "", words: "synthetic probe draft" } });
      page.keepScroll(SCROLL_PROBE_KEY, 55, SCROLL_PROBE_STAMP);
      page.keepAddress({ ...MAIL_HOME, thread: "t_page" });
      other.keepDrafts({ "chat:probe": { subject: "", words: "other synthetic draft" } });
      other.keepAddress({ ...MAIL_HOME, thread: "t_other" });
      await forgetLocalCopies();
      details.accountClearCalls.push("forgetLocalCopies()");
      const signOutCleared =
        page.drafts() === null &&
        page.scroll(SCROLL_PROBE_KEY, SCROLL_PROBE_STAMP) === null &&
        page.address() === null &&
        other.drafts() === null &&
        other.address() === null;

      page.keepDrafts({ "chat:probe": { subject: "", words: "synthetic probe draft" } });
      page.keepScroll(SCROLL_PROBE_KEY, 55, SCROLL_PROBE_STAMP);
      page.keepAddress({ ...MAIL_HOME, thread: "t_page" });
      other.keepDrafts({ "chat:probe": { subject: "", words: "other synthetic draft" } });
      await forgetSavedCopies();
      details.accountClearCalls.push("forgetSavedCopies()");
      const switchCleared =
        page.drafts() === null &&
        page.scroll(SCROLL_PROBE_KEY, SCROLL_PROBE_STAMP) === null &&
        page.address() === null &&
        other.drafts() === null;
      const accountChangeCleared = signOutCleared && switchCleared;

      if (!cancelled) {
        latest.current.onChecks({ draftKept, notesScrollKept, mailScrollKept, accountChangeCleared, workspaceChangeCleared }, details);
      }
    };
    void run().catch((error: Error) => {
      if (!cancelled) latest.current.onError(error);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return <Surface />;
}

type Phase =
  | { kind: "prep" }
  | { kind: "trial"; index: number }
  | { kind: "checks" }
  | { kind: "done" };

function Harness({ trials, cycles, flags }: { trials: number; cycles: number; flags: readonly string[] }) {
  const [phase, setPhase] = useState<Phase>({ kind: "prep" });
  const [result, setResult] = useState<HarnessResult | null>(null);
  const samples = useRef<SwitchSample[]>([]);
  const checks = useRef<{ checks: BehaviourChecks; details: HarnessDetails } | null>(null);
  const started = useRef(performance.now());
  const startedAt = useRef(new Date().toISOString());

  const viewport = () => {
    const width = typeof window === "undefined" ? 0 : window.innerWidth;
    const height = typeof window === "undefined" ? 0 : window.innerHeight;
    return { width, height, phone: densityFor(width) === "compact" };
  };

  const finish = (error?: string) => {
    const built = buildHarnessResult({
      samples: samples.current,
      checks: checks.current?.checks ?? null,
      details: checks.current?.details ?? null,
      viewport: viewport(),
      flags,
      trials,
      cycles,
      startedAt: startedAt.current,
      durationMs: performance.now() - started.current,
      ...(error === undefined ? {} : { error }),
    });
    if (typeof window !== "undefined") (window as unknown as { __pageReturnHarnessResult?: HarnessResult }).__pageReturnHarnessResult = built;
    setResult(built);
    setPhase({ kind: "done" });
  };

  const failed = (error: Error) => finish(error.message);

  useEffect(() => {
    if (phase.kind !== "prep") return;
    // A reload starts empty; each cold trial does the same, so first-open Mail is cold again.
    clearPageMemory();
    setPhase({ kind: "trial", index: 0 });
  }, [phase.kind]);

  const nextTrial = (done: SwitchSample[]) => {
    samples.current = [...samples.current, ...done];
    if (phase.kind !== "trial") return;
    if (phase.index + 1 < trials) {
      clearPageMemory();
      setPhase({ kind: "trial", index: phase.index + 1 });
    } else {
      clearPageMemory();
      setPhase({ kind: "checks" });
    }
  };

  const doneChecks = (behaviour: BehaviourChecks, details: HarnessDetails) => {
    checks.current = { checks: behaviour, details };
    finish();
  };

  return (
    <View style={styles.harness}>
      {phase.kind === "trial" ? (
        <TrialSurface key={`trial-${phase.index}`} cycles={cycles} onSamples={nextTrial} onError={failed} />
      ) : null}
      {phase.kind === "checks" ? <CheckSurface key="checks" onChecks={doneChecks} onError={failed} /> : null}
      {phase.kind !== "done" ? (
        <View style={styles.status} pointerEvents="none" testID="page-return-status">
          <Text style={styles.statusWords}>
            {phase.kind === "trial" ? `trial ${phase.index + 1}/${trials}` : phase.kind === "checks" ? "checks" : "starting"}
          </Text>
        </View>
      ) : null}
      {phase.kind === "done" && result !== null ? (
        <View style={styles.result} testID="page-return-result">
          <Text style={styles.resultWords} selectable>
            {JSON.stringify(result, null, 2)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** Memory only: clearing both page-return maps simulates a fresh page load between cold trials. */
function clearPageMemory(): void {
  forgetPageReturn();
  forgetPageScrolls();
}

export function PageReturnMemoryFixture({
  flags,
  trials = DEFAULT_TRIALS,
  cycles = DEFAULT_CYCLES,
}: {
  flags?: string | null;
  trials?: number;
  cycles?: number;
}) {
  const on = useMemo(() => fixtureFlags({ flags: flags === undefined || flags === null ? FLAG : flags }), [flags]);
  const client = useMemo(() => createClient(on), [on]);
  return (
    <ConvexProvider client={client}>
      <Harness trials={Math.max(1, Math.round(trials))} cycles={Math.max(0, Math.round(cycles))} flags={on} />
    </ConvexProvider>
  );
}

const styles = StyleSheet.create({
  harness: { flex: 1, minHeight: 0, backgroundColor: "#f5f2ea" },
  root: { flex: 1, minHeight: 0 },
  stage: { flex: 1, minHeight: 0 },
  controls: { position: "absolute", top: 8, right: 8, flexDirection: "row", gap: 6 },
  key: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: "#1f2933" },
  keyWords: { color: "#ffffff", fontSize: 12, fontWeight: "600" },
  status: { position: "absolute", top: 8, left: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: "#1f2933" },
  statusWords: { color: "#ffffff", fontSize: 12 },
  result: { flex: 1, padding: 12 },
  resultWords: { fontSize: 12, color: "#1f2933" },
});
