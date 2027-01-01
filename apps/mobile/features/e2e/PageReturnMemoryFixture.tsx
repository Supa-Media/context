import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MAIL_HOME } from "../console/mail/page/mailAddress";
import { forgetPageReturn, pageReturnFor } from "../console/pageReturnMemory";
import { densityFor } from "../app/frame";
import { forgetPageScrolls } from "../console/panes/browsePane/pageScroll";
import { forgetContextCopies, forgetDepartedContexts, forgetLocalCopies, forgetSavedCopies } from "../offline/forget";
import { pointerType } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { fixtureFlags } from "./fixtureFlags";
import {
  Surface,
  FLAG,
  WORKSPACE,
  OTHER_WORKSPACE,
  READER,
} from "./PageReturnMemorySurface";
import {
  CHECK_TIMEOUT_MS,
  byTestId,
  click,
  mailChatReady,
  mailListReady,
  measureSwitch,
  nextFrame,
  noteScroller,
  noteScrollerElement,
  notesContentPresent,
  scrollToStable,
  typeInto,
  waitFor,
  waitLayoutSettled,
  waitScrollRestored,
} from "./pageReturnMemoryDom";
import {
  buildHarnessResult,
  type BehaviourChecks,
  type HarnessDetails,
  type HarnessResult,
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
 * **Protocol.** Each cold trial mounts the shell fresh with page-return memory cleared (a reload starts empty): it
 * waits for the synthetic note, measures first-open Mail (Notes→Mail), returns to Notes, then repeats warm
 * Notes→Mail→Notes cycles. A switch's time runs from the press to the first animation frame on which the destination's
 * content is on screen; every frame in that span is sampled and a frame with an empty content region is counted as a
 * blank frame. After the timing trials one check pass measures note/list scroll, keeps a typed Mail draft, verifies
 * both survive Notes→Mail→Notes, and runs the real account-change and workspace-change clears. Every wait in that pass
 * is for layout/content readiness, never a fixed sleep.
 *
 * Parameters: `flags` (default `app.page-return-memory`; comma-separated fixture allow-list), `trials` (default 12),
 * `cycles` (default 2). The result is written to `window.__pageReturnHarnessResult` and drawn as JSON at
 * `data-testid="page-return-result"`; `pageReturnHarness.mjs` opens this screen at both viewports and prints it.
 */

const SCROLL_PROBE_KEY = "harness:probe";
const SCROLL_PROBE_STAMP = "probe\u001f1";
const DEFAULT_TRIALS = 12;
const DEFAULT_CYCLES = 2;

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
      samples.push(await measureSwitch("mail", "first-open", mailListReady, () => click("page-return-to-mail")));
      samples.push(await measureSwitch("notes", "return", notesContentPresent, () => click("page-return-to-notes")));
      for (let cycle = 0; cycle < cycles; cycle += 1) {
        samples.push(await measureSwitch("mail", "return", mailListReady, () => click("page-return-to-mail")));
        samples.push(await measureSwitch("notes", "return", notesContentPresent, () => click("page-return-to-notes")));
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
      const notes = noteScroller();
      details.notesScroller = notes.name;
      const noteAt = noteScrollerElement(notes.name);
      await waitLayoutSettled(noteAt, CHECK_TIMEOUT_MS, "synthetic note layout");
      await scrollToStable(noteAt() as HTMLElement, 360, CHECK_TIMEOUT_MS, "synthetic note scroll");
      details.notesScrollBefore = (noteAt() as HTMLElement).scrollTop;

      click("page-return-to-mail");
      await waitFor(mailListReady, CHECK_TIMEOUT_MS, "Mail list");
      await waitLayoutSettled(() => byTestId("agent-mail-rows"), CHECK_TIMEOUT_MS, "Mail list layout");
      const rows = byTestId("agent-mail-rows");
      if (rows === null) throw new Error("no Mail list scroller");
      await scrollToStable(rows, 80, CHECK_TIMEOUT_MS, "Mail list scroll");
      details.mailScrollBefore = rows.scrollTop;

      click("page-return-to-notes");
      await waitFor(notesContentPresent, CHECK_TIMEOUT_MS, "Notes after Mail");
      details.notesScrollAfter = await waitScrollRestored(noteAt, details.notesScrollBefore, 2_000);
      const notesScrollKept = details.notesScrollBefore > 20 && Math.abs(details.notesScrollAfter - details.notesScrollBefore) <= 3;

      click("page-return-to-mail");
      await waitFor(mailListReady, CHECK_TIMEOUT_MS, "Mail list after return");
      details.mailScrollAfter = await waitScrollRestored(() => byTestId("agent-mail-rows"), details.mailScrollBefore, 2_000);
      const mailScrollKept = details.mailScrollBefore > 20 && Math.abs(details.mailScrollAfter - details.mailScrollBefore) <= 3;

      // 2. Open Marlow's chat, start a new topic if the composer asks for it, and type a draft. It must survive a
      // switch to Notes and back, with the last Mail address reopened.
      const marlow = [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].find((each) => (each.textContent ?? "").includes("Marlow"));
      if (marlow === undefined) throw new Error("no Marlow chat row in synthetic Mail");
      marlow.click();
      await waitFor(() => mailChatReady() || byTestId("agent-mail-new-topic") !== null, CHECK_TIMEOUT_MS, "Marlow chat");
      const newTopic = byTestId("agent-mail-new-topic");
      if (newTopic !== null) newTopic.click();
      await waitFor(() => byTestId("agent-mail-words") !== null, CHECK_TIMEOUT_MS, "Mail composer");
      const draft = `synthetic draft ${Date.now() % 100000}`;
      details.draftWords = draft;
      typeInto(byTestId("agent-mail-words"), draft);
      await waitFor(() => (byTestId("agent-mail-words") as HTMLTextAreaElement | null)?.value === draft, CHECK_TIMEOUT_MS, "typed Mail draft");
      await waitFor(() => {
        const kept = pageReturnFor(WORKSPACE, "private", READER).drafts();
        return kept !== null && Object.values(kept).some((each) => each.words === draft);
      }, CHECK_TIMEOUT_MS, "kept Mail draft");

      click("page-return-to-notes");
      await waitFor(notesContentPresent, CHECK_TIMEOUT_MS, "Notes before Mail return");
      click("page-return-to-mail");
      await waitFor(mailChatReady, CHECK_TIMEOUT_MS, "Mail chat after return");
      await waitFor(() => (byTestId("agent-mail-words") as HTMLTextAreaElement | null)?.value === draft, 2_000, "kept Mail draft after return").catch(() => {});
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

      // 4. Account change: signing out and switching account clear every workspace's kept page state. Fresh handles
      // are made after the workspace clears above, which ended the earlier ones.
      const signOutPage = pageReturnFor(WORKSPACE, "private", READER);
      const signOutOther = pageReturnFor(OTHER_WORKSPACE, "private", READER);
      signOutPage.keepDrafts({ "chat:probe": { subject: "", words: "synthetic probe draft" } });
      signOutPage.keepScroll(SCROLL_PROBE_KEY, 55, SCROLL_PROBE_STAMP);
      signOutPage.keepAddress({ ...MAIL_HOME, thread: "t_page" });
      signOutOther.keepDrafts({ "chat:probe": { subject: "", words: "other synthetic draft" } });
      signOutOther.keepAddress({ ...MAIL_HOME, thread: "t_other" });
      await forgetLocalCopies();
      details.accountClearCalls.push("forgetLocalCopies()");
      const signOutCleared =
        signOutPage.drafts() === null &&
        signOutPage.scroll(SCROLL_PROBE_KEY, SCROLL_PROBE_STAMP) === null &&
        signOutPage.address() === null &&
        signOutOther.drafts() === null &&
        signOutOther.address() === null;

      const switchPage = pageReturnFor(WORKSPACE, "private", READER);
      const switchOther = pageReturnFor(OTHER_WORKSPACE, "private", READER);
      switchPage.keepDrafts({ "chat:probe": { subject: "", words: "synthetic probe draft" } });
      switchPage.keepScroll(SCROLL_PROBE_KEY, 55, SCROLL_PROBE_STAMP);
      switchPage.keepAddress({ ...MAIL_HOME, thread: "t_page" });
      switchOther.keepDrafts({ "chat:probe": { subject: "", words: "other synthetic draft" } });
      await forgetSavedCopies();
      details.accountClearCalls.push("forgetSavedCopies()");
      const switchCleared =
        switchPage.drafts() === null &&
        switchPage.scroll(SCROLL_PROBE_KEY, SCROLL_PROBE_STAMP) === null &&
        switchPage.address() === null &&
        switchOther.drafts() === null;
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
  const styles = useThemedStyles(makeStyles);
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

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    harness: { flex: 1, minHeight: 0, backgroundColor: colors.ground },
    status: { position: "absolute", top: 8, left: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: colors.primaryFill },
    statusWords: { color: colors.primaryLabel, fontSize: pointerType.label },
    result: { flex: 1, padding: 12 },
    resultWords: { fontSize: pointerType.label, color: colors.text },
  });
