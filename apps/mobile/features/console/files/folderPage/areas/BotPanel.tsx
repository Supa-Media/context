/**
 * A bot's panel from the Bots page, its own page and the office: the same panel Agent Mail opens beside its chat
 * (`agentMail/parts/BotDetails.tsx`; Seyi, 2026-12-24: "can we use the same bot panel as the /mail page?"). This file
 * says what the page knows of the bot as a `BotView`, and adds what only this page can change, under More settings:
 * how it is reached, where it works with its caps, its routines, its scorecard, its backup and Refresh.
 *
 * Only its person changes where it works and its caps (the owner, 2026-11-25: "only they can assign their bots to
 * areas, adjust usage caps"); everyone else sees them. Refresh asks the bot, by mail, to send its name and logo again;
 * Context never fetches a picture itself.
 */

import { worksInLine } from "@context/shared/src/areaRoutines.cjs";
import { botSign, type BotSign } from "@context/shared/src/botSign.cjs";
import { HARNESS_LABEL, type RunSettings } from "@context/shared/src/botRunner.cjs";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { BackButton } from "../../../../design/components/BackButton";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { ViewSwitch } from "../../../../design/components/ViewSwitch";
import { layout, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { OUTSIDE_HINT, POSITIONS, filesOf, outsideFacts, seatsOf, statusOf } from "../../../agentMail/live/botFiles";
import { CloseKey } from "../../../agentMail/parts/Bits";
import { BotDetails, type PanelLink } from "../../../agentMail/parts/BotDetails";
import { useMailLook } from "../../../agentMail/parts/look";
import { Section } from "../../../agentMail/parts/Section";
import type { BotView } from "../../../agentMail/ports";
import { MAIL_HOME } from "../../../mailPage/mailAddress";
import { useMailRoute } from "../../../mailPage/MailRouteContext";
import { timeLabel } from "../../mail/model";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import type { PropertyChanges } from "../useFolderPage";
import { OwnerFace, type Face } from "../Glyphs";
import type { Thread } from "./areaMail";
import { botMailNote, cardFacts, mailOfBot, routinesOfBot, type Bot, type Conversation } from "./bots";
import { BotSetup, setupPromptOf } from "./BotSetup";
import { BotPanelStatus } from "./BotPanelStatus";
import { BotWorksRows } from "./BotWorksRows";
import { botKindLine } from "./botKindLine";
import { headline } from "./botScorecard";
import { GoogleApproval } from "./GoogleSetup";
import { useGoogleLogin, useLinkedCodex } from "./linkedEnvironment";
import { cardPresence, useBotHealth, useBotFeedback, useBotHookRow, useBotMail, useBotObligations, useBotScorecard } from "./botHealth";
import { BotScorecardView } from "./BotScorecardView";
import { helpersOf } from "./botHelpers";
import { runOfCard } from "./runSetup";
import { useBotPanelOrg, type BotPanelOrg } from "./botPanelOrg";
import { SeatMail } from "./SeatMail";
import { BotRunRows, type BotRunRowsProps, type RowAsk } from "./BotRunRows";
import { lastRunNote, type HealthFix } from "./runHealth";
import { environmentFolderOf, environmentsIn } from "./environments";
import { useBotRun } from "./useBotRun";
import type { BotRunIO } from "./useBotRunIO";
import { useNotesIn } from "./useNotesIn";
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
  /** Opens a helper's thread, its chat, from Helpers (the Bots page); absent, it opens in Agent Mail. */
  openHelper?: (path: string) => void;
  /** Opens the reader's chat with it (the Bots page); absent, their mail with it opens in Agent Mail. */
  openChat?: () => void;
  /** Opens its own page; absent there. */
  openPage?: () => void;
  /** Drawn as its own page, whose title already says its name: no Close and no name of its own. */
  page?: boolean;
  /** Reads the folders the page's notes don't hold: its memory, and the positions it holds. */
  source?: FolderListSource;
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

export function BotPanel({ bot, root, notes, conversations, threads, width, canEdit, me, faceOf, create, io, workspace, workspaceId, chooseMany, open, onClose, run, back, editEnvironment, openHelper, openChat, openPage, page: onPage = false, source }: BotPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const { compact } = useMailLook();
  const linkedCodex = useLinkedCodex();
  const loginId = useGoogleLogin();
  const org = useBotPanelOrg();
  // The office draws a bot's page inside its side panel, where nothing else says its name or closes it.
  const page = onPage && org === null;
  const [problem, setProblem] = useState<string | null>(null);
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
  const beyond = useNotesIn(source, [folderOf(bot.card.path), POSITIONS]);
  const seats = useMemo(() => seatsOf(bot, beyond ?? []), [bot, beyond]);
  const files = useMemo(() => filesOf(bot, seats, [...notes, ...(beyond ?? [])]), [bot, seats, notes, beyond]);
  const mine = me === undefined ? null : botMailNote(bot, me);
  const hasMine = mine !== null && (notes.some((note) => note.path === mine) || startedMail(mine));
  const canWrite = canEdit && create !== undefined && me !== undefined && mine !== null;
  const editsCaps = canEdit && bot.mine;
  const hookRow = useBotHookRow(bot.slug);
  const hooked = hookRow !== null && hookRow !== undefined;
  const mayChange = canEdit && (bot.mine || hookRow?.canReplace === true);
  // The runner's status; nothing new is drawn until it answers `on` (`useBotRun.ts`).
  const runner = useBotRun(run, bot.slug);
  const live = run !== undefined && runner.status?.on === true ? runner.status : null;
  const [saved, setSaved] = useState<{ slug: string; run: RunSettings } | null>(null);
  const settings = saved?.slug === bot.slug ? saved.run : (bot.run ?? runOfCard({}, bot.card.bot));
  useEffect(() => {
    if (saved && (saved.slug !== bot.slug || (saved.run.harness === bot.run?.harness && saved.run.model === bot.run.model))) setSaved(null);
  }, [bot.run, bot.slug, saved]);
  // What its card says, before and whatever the runner answers: a Context managed bot is never drawn as a webhook bot
  // while the runner is asked or can't be reached (Dev, 2026-12-13, of Urkel's panel showing its old Cursor webhook).
  const managedCard = settings.runsOn === "cloudflare";
  const managed = live !== null && managedCard;
  // The numbered steps show under More settings only once the status line's fix asks for them (Set it up again, Show it).
  const [stepsShown, setStepsShown] = useState(false);
  // Once it is working again, the next problem asks for them again.
  useEffect(() => {
    if (health?.bad !== true) setStepsShown(false);
  }, [health?.bad]);
  const [askMore, setAskMore] = useState(0);
  const showMore = () => setAskMore((n) => n + 1);
  const showSteps = () => {
    setStepsShown(true);
    showMore();
  };
  const writeRun = (changes: PropertyChanges) => chooseMany(bot.card.path, changes, false);
  // The status line's fix for its cause: a run row opened, the newest run's transcript, or a fresh workspace.
  const [ask, setAsk] = useState<RowAsk | null>(linkedCodex ? { row: "harness", n: 1 } : null);
  const fix = (how: HealthFix) => {
    if (how === "fresh") return runner.startFresh();
    if (how === "last-run") return open(lastRunNote(bot.card.path, notes.map((note) => note.path)) ?? bot.card.path);
    showMore();
    setAsk({ row: how === "reconnect" ? "billing" : "keys", reconnect: how === "reconnect", n: (ask?.n ?? 0) + 1 });
  };
  // A conversation opens in Agent Mail where the console has it, else as its note (Dev2, 2026-11-26).
  const mailRoute = useMailRoute();
  const openMail = (path: string) => (mailRoute === undefined ? open(path) : mailRoute.openThread(path));
  const openTheirMail = () => {
    if (hasMine) return openMail(mine!);
    mailRoute?.go?.({ ...MAIL_HOME, to: bot.slug }, "push");
  };
  const lastRun = managed ? lastRunNote(bot.card.path, notes.map((note) => note.path)) : null;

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

  const card = notes.find((note) => note.path === bot.card.path)?.properties ?? {};
  // Pause stops the runner starting it (`botRunner/gate.js` reads the card's `paused`); Resume clears it.
  const paused = card.paused === "true";
  const asking = run !== undefined && runner.status === undefined;
  const prompt = setupPromptOf(bot, hooked ? "webhook" : bot.card.reach === "mail" || (bot.card.reach !== "webhook" && health?.via === "check") ? "check" : "webhook", workspace, bot.card.path);
  // Healthy or paused, its status is the panel's one line; anything to wait for or put right is drawn with its fix.
  const wrong =
    asking ||
    (managed
      ? !live.run.health.ok || (live.run.state === "paused" && !paused)
      : managedCard && run !== undefined
        ? true
        : health !== undefined && !paused && (health.bad || health.state === "not set up" || health.state === "not checking"));
  const rows: Omit<BotRunRowsProps, "only"> | null =
    live === null || run === undefined
      ? null
      : { onSwitched: (value) => setSaved({ slug: bot.slug, run: value }), slug: bot.slug, run: settings, environment: bot.environment ?? null, sealedKey: live.key, io: run, write: writeRun, onSealed: runner.sealed, environments: environmentsIn(environmentFolderOf(bot.card.path), notes), ...(editEnvironment === undefined ? {} : { onEditEnvironment: editEnvironment }), workspace: live.run.workspace, fresh: runner, ask, readOnly: !editsCaps };
  const week = scorecard === undefined ? null : headline(scorecard, "week");
  const manual = managed && editsCaps && live.manual === true && live.run.state !== "paused" && live.run.state !== "off" ? run : undefined;

  const view: BotView = {
    status: statusOf(managed ? live.run : null, managedCard ? null : (health ?? null), paused),
    ...(wrong
      ? { trouble: <BotPanelStatus bot={bot} health={health} live={managed ? live : null} asking={asking} fresh={runner} onFix={fix} mayChange={mayChange} prompt={prompt} showSetup={showMore} showSteps={showSteps} lastCallAt={hookRow?.lastCallAt ?? null} managedCard={managedCard && run !== undefined} /> }
      : {}),
    paused,
    ...(manual === undefined
      ? {}
      : {
          onWake: async () => {
            const answer = await manual.wake(bot.slug);
            return "error" in answer ? answer.error : null;
          },
        }),
    ...(editsCaps ? { onPause: () => writeRun([["paused", paused ? null : "true"]]) } : {}),
    helpers: helpersOf(bot, notes),
    files,
    ...(managed && rows !== null ? { run: { rows, now: live.run, editable: editsCaps, onLimit: (dollars: number) => writeRun([["daily_limit", String(dollars)]]), onRaise: runner.raise } } : {}),
    facts: managed ? [] : outsideFacts(bot, settings, hooked),
    ...(bot.mine ? (managedCard ? {} : { hint: OUTSIDE_HINT }) : { hint: `Only ${bot.whose || "its person"} changes its setup.` }),
    askMore,
    more: (
      <>
        {managedCard ? null : (
          <BotSetup
            bot={bot}
            health={health}
            canEdit={canEdit}
            cardPath={bot.card.path}
            chooseMany={chooseMany}
            compact
            steps={stepsShown}
            {...(rows === null ? {} : { runRows: <BotRunRows {...rows} only={["harness", "model", "billing", "runs_on"]} /> })} {...(workspace === undefined ? {} : { workspace })} {...(workspaceId === undefined ? {} : { workspaceId })} />
        )}
        <BotWorksRows bot={bot} routines={routines} editsCaps={editsCaps} setCap={(folder, raw) => void setCap(folder, raw)} open={open} />
        <Text variant="treeMeta" style={styles.group}>Mail</Text>
        {/* How much it is asked and how it answers, in one line; pressed, the full scorecard (projects/bot-scorecard). */}
        {week === null ? null : (
          <Pressable onPress={() => setNumbers(!numbers)} accessibilityRole="button" aria-expanded={numbers} style={[styles.week, compact && styles.touch]} testID="bot-panel-week">
            <Text variant="tree" style={styles.muted} numberOfLines={1}>
              {week.typical === "–" ? week.line : `${week.line} · ${week.typical} typical reply`}
            </Text>
          </Pressable>
        )}
        {numbers ? <BotScorecardView card={scorecard} feedback={feedback} obligations={obligations} now={Date.now()} open={open} /> : null}
        <View style={[styles.fact, compact && styles.touch]} testID="bot-panel-card">
          <Text variant="tree" style={styles.factLabel}>Backup bot</Text>
          <Text variant="tree" style={facts.backupRefused === null ? styles.strong : styles.warn} numberOfLines={2}>
            {facts.backup === null ? "None" : facts.backupRefused === null ? facts.backup : `${facts.backup}, ignored: ${facts.backupRefused}`}
          </Text>
        </View>
        {/* Refresh is mail to the bot: with no webhook and no check-ins nothing would reach it. */}
        {canWrite && health?.state !== "not set up" ? (
          <View style={styles.refresh}>
            <Button label={refreshing ? "Sending…" : "Refresh name and logo"} kind="quiet" size={compact ? "lg" : "sm"} onPress={() => void refresh()} disabled={refreshing} accessibilityLabel={`Ask ${bot.name} to refresh its setup, name and logo`} testID="bot-panel-refresh" />
            {lastRefreshed === undefined ? null : (
              <Text variant="treeMeta" style={styles.muted} numberOfLines={1} testID="bot-panel-refreshed">
                {`Refreshed ${timeLabel(lastRefreshed)}`}
              </Text>
            )}
          </View>
        ) : null}
      </>
    ),
  };

  const unreplied = waiting?.unreplied ?? 0;
  const links: PanelLink[] = [
    ...(openChat !== undefined
      ? [{ label: `Chat with ${bot.name}`, onPress: openChat, testID: "bot-panel-chat" }]
      : hasMine || (canWrite && mailRoute?.go !== undefined)
        ? [{ label: unreplied > 0 ? `Mail with ${bot.name}, ${unreplied} unanswered` : `Mail with ${bot.name}`, onPress: openTheirMail, testID: "bot-panel-mail" }]
        : []),
    ...(openPage === undefined ? [] : [{ label: `${bot.name}’s full page`, onPress: openPage, testID: "bot-panel-page" }]),
    ...(lastRun === null ? [] : [{ label: "Last run", onPress: () => open(lastRun), testID: "bot-panel-last-run" }]),
  ];
  const kind = botKindLine({ bot: bot.card.bot, reach: bot.card.reach, checksEvery: bot.card.checksEvery ?? null, managed: managedCard ? HARNESS_LABEL[settings.harness] : null, hooked, whose: bot.mine ? null : bot.whose || null });

  return (
    <View style={[styles.panel, { width: "100%", maxWidth: width }]} testID="bot-panel">
      {page ? null : (
        <View style={[styles.bar, back === undefined && styles.barEnd]}>
          {back === undefined ? <CloseKey label={`Close ${bot.name}`} onPress={onClose} testID="bot-panel-close" /> : <BackButton alone to={back} onPress={onClose} touch testID="bot-panel-back" />}
        </View>
      )}
      {loginId && editsCaps && run?.managed ? <GoogleApproval key={loginId} loginId={loginId} bot={bot.slug} request={run.managed} /> : null}
      <View style={[styles.full, page && styles.flush]}>
        <BotDetails
          face={<OwnerFace face={faceOf(bot.name)} size={72} />}
          name={page ? null : bot.name}
          seat={seats.length > 0 ? seats.map((seat) => seat.title).join(", ") : source !== undefined && beyond === null ? "" : kind}
          sign={signOf(card, settings, bot.mine, managed ? live : null)}
          // Drawn once its positions are read, so nothing moves down under a finger. `/mail` waits the same way.
          bot={source !== undefined && beyond === null ? undefined : view}
          file={null}
          onFile={(file) => open(file.path)}
          onHelper={openHelper ?? openMail}
          links={links}
        >
          {org === null ? null : <OrgSections org={org} holder={bot.name} open={openMail} />}
        </BotDetails>
        {problem === null ? null : <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text>}
      </View>
    </View>
  );
}

/** What Agent Mail is told of a bot (`data/botState.ts`), from its card and its runner's answer here. */
function signOf(card: Record<string, unknown>, settings: RunSettings, mine: boolean, live: { active?: { harness: string; model: string }; run: { state: string } } | null): BotSign {
  const now = Date.now();
  const running = live?.run.state === "running" ? { model: live.active?.model ?? null, backup: live.active !== undefined && live.active.model !== settings.model, until: now + 60_000 } : null;
  const sign = botSign({ props: { ...card, harness: settings.harness, model: settings.model }, health: { running, problem: null, backup: null, spend: null }, mine, now });
  if (live !== null && live.run.state !== "off") return sign;
  // Nothing answers for it here, so only its models are said.
  const { model, backup, first } = sign;
  return { here: false, running: false, ...(model === undefined ? {} : { model }), ...(backup === undefined ? {} : { backup }), ...(first === undefined ? {} : { first }) };
}

/** What the office adds: mail to a seat it holds (Dev2, 2026-12-16: "position first"), and its seats and powers. */
function OrgSections({ org, holder, open }: { org: BotPanelOrg; holder: string; open: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [to, setTo] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const seat = org.mailSeats.find((each) => each.id === to) ?? org.mailSeats[0];
  return (
    <>
      {seat === undefined ? null : (
        <Section head="Mail its position">
          <View style={styles.inset}>
            {org.mailSeats.length < 2 ? null : (
              <ViewSwitch options={org.mailSeats.map((each) => ({ value: each.id, label: each.title }))} value={seat.id} onChange={setTo} label="Mail to" optionTestID={(value) => `bot-panel-mail-to-${value}`} />
            )}
            <SeatMail key={seat.id} seat={seat} holder={holder} send={org.mailSeat} open={open} />
          </View>
        </Section>
      )}
      {org.seats === null ? null : (
        <Section head="Seats and powers">
          <View style={styles.inset}>
            <TextLink label={shown ? "Hide them" : "Change them"} onPress={() => setShown(!shown)} testID="bot-panel-seats" />
          </View>
          {shown ? <View style={styles.seats}>{org.seats}</View> : null}
        </Section>
      )}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { gap: space.x1 },
    bar: { flexDirection: "row", alignItems: "center" },
    barEnd: { justifyContent: "flex-end" },
    // Every place this panel sits in pads its sides; its rows carry their own, so a pressed one reaches the edges.
    full: { marginHorizontal: -space.x4 },
    // On its own page the rows line up with the title above them.
    flush: { marginHorizontal: -space.x5 },
    inset: { gap: space.x2, paddingHorizontal: space.x5 },
    seats: { minHeight: 0 },
    strong: { color: colors.text },
    muted: { color: colors.muted },
    warn: { color: colors.warnText },
    problem: { color: colors.critText, paddingHorizontal: space.x5 },
    week: { justifyContent: "center", minHeight: 32 },
    group: { color: colors.text2, fontWeight: "600", paddingTop: space.x3, paddingBottom: space.x1 },
    fact: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32 },
    touch: { minHeight: layout.minTouchTarget },
    factLabel: { flexGrow: 1, flexShrink: 0 },
    refresh: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingTop: space.x3 },
  });
