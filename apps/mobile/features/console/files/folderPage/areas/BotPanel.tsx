/**
 * One bot beside the Bots view: who it is and whose, what it did through Context, the areas it works in with its cap
 * on each, the routines of those areas, its mail, and a box to write to it (the owner, 2026-11-25, approving the
 * prototype). The box is mail, said so on it: a bot answers when it answers, and its thinking stays in its own app.
 *
 * Only its person changes where it works and its caps (the owner, 2026-11-25: "only they can assign their bots to
 * areas, adjust usage caps"); everyone else sees them. Refresh asks the bot, by mail, to send its name and logo again
 * (the owner's comment on the prototype: "should be a button to refresh the bot or something, have it update its
 * image and name if its changed"); Context never fetches a picture itself.
 *
 * Its layout is the compact panel Dev approved on 2026-12-12 (projects/bot-runner panel mock v3): its name and what it
 * is, one status line, its spend when Context runs it, then three tabs: Activity, Mail and Setup.
 */

import { appendMail } from "@context/shared/src/mail.cjs";
import { worksInLine } from "@context/shared/src/areaRoutines.cjs";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { CloseButton } from "../../../../design/components/CloseButton";
import { BackButton } from "../../../../design/components/BackButton";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { ViewSwitch } from "../../../../design/components/ViewSwitch";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { agoLabel, timeLabel } from "../../mail/model";
import { useMailRoute } from "../../../mailPage/MailRouteContext";
import type { ListNote } from "../../listBlock/model";
import type { PropertyChanges } from "../useFolderPage";
import { OwnerFace, type Face } from "../Glyphs";
import { firstMailNote, type Thread } from "./areaMail";
import { botMailNote, cardFacts, mailOfBot, routinesOfBot, type Bot, type Conversation } from "./bots";
import { BotSetup, setupPromptOf } from "./BotSetup";
import { BotPanelStatus } from "./BotPanelStatus";
import { BotWorksRows } from "./BotWorksRows";
import { botKindLine } from "./botKindLine";
import { headline } from "./botScorecard";
import { GoogleApproval } from "./GoogleSetup";
import { useGoogleLogin, useLinkedCodex } from "./linkedEnvironment";
import { HARNESS_LABEL, type RunSettings } from "@context/shared/src/botRunner.cjs";
import { TextLink } from "../../../../design/components/TextLink";
import { cardPresence, useBotHealth, useBotFeedback, useBotHookRow, useBotMail, useBotObligations, useBotScorecard } from "./botHealth";
import { BotScorecardView } from "./BotScorecardView";
import { BotHelpers } from "./BotHelpers";
import { helpersOf } from "./botHelpers";
import { helperOfBot, helperParts, helperWords } from "../../../faces/helperName";
import { runOfCard } from "./runSetup";
import { useBotPanelOrg } from "./botPanelOrg";
import { SeatMail } from "./SeatMail";
import { BotLimit, BotSpend } from "./BotSpend";
import { answeringNow, answersOf, type OwnComputer } from "./botAnswers";
import { BotAnswersRows } from "./BotAnswersRows";
import { BotFilesRows } from "./BotFilesRows";
import { BotWorkTab } from "./BotWorkTab";
import { useBotOnTex } from "./botsOnTex";
import { StatusWords } from "../../../../design/components/StatusWords";
import { BotRunRows, type RowAsk, type RowId } from "./BotRunRows";
import { lastRunNote, type HealthFix } from "./runHealth";
import { environmentFolderOf, environmentsIn } from "./environments";
import { useBotRun } from "./useBotRun";
import type { BotRunIO } from "./useBotRunIO";
import { noteStarted, refreshBot, refreshedThisSession, refreshesVersion, startedMail, subscribeRefreshes } from "./refreshBot";

export interface BotPanelProps {
  bot: Bot;
  root: string;
  notes: readonly ListNote[];
  conversations: readonly Conversation[];
  threads: ReadonlyMap<string, Thread>;
  width: number;
  canEdit: boolean;
  me?: string;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  create?: (path: string, text: string) => Promise<unknown>;
  /** Reads a note and saves it back with the version read: how Refresh adds a line to mail already there. */
  io?: { read(path: string): Promise<{ text: string; etag?: string }>; write(path: string, text: string, expectedEtag?: string): Promise<unknown> };
  /** The workspace's `@handle`, named in what Refresh asks. */
  workspace?: string;
  /** The workspace's id, for its saved webhooks in Setup; absent in a fixture. */
  workspaceId?: string;
  chooseMany: (target: string, changes: PropertyChanges, creates: boolean) => Promise<string | null>;
  open: (path: string) => void;
  onClose: () => void;
  /** The bot runner's IO, only while its flag is on for the reader: its spend and how it runs (`BotSpend.tsx`). */
  run?: BotRunIO;
  /** Drawn as the page on a phone: a Back to the list in place of Close (the bot runner mocks, fix 6). */
  back?: string;
  /** Opens one of its person's environments in the Bots page's editor (null for a new one). */
  editEnvironment?: (name: string | null) => void;
  /** Opens a helper's thread, its chat, from the Helpers line (the Bots page); absent, it opens in Agent Mail. */
  openHelper?: (path: string) => void;
  /** Opens the reader's chat with it in this panel's place (the Bots page's side panel); absent, its button is Mail. */
  openChat?: () => void;
}

type Tab = "activity" | "mail" | "seats" | "setup";

export function BotPanel({ bot, root, notes, conversations, threads, width, canEdit, me, faceOf, label, create, io, workspace, workspaceId, chooseMany, open, onClose, run, back, editEnvironment, openHelper, openChat }: BotPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const linkedCodex = useLinkedCodex();
  const loginId = useGoogleLogin();
  const [tab, setTab] = useState<Tab>(linkedCodex ? "setup" : "activity");
  const org = useBotPanelOrg();
  const seats = org?.seats ?? null;
  // Mail goes to its seat first, the bot second, where the office knows its seats.
  const [mailTo, setMailTo] = useState<string | null>(null);
  const seatTo = org === null || org.mailSeats.length === 0 ? null : (org.mailSeats.find((s) => s.id === mailTo) ?? (mailTo === "bot" ? null : org.mailSeats[0]!));
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [numbers, setNumbers] = useState(false);
  const mail = mailOfBot(bot, conversations);
  // Its health, from its webhook's last call or its last check-in, and its routines' answers (`botHealth.tsx`).
  const health = useBotHealth(bot.slug, bot.card.reach, cardPresence(bot.card));
  const waiting = useBotMail(bot.slug);
  const scorecard = useBotScorecard(bot.slug);
  const feedback = useBotFeedback(bot.slug);
  const obligations = useBotObligations(bot.slug);
  const routines = routinesOfBot(bot, root, notes);
  // What its card states: its same-owner backup (agent mail v2, change 7).
  const facts = cardFacts(bot, root, notes);
  // Its helpers: the sessions it started for deep work, each named "<helper> via <bot>" (`botHelpers.ts`).
  const helpers = helpersOf(bot, notes);
  // A mail name that is one of this bot's helpers, named as it is shown (its bot's name, "Grok Bot"), else null.
  const helperName = (name: string | null | undefined) => (helperOfBot(helperParts(name), bot.slug) ? helperWords(name, bot.name) : null);
  const mine = me === undefined ? null : botMailNote(bot, me);
  const hasMine = mine !== null && (notes.some((note) => note.path === mine) || sent === mine || startedMail(mine));
  const canWrite = canEdit && create !== undefined && me !== undefined && mine !== null;
  const editsCaps = canEdit && bot.mine;
  const hookRow = useBotHookRow(bot.slug);
  const mayChange = canEdit && (bot.mine || hookRow?.canReplace === true);
  // The runner's status; nothing new is drawn until it answers `on` (`useBotRun.ts`).
  const runner = useBotRun(run, bot.slug);
  const live = run !== undefined && runner.status?.on === true ? runner.status : null;
  const [saved, setSaved] = useState<{slug:string; run:RunSettings} | null>(null);
  const settings = saved?.slug === bot.slug ? saved.run : bot.run ?? runOfCard({}, bot.card.bot);
  useEffect(() => {
    if (saved && (saved.slug !== bot.slug || (saved.run.harness === bot.run?.harness && saved.run.model === bot.run.model))) setSaved(null);
  },[bot.run,bot.slug,saved]);
  // A bot on Tex's system has its own Setup, Activity and status line, and none of the bot runner's (SUPA-367).
  const cardProps = notes.find((note) => note.path === bot.card.path)?.properties as Record<string, unknown> | undefined;
  const onTex = useBotOnTex(cardProps);
  const computers = useOwnComputers(run, onTex && bot.mine);
  // Its Activity or Setup holds the view's one solid button while a row there is open.
  const [solidBelow, setSolidBelow] = useState(false);
  const managed = !onTex && live !== null && settings.runsOn === "cloudflare";
  // What its card says, before and whatever the runner answers: a Context managed bot is never drawn as a webhook bot
  // while the runner is asked or can't be reached (Dev, 2026-12-13, of Urkel's panel showing its old Cursor webhook).
  const managedCard = !onTex && settings.runsOn === "cloudflare";
  // The numbered steps show on Setup only once the status line's fix asks for them (Set it up again, Show it).
  const [stepsShown, setStepsShown] = useState(false);
  // Once it is working again, the next problem asks for them again.
  useEffect(() => {
    if (health?.bad !== true) setStepsShown(false);
  }, [health?.bad]);
  const showSteps = () => {
    setStepsShown(true);
    setTab("setup");
  };
  const writeRun = (changes: PropertyChanges) => chooseMany(bot.card.path, changes, false);
  // The status line's fix for its cause: a Setup row opened, the newest run's transcript, or a fresh workspace.
  const [ask, setAsk] = useState<RowAsk | null>(linkedCodex ? {row:"harness",n:1} : null);
  const fix = (how: HealthFix) => {
    if (how === "fresh") return runner.startFresh();
    if (how === "last-run") return open(lastRunNote(bot.card.path, notes.map((note) => note.path)) ?? bot.card.path);
    setTab("setup");
    setAsk({ row: how === "reconnect" ? "billing" : "keys", reconnect: how === "reconnect", n: (ask?.n ?? 0) + 1 });
  };
  // A conversation opens in Agent Mail where the console has it, else as its note (Dev2, 2026-11-26).
  const mailRoute = useMailRoute();
  const openMail = (path: string) => (mailRoute === undefined ? open(path) : mailRoute.openThread(path));

  // What the bot itself said, newest first: its activity through Context.
  const activity = mail
    .map((each) => ({ each, last: threads.get(each.path)?.last ?? null }))
    .filter(({ last }) => last !== null)
    .sort((a, b) => (b.last?.at ?? "").localeCompare(a.last?.at ?? ""));
  const lastRun = managed ? lastRunNote(bot.card.path, notes.map((note) => note.path)) : null;

  const send = async (text: string) => {
    if (!canWrite || mine === null || me === undefined || create === undefined) return;
    if (hasMine) return openMail(mine);
    const note = firstMailNote(bot.name, me, text);
    if ("error" in note) return setProblem(note.error);
    try {
      await create(mine, note.text);
      setProblem(null);
      setSent(mine);
    } catch {
      setProblem("That didn't send. Try again.");
    }
  };

  const manual = managed && editsCaps && live?.manual && live.run.state !== "paused" && live.run.state !== "off" ? run : undefined;
  const [waking, setWaking] = useState(false);
  const [wakeSent, setWakeSent] = useState(false);
  const wake = async () => {
    if (manual === undefined || waking) return;
    setWaking(true);
    setProblem(null);
    try {
      const answer = await manual.wake(bot.slug);
      if ("error" in answer) return setProblem(answer.error);
      setWakeSent(true);
    } finally {
      setWaking(false);
    }
  };
  useEffect(() => {
    if (!wakeSent) return;
    const timer = setTimeout(() => setWakeSent(false), 8_000);
    return () => clearTimeout(timer);
  }, [wakeSent]);

  const mailIO = io ?? manual?.mail;
  const sendUrgent = async (text: string) => {
    if (!manual || !mine || !create || !me || !mailIO) return false;
    try {
      if (!hasMine && !startedMail(mine)) {
        await create(mine, `# Mail with ${bot.name}\n`);
        noteStarted(mine);
      }
      const current = await mailIO.read(mine);
      if (!current.etag) throw new Error();
      const ticket = await manual.urgent(bot.slug);
      if ("error" in ticket) {
        setProblem(ticket.error);
        return false;
      }
      if (ticket.path !== mine || ticket.sender !== me.toLowerCase()) throw new Error();
      const note = appendMail(current.text, {
        kind: "mail", from: ticket.sender, to: bot.slug, at: ticket.at, mailKind: "interrupt", text,
      });
      if (note.error !== undefined) {
        setProblem(note.error);
        return false;
      }
      let next = current.text;
      for (const change of [...note.changes].sort((a, b) => b.from - a.from)) {
        next = next.slice(0, change.from) + change.insert + next.slice(change.to);
      }
      await mailIO.write(mine, next, current.etag);
      setProblem(null);
      setSent(mine);
      return true;
    } catch {
      setProblem("Couldn't confirm delivery. Check your mail before trying again.");
      return false;
    }
  };

  // Refresh mails the bot its setup again and stays here (Dev, 2026-11-26: "clicking on refresh here keeps you on
  // the page"): a line added to the reader's mail with it, or that mail started. It can go again any time, and says
  // when it last went (Dev, 2026-11-26: "show the last time it was refreshed, and also allow it to send more than once").
  // When it last went is this bot's own: what this session sent it, else the newest Refresh in its mail (Dev2,
  // 2026-11-27: refreshing one bot showed the others as refreshed too, from one time kept for the whole panel).
  useSyncExternalStore(subscribeRefreshes, refreshesVersion, refreshesVersion);
  const [refreshing, setRefreshing] = useState(false);
  const lastRefreshed = [refreshedThisSession(bot.slug) ?? null, ...mail.map((each) => threads.get(each.path)?.refreshedAt ?? null)]
    .filter((at): at is string => typeof at === "string" && !Number.isNaN(Date.parse(at)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const refresh = async () => {
    if (refreshing || !canWrite || mine === null || me === undefined || create === undefined) return;
    if (hasMine && io === undefined) return openMail(mine);
    setRefreshing(true);
    try {
      const sentNow = await refreshBot(bot, { me, ...(workspace === undefined ? {} : { workspace }), exists: hasMine, create, ...(io === undefined ? {} : { io }) });
      if ("error" in sentNow) return setProblem(sentNow.error);
      if (sentNow.started) {
        noteStarted(sentNow.path);
        setSent(sentNow.path);
      }
      setProblem(null);
    } finally {
      setRefreshing(false);
    }
  };

  const setCap = async (folder: string, raw: string) => {
    const cap = raw.trim() === "" ? null : Number(raw.replace("%", "").trim());
    if (cap !== null && (!Number.isInteger(cap) || cap < 0 || cap > 100)) return setProblem("A cap is a whole percent from 0 to 100, or empty for none.");
    const lines = bot.areas.map((area) => worksInLine({ area: area.folder, cap: area.folder === folder ? cap : area.cap }));
    setProblem(await chooseMany(bot.card.path, [["works_in", lines]], false));
  };

  // How it runs, split across Setup's three groups as the approved mock has them; someone else's bot reads them.
  const runRows = (only: readonly RowId[], settingsNow: RunSettings = settings) =>
    live === null || run === undefined ? null : (
      <BotRunRows onSwitched={value => setSaved({slug:bot.slug,run:value})} slug={bot.slug} run={settingsNow} environment={bot.environment ?? null} sealedKey={live.key} io={run} write={writeRun} onSealed={runner.sealed} environments={environmentsIn(environmentFolderOf(bot.card.path), notes)} {...(editEnvironment === undefined ? {} : { onEditEnvironment: editEnvironment })} workspace={live.run.workspace} fresh={runner} ask={ask} only={only} readOnly={!editsCaps} />
    );
  const howRows =
    live === null || run === undefined ? null : (
      <>
        {runRows(["harness", "model", "billing", "runs_on"])}
        {managed ? <BotLimit run={settings} now={live.run} editable={editsCaps} onLimit={(dollars) => writeRun([["daily_limit", String(dollars)]])} /> : null}
      </>
    );
  // Pause stops the runner starting it (`botRunner/gate.js` reads the card's `paused`); Resume clears it.
  const cardPaused = cardProps?.paused === "true";
  const pauseToggle = async () => setProblem(await chooseMany(bot.card.path, [["paused", cardPaused ? null : "true"]], false));
  const setupFirst = !onTex && !managedCard && mayChange && (health?.state === "not set up" || health?.state === "not checking");
  const answers = answersOf(cardProps);
  const texNow = onTex ? answeringNow(answers, cardPaused, computers, bot.mine) : null;
  // Its plan's sign-in for Context cloud is its environment's, so the row shows wherever the cloud may answer for it.
  const cloudMayAnswer = answers.with === "own" && !answers.onlyMine;
  const kind = onTex ? (bot.mine ? "Your bot" : bot.whose ? `${bot.whose}’s bot` : "Bot") : botKindLine({ bot: bot.card.bot, reach: bot.card.reach, checksEvery: bot.card.checksEvery ?? null, managed: managedCard ? HARNESS_LABEL[settings.harness] : null, hooked: hookRow !== null && hookRow !== undefined, whose: bot.mine ? null : bot.whose || null });
  const prompt = setupPromptOf(bot, hookRow !== null && hookRow !== undefined ? "webhook" : bot.card.reach === "mail" || (bot.card.reach !== "webhook" && health?.via === "check") ? "check" : "webhook", workspace, bot.card.path);
  const week = scorecard === undefined ? null : headline(scorecard, "week");
  const unreplied = waiting?.unreplied ?? 0;
  const tabs: readonly { value: Tab; label: string }[] = [
    { value: "activity", label: "Activity" },
    { value: "mail", label: unreplied > 0 ? `Mail · ${unreplied}` : "Mail" },
    ...(seats === null ? [] : [{ value: "seats" as const, label: "Seats" }]),
    { value: "setup", label: "Setup" },
  ];

  // What the bot said through Context, and who is working for it: every bot's Activity, and a Tex bot's until its work
  // list can be read.
  const activityToday = (
    <>
      {/* What it has working for it now, one quiet line; absent for a bot that has never had a helper. */}
      <BotHelpers helpers={helpers} now={Date.now()} open={openHelper ?? openMail} />
      {activity.length === 0 ? (
        <Text variant="treeMeta" style={styles.muted}>Nothing yet.</Text>
      ) : (
        activity.map(({ each, last }) => {
          const who = last?.from === bot.slug || last?.from === bot.name.toLowerCase().replace(/\s+/g, "-") ? "Wrote" : helperName(last?.from) !== null ? `${helperName(last?.from)} wrote` : "Got mail";
          return (
            <Pressable key={each.path} role="button" onPress={() => openMail(each.path)} style={styles.line} accessibilityLabel={`${who} in ${each.placeTitle}: ${last?.text ?? ""}`}>
              <Text variant="treeMeta" style={styles.when} numberOfLines={1}>{last ? agoLabel(last.at) : ""}</Text>
              <Text variant="tree" style={styles.lineText} numberOfLines={1}>
                {`${who} in ${each.placeTitle}`}
                <Text variant="tree" style={styles.muted}>{last?.text ? ` · ${last.text}` : ""}</Text>
              </Text>
            </Pressable>
          );
        })
      )}
      {lastRun === null ? null : <TextLink label="Last run" onPress={() => open(lastRun)} testID="bot-panel-last-run" />}
    </>
  );

  return (
    <View style={[styles.panel, { width: "100%", maxWidth: width }]} testID="bot-panel">
      {back === undefined ? null : (
        <BackButton alone to={back} onPress={onClose} touch testID="bot-panel-back" />
      )}
      {loginId && editsCaps && run?.managed?<GoogleApproval key={loginId} loginId={loginId} bot={bot.slug} request={run.managed}/>:null}
      <View style={styles.head}>
        {/* Its card picture, large, as the approved office panel mock draws it (Dev2, Dec 16, 2026). */}
        <View style={styles.card}>
          <OwnerFace face={faceOf(bot.name)} size={56} />
        </View>
        <View style={styles.headText}>
          <Text variant="paneTitle" role="heading" aria-level={2} numberOfLines={2}>
            {bot.name}
          </Text>
          <Text variant="treeMeta" style={styles.muted} numberOfLines={2} testID="bot-panel-kind">
            {kind}
          </Text>
          {managed && (settings.harness==="antigravity" || live?.active?.harness==="antigravity") ? <>
            {live?.active?<Text variant="treeMeta" style={styles.muted}>Running · {live.active.model}</Text>:null}
            <Text variant="treeMeta" style={styles.muted}>Next run · {settings.model||"Choose a model"}</Text>
          </>:null}
        </View>
        {back !== undefined ? null : (
          <CloseButton onPress={onClose} testID="bot-panel-close" />
        )}
      </View>

      {/* How it is doing, first, for everyone who can see it (Dev, 2026-11-27): one word, why, and its one fix. */}
      <View style={styles.top}>
        {texNow !== null ? (
          <StatusWords tone={texNow.tone} variant="tree" testID="bot-panel-status">{texNow.words}</StatusWords>
        ) : <BotPanelStatus bot={bot} health={health} live={managed ? live : null} asking={run !== undefined && runner.status === undefined} fresh={runner} onFix={fix} mayChange={mayChange} prompt={prompt} showSetup={() => setTab("setup")} showSteps={showSteps} lastCallAt={hookRow?.lastCallAt ?? null} managedCard={managedCard && run !== undefined} />}
        {managed && live !== null ? <BotSpend run={settings} now={live.run} editable={editsCaps} onRaise={runner.raise} /> : null}
        <View style={styles.acts}>
          {/* One solid button a view: while its status shows its first setup step, that step is the solid one. */}
          {/* Nothing reaches a bot that isn't set up, so it has no Chat until it is. */}
          {openChat !== undefined ? setupFirst ? null : (
            <Button kind={tab === "mail" || solidBelow ? "quiet" : "primary"} label="Chat" accessibilityLabel={`Chat with ${bot.name}`} onPress={openChat} testID="bot-panel-chat" />
          ) : (
            <Button kind={setupFirst || tab === "mail" || solidBelow ? "quiet" : "primary"} label={`Mail ${bot.name}`} onPress={() => setTab("mail")} testID="bot-panel-mail" />
          )}
          {manual ? <Button kind="quiet" label={waking ? "Waking…" : wakeSent ? "Wake requested" : "Wake now"} disabled={waking || wakeSent} onPress={() => void wake()} testID="bot-panel-wake" /> : null}
          {(managed || onTex) && editsCaps ? <Button kind="quiet" label={cardPaused ? "Resume" : "Pause"} onPress={() => void pauseToggle()} testID="bot-panel-pause" /> : null}
        </View>
      </View>

      <View style={styles.tabs}>
        <ViewSwitch options={tabs} value={tab} onChange={setTab} label="Bot details" optionTestID={(value) => `bot-panel-tab-${value}`} />
      </View>

      {tab === "activity" ? (
        <View style={styles.body}>
          {/* How much it is asked and how it answers, in one line; pressed, the full scorecard (projects/bot-scorecard). */}
          {week === null ? null : (
            <Pressable onPress={() => setNumbers(!numbers)} accessibilityRole="button" aria-expanded={numbers} style={styles.week} testID="bot-panel-week">
              <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
                {week.typical === "–" ? week.line : `${week.line} · ${week.typical} typical reply`}
              </Text>
            </Pressable>
          )}
          {numbers ? <BotScorecardView card={scorecard} feedback={feedback} obligations={obligations} now={Date.now()} open={open} /> : null}
          {onTex ? <BotWorkTab io={run} bot={bot} mayAct={editsCaps} onSolid={setSolidBelow} otherwise={activityToday} /> : activityToday}
        </View>
      ) : null}

      {tab === "mail" ? (
        <View style={styles.body}>
          {org !== null && org.mailSeats.length > 0 ? (
            <ViewSwitch
              options={[...org.mailSeats.map((s) => ({ value: s.id, label: s.title })), { value: "bot", label: `${bot.name} directly` }]}
              value={seatTo?.id ?? "bot"}
              onChange={setMailTo}
              label="Mail to"
              optionTestID={(value) => `bot-panel-mail-to-${value}`}
            />
          ) : null}
          {seatTo !== null && org !== null ? (
            <SeatMail key={seatTo.id} seat={seatTo} holder={bot.name} send={org.mailSeat} open={openMail} quiet={setupFirst} />
          ) : canWrite && mine !== null ? (
            <Composer bot={bot} hasMine={hasMine} reach={onTex ? "tex" : (health?.via ?? "none")} onSend={send} />
          ) : null}
          {manual && canWrite && mailIO ? <UrgentMail key={bot.slug} send={sendUrgent} /> : null}
          {sent === null ? null : <Text variant="treeMeta" style={styles.muted} testID="bot-panel-sent">Sent. Its answer comes back in the same note.</Text>}
          {mail.length === 0 ? (
            sent === null ? <Text variant="treeMeta" style={styles.muted}>No mail yet.</Text> : null
          ) : (
            mail.map((each) => {
              const last = threads.get(each.path)?.last;
              const helper = each.mine ? null : helperName(each.sender);
              return (
                <Pressable key={each.path} role="button" onPress={() => openMail(each.path)} style={styles.line} testID={`bot-panel-mail-${each.path}`}>
                  <OwnerFace face={each.mine ? { kind: "person", name: "You" } : helper !== null ? { kind: "helper", helper: helper.split(" ")[0]!, via: faceOf(bot.name) } : faceOf(each.sender)} size={18} />
                  <View style={styles.lineText}>
                    <Text variant="tree" style={styles.strong} numberOfLines={1}>{`${each.mine ? "You" : (helper ?? each.sender)} ↔ ${each.with === null ? "nobody" : label(each.with)}`}</Text>
                    <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
                      {last ? `${helperName(last.from) ?? last.from}: ${last.text}` : each.placeTitle}
                    </Text>
                  </View>
                </Pressable>
              );
            })
          )}
        </View>
      ) : null}

      {tab === "seats" && seats !== null ? <View style={styles.seats}>{seats}</View> : null}
      {tab === "setup" ? (
        <View>
          {/* Setup is the bot's, so it lives here and not on each area it holds (Dev, 2026-11-27). */}
          {onTex ? (
            <BotAnswersRows bot={bot.name} props={cardProps ?? {}} computers={computers} readOnly={!editsCaps} write={writeRun} onEditing={setSolidBelow} />
          ) : (
            <BotSetup
              bot={bot}
              health={health}
              canEdit={canEdit}
              cardPath={bot.card.path}
              chooseMany={chooseMany}
              cloud={managedCard}
              compact
              steps={stepsShown}
              {...(howRows === null ? {} : { runRows: howRows })} {...(workspace === undefined ? {} : { workspace })} {...(workspaceId === undefined ? {} : { workspaceId })} />
          )}
          <BotWorksRows bot={bot} routines={routines} editsCaps={editsCaps} setCap={(folder, raw) => void setCap(folder, raw)} open={open} lead={onTex ? (cloudMayAnswer ? runRows(["environment"], { ...settings, runsOn: "cloudflare" }) : null) : runRows(["environment", "workspace"])} />
          {onTex ? <BotFilesRows card={bot.card.path} notes={notes} open={open} /> : null}
          <Text variant="treeMeta" style={styles.group}>Mail</Text>
          {onTex ? null : runRows(bot.mine ? ["batch", "box", "helpers", "keys"] : ["batch", "box", "helpers"])}
          <View style={styles.fact} testID="bot-panel-card">
            <Text variant="tree" style={styles.factLabel}>Backup</Text>
            <Text variant="tree" style={facts.backupRefused === null ? styles.strong : styles.warn} numberOfLines={2}>
              {facts.backup === null ? "None" : facts.backupRefused === null ? facts.backup : `${facts.backup}, ignored: ${facts.backupRefused}`}
            </Text>
          </View>
          <View style={styles.foot}>
            <Text variant="treeMeta" style={styles.lock} testID="bot-panel-whose">
              {bot.mine ? (managed ? "Changes apply on its next run." : "") : `Only ${bot.whose || "its person"} changes its setup.`}
            </Text>
            {/* Refresh is mail to the bot: with no webhook and no check-ins nothing would reach it. */}
            {canWrite && health?.state !== "not set up" ? (
              <View style={styles.refreshBox}>
                <Button label={refreshing ? "Sending…" : "Refresh name and logo"} kind="quiet" size="sm" onPress={() => void refresh()} disabled={refreshing} accessibilityLabel={`Ask ${bot.name} to refresh its setup, name and logo`} testID="bot-panel-refresh" />
                {lastRefreshed !== undefined ? (
                  <Text variant="treeMeta" style={styles.muted} numberOfLines={1} testID="bot-panel-refreshed">
                    {`Refreshed ${timeLabel(lastRefreshed)}`}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {problem === null ? null : <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text>}
    </View>
  );
}

function UrgentMail({ send }: { send: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    if (await send(text)) {
      setText("");
      setOpen(false);
    }
    setBusy(false);
  };
  if (!open) return <Button size="lg" label="Urgent mail" onPress={() => setOpen(true)} testID="bot-panel-urgent" />;
  return (
    <>
      <TextField label="What needs immediate attention?" value={text} onChangeText={setText} editable={!busy} testID="bot-urgent-input" />
      <Button size="lg" label={busy ? "Sending…" : "Send urgent mail"} kind="quiet" disabled={busy || !text.trim()} onPress={() => void submit()} testID="bot-urgent-send" />
      <TextLink label="Cancel" disabled={busy} onPress={() => setOpen(false)} />
    </>
  );
}

/** Its person's computers, for the Computer row and the status line: undefined while read, null when they couldn't be. */
function useOwnComputers(run: BotRunIO | undefined, on: boolean): readonly OwnComputer[] | null | undefined {
  const read = run?.computers;
  const [computers, setComputers] = useState<readonly OwnComputer[] | null | undefined>(undefined);
  useEffect(() => {
    if (!on || read === undefined) return;
    let live = true;
    void read().then((next) => live && setComputers(next), () => live && setComputers(null));
    return () => {
      live = false;
    };
  }, [on, read]);
  return computers;
}

/** The box to write to the bot: mail, and it says so. */
function Composer({ bot, hasMine, reach, onSend }: { bot: Bot; hasMine: boolean; reach: "webhook" | "check" | "tex" | "none"; onSend: (text: string) => Promise<void> }) {
  const styles = useThemedStyles(makeStyles);
  const [text, setText] = useState("");
  const go = () => {
    if (!hasMine && text.trim() === "") return;
    void onSend(text).then(() => setText(""));
  };
  return (
    <View style={styles.composer} testID="bot-panel-composer">
      {hasMine ? (
        <Button label={`Open your mail with ${bot.name}`} kind="quiet" size="sm" onPress={go} testID="bot-panel-open-mail" />
      ) : (
        <View style={styles.write}>
          <TextField label={`Mail ${bot.name}`} labelHidden size="sm" containerStyle={styles.flexField} value={text} onChangeText={setText} onSubmitEditing={go} accessibilityLabel={`Mail ${bot.name}`} placeholder={`Mail ${bot.name}…`} testID="bot-panel-input" />
          <Button label="Send" kind="primary" size="lg" style={{ alignSelf: "center" }} onPress={go} testID="bot-panel-send" />
        </View>
      )}
      <Text variant="treeMeta" style={styles.muted} testID="bot-panel-mail-note">
        {`Mail, not a chat. ${reach === "webhook" ? "Its webhook is told now" : reach === "check" ? "It sees this at its next check-in" : reach === "tex" ? "Its answer comes back in the same note" : "It gets this once it is set up"}.`}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { gap: space.x3 },
    head: { flexDirection: "row", alignItems: "flex-start", gap: space.x3 },
    card: { width: 72, height: 72, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    acts: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    seats: { flex: 1, minHeight: 0 },
    headText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    title: { fontSize: pointerType.lede, fontWeight: "600", color: colors.text },
    strong: { color: colors.text },
    muted: { color: colors.muted },
    warn: { color: colors.warnText },
    problem: { color: colors.critText },
    body: { gap: space.x1 },
    top: { gap: space.x2 },
    tabs: { borderBottomWidth: 1, borderBottomColor: colors.line },
    week: { alignSelf: "flex-start", paddingBottom: space.x1 },
    line: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 32 },
    lineText: { flexGrow: 1, flexShrink: 1, minWidth: 0, color: colors.text },
    when: { color: colors.muted, width: 72, flexShrink: 0 },
    group: { color: colors.text2, fontWeight: "600", paddingTop: space.x3, paddingBottom: space.x1 },
    fact: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32 },
    factLabel: { flexGrow: 1, flexShrink: 0 },
    trail: { width: 12 },
    foot: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingTop: space.x4 },
    lock: { flexGrow: 1, flexShrink: 1, color: colors.muted },
    refreshBox: { alignItems: "flex-end", gap: 2, flexShrink: 0 },
    composer: { gap: space.x1, paddingBottom: space.x2 },
    write: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    flexField: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  });
