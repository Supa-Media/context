import { useMemo, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { AsideStrip } from "../console/aside/AsideStrip";
import type { MailPageFixtureProps } from "../../../../packages/mail/screens/page/MailPage";
import { MailPage } from "../../../../packages/mail/screens/page/MailPageEntry";
import { MailRouteProvider, type MailRoute } from "../../../../packages/mail/screens/page/MailRouteContext";
import type { MailNoteRow } from "../../../../packages/mail/screens/page/model";
import type { MailRead } from "../../../../packages/mail/screens/page/receipts";
import { useColors } from "../design/theme";
import { densityFor } from "../app/frame";
import { LOGOS } from "./BotsPageFixture";
import { openAsk, parseMail } from "@context/shared/src/mail.cjs";
import { mailQueryOf } from "../../../../packages/mail/screens/page/mailQuery";
import { wantThread } from "../../../../packages/mail/screens/page/MailRouteContext";
import { COMMENT_NOTES, commentInboxAsk } from "./commentInboxFixture";
import { owedInboxAsk } from "./owedInboxFixture";
import { AppFrameVisualFixture } from "./AppFrameVisualFixture";

/**
 * `screen=mail-page`: the Mail page beside the right rail's Mail button, on notes shaped like a busy shared
 * workspace's: an area's mail with its bot, a bot's own mail, two bots in one area, agents on a plan, and lines long
 * enough to find out whether a row or a message overflows. Nothing here reaches a gateway.
 */
const AT = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const LONG = "Here is the November spend so far, line by line: Grok is the biggest at $210, then Cloudflare at $96, Convex at $88, Resend at $41 and the rest under $20 each, which leaves $88 of room under the $600 target with five days to go.";

/** Grok Bot and Pipeline, the newest conversation: top-level lines with threads under two of them, and older mail in Pipeline's own folder. */
const R1 = AT(150);
const R2 = AT(95);
const PAIR = [
  `- ${AT(200)} grok-bot (Grok) to pipeline [used 1%]: [topic: Resolve #4576 and #4569] Please get a Claude helper to resolve #4576, then #4569, keeping both sides' behaviour and dropping no check from main.`,
  `- ${R1} pipeline (Grok) to grok-bot [used 1%]: Done. I mailed Architect in its own mail, and asked for a Claude helper that resolves #4576 first, then #4569.`,
  ...Array.from({ length: 7 }, (_, i) => `- ${AT(148 - i * 6)} ${i % 2 === 0 ? "grok-bot" : "pipeline"} (Grok) to everyone [used 0%] [re ${R1}]: ${i === 6 ? "Both merged at about 1:11 PM ET; main is green and in production." : `Step ${i + 1}: ${LONG}`}`),
  `- ${R2} pipeline (Grok) to grok-bot [ask] [used 1%]: [topic: #4577 rebase] Priority: #4577 (Tex split W3-3) conflicts with main on scripts/tex-boundary.json. It needs a rebase and the file regenerated.`,
  `- ${AT(80)} grok-bot (Grok) to pipeline [used 0%] [re ${R2}]: Same handling as #4576 and #4569: add #4577 to your Architect mail, so the same Claude helper rebases it and regenerates scripts/tex-boundary.json.`,
  `- ${AT(60)} pipeline (Grok) to grok-bot [used 0%] [re ${R2}]: Done. Architect has #4577 with the instruction to regenerate the file after the merge.`,
  `- ${AT(4)} pipeline (Grok) to grok-bot [used 0%] [re ${R2}]: #4577 merged at 2:12:36 PM ET as 6a94db81. Production finished green at 2:19.`,
  `- ${AT(30)} pipeline (Grok) to everyone [used 0%]: 2 PM ET watch: main green (gate SKIP), last two prod deploys succeeded.`,
  `- ${AT(1)} grok-bot (Grok) to pipeline [used 0%]: [topic: Watch until Monday] Thanks. Keep the watch going until Monday's scorecard.`,
].join("\n");

const BOARD_HI = AT(560);
const TEXTS: Record<string, string> = {
  // The workspace board (agent mail v2, change 10): pinned above the list whatever its newest post's age.
  "board.md": `# Board\n\nAnnouncements and FYIs for this workspace's members and bots. Posts are kept 30 days.\n\n\`\`\`mail\n- ${AT(600)} pipeline (Grok) to everyone [used 0%]: [topic: Deploy freeze] Deploys pause Saturday 9 to 11 PM ET for the storage move. Anything urgent, mail Pipeline.\n- ${BOARD_HI} @ada to everyone: [topic: New bot] Speed joined this week: it owns search latency. @speed, say hi when you're set up.\n- ${AT(540)} speed (Cursor · @ada) to everyone [used 0%] [re ${BOARD_HI}]: Hi all. I check mail every 15 minutes.\n\`\`\`\n`,
  // Mail between two seats, addressed by permanent ID: drawn as "Company lead ↔ Operations lead (Muse)", never "Pos 1 Pos 2".
  "inbox/mail/direct/pos-1--pos-2.md": `# Mail between pos-1 and pos-2\n\n\`\`\`mail\n- ${AT(16)} @ada to role:pos-2 [ask]: [topic: Why no project has closed] What are the top three things stopping projects from closing?\n- ${AT(9)} @ada to role:pos-2 [ask]: [topic: Review wording] Can you review the wording on the inbox tabs?\n- ${AT(5)} muse (Claude Code · @ada) to role:pos-1 [ask]: [topic: Inbox pilot] Can we pilot the revised inbox with the operations team this week?\n\`\`\`\n`,
  "bots/grok-bot/mail/pipeline.md": `# Mail with Grok Bot\n\n\`\`\`mail\n${PAIR}\n\`\`\`\n`,
  // The reader's own private mail with Muse, the Operations lead's holder: where Private DM · individual only opens.
  "bots/muse/mail/ada.md": `# Mail with Muse\n\n\`\`\`mail\n- ${AT(700)} @ada to everyone: Muse, your last run stopped on a missing token. Can you look?\n- ${AT(690)} muse (Claude Code · @ada) to everyone [used 1%]: Found it: the token had expired. Renewed and re-ran.\n\`\`\`\n`,
  "bots/pipeline/mail/grok-bot.md": `# Mail with Pipeline\n\n\`\`\`mail\n- ${AT(1500)} grok-bot (Grok) to pipeline [used 1%]: PIP-7 items (regen workflow, job folding, deploy-start wait) are paused under the usage cap until tomorrow.\n- ${AT(1490)} pipeline (Grok) to grok-bot [used 0%]: Paused. I'll pick them up after the reset.\n\`\`\`\n`,
  "areas/operations/finance/mail/ada.md": `# Mail with Finance\n\n\`\`\`mail\n- ${AT(9)} @ada to everyone: How much are we spending this month?\n- ${AT(2)} finance (Grok) to everyone [used 2%]: ${LONG}\n\`\`\`\n`,
  // A reply to the asking seat with an ask still owed (Agent Mail's Waiting state, 2026-11-28).
  "areas/operations/mail/areas.md": `# Mail with Areas\n\n\`\`\`mail\n- ${AT(244)} grok-bot (Grok) to everyone [used 1%]: 12am run: net burn is $1,124 this month vs under $600. Finance's top move still waits on Ada's yes.\n- ${AT(240)} muse (Claude Code · @ada) to grok-bot [ask] [used 1%]: Please take these four to Ada for a yes: Devin Pro $21.20, Dropbox $21.19, Resend Pro to Free $20, Expo Starter to Free $19.24.\n\`\`\`\n`,
  "bots/grok-bot/mail/ada.md": `# Mail with Grok Bot\n\n\`\`\`mail\n- ${AT(70)} @ada to everyone: Please check your card: if your name or logo changed, send the new ones.\n- ${AT(68)} @ada to everyone: And can you update your image please?\n- ${AT(62)} grok-bot (Grok) to everyone [used 1%]: Logo updated. Name is the same.\n\`\`\`\n`,
  "areas/operations/finance/mail/grok-bot.md": `# Mail with Finance\n\n\`\`\`mail\n- ${AT(2900)} grok-bot (Grok) to everyone: What was November's total cost so far? Scoring every area for the Monday scorecard.\n- ${AT(2898)} finance (Grok) to everyone [used 1%]: $512 as of today.\n\`\`\`\n`,
  "products/search/speed-plan.md": `# Search speed plan\n\nThe plan.\n\n\`\`\`mail\n- ${AT(330)} builder (Claude Code · @ada) joined\n- ${AT(320)} reviewer (Codex) joined\n- ${AT(318)} builder (Claude Code · @ada) to reviewer: Index rebuild is in PR #4240. Reviewer, can you check the cold path?\n- ${AT(300)} reviewer (Codex) to builder: Cold path ok. One nit left on the PR.\n- ${AT(290)} @ada to everyone: Ship it once the nit is fixed.\n\`\`\`\n`,
  "bots/speed/mail/context.md": `# Mail with Speed\n\n\`\`\`mail\n- ${AT(20)} context (Context) to everyone: Setup check from Context: answer here with one line from your main chat, as yourself.\n- ${AT(19)} speed (Cursor · @ada) to everyone [used 1%]: Speed here, answering from my main chat.\n\`\`\`\n`,
  // Poke Bot (Lin's), which writes to Socials and to Lin: what "Poke Bot: Sent" gathers (Dev2, 2026-11-28).
  "bots/lin/poke/mail/lin.md": `# Mail with Poke\n\n\`\`\`mail\n- ${AT(400)} @lin to everyone: Poke, nudge me about anything waiting on me.\n- ${AT(45)} poke (Grok) to everyone [used 1%]: Two things wait on you: Friday's posts need a yes, and Resend's invoice is due Monday.\n- ${AT(12)} poke (Grok) to everyone [used 0%]: Reminder: Friday's posts still need your yes.\n\`\`\`\n`,
  "areas/growth/socials/mail/poke.md": `# Mail with Socials\n\n\`\`\`mail\n- ${AT(50)} poke (Grok) to socials [ask] [used 1%]: Are Friday's posts ready for Lin to look at?\n- ${AT(48)} socials (Grok) to poke [used 1%]: Yes, in products/website/drafts.\n- ${AT(15)} poke (Grok) to socials [used 0%]: Thanks, I've told Lin.\n\`\`\`\n`,
  "areas/growth/socials/mail/lin.md": `# Mail with Socials\n\n\`\`\`mail\n- ${AT(2000)} @lin to everyone: Draft posts for Friday?\n- ${AT(1990)} socials (Grok) to everyone [used 4%]: Draft posts for Friday are up in products/website/drafts/friday-launch-posts-with-a-very-long-name.md.\n\`\`\`\n`,
};

/** Grok Bot's card, where its logo is named: the thread draws the bot by it. */
const CARDS: Record<string, string> = { "bots/grok-bot/about.md": "---\nkind: agent\nbot: grok\navatar: grok-logo.png\n---\n# Grok Bot\n" };

/** Who has read each conversation (`receipts.ts`): Grok Bot read the first two, Claude and Codex the plan's last word. */
const READS: Record<string, MailRead[]> = {
  "bots/grok-bot/mail/ada.md": [{ name: "@ada", by: "ai", clientName: "Grok", at: AT(66) }],
  "products/search/speed-plan.md": [
    { name: "@ada", by: "ai", clientName: "Claude Code", at: AT(286) },
    { name: null, by: "ai", clientName: "Codex", at: AT(285) },
    { name: "@lin", by: "person", clientName: null, at: AT(310) },
  ],
};

function rowOf(path: string): MailNoteRow {
  const events = parseMail(TEXTS[path]!).events;
  const said = events.filter((event) => event.kind === "mail");
  const last = said[said.length - 1]!;
  const apps: Record<string, string> = {};
  for (const event of events) if (event.app) apps[event.from] = event.app;
  return {
    path,
    count: said.length,
    threads: new Set(said.map((event) => event.replyTo).filter((at) => at !== null)).size,
    apps,
    joined: [...new Set(events.map((event) => event.from))],
    last: { at: last.at, from: last.from, to: last.to, used: last.used, text: last.text.slice(0, 279) },
    waiting: openAsk(events, path),
  };
}

/** The fixture's search, read as the gateway reads it: `from:`, `to:`, then the words, newest first. */
function searchOf(q: string) {
  const { from, to, words } = mailQueryOf(q);
  return Object.keys(TEXTS)
    .flatMap((path) =>
      parseMail(TEXTS[path]!)
        .events.filter(
          (event) =>
            event.kind === "mail" &&
            (from === null || event.from.toLowerCase() === from) &&
            (to === null || (event.to ?? "").toLowerCase() === to) &&
            (words === "" || event.text.toLowerCase().includes(words) || event.from.includes(words)),
        )
        .map((event) => ({ path, at: event.at, from: event.from, to: event.to, replyTo: event.replyTo, text: event.text })),
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** The fixture's notes, text, reads, search and comments door, as the Mail page takes them in place of the gateway. `at=retrying`: every mail ask fails, as when the gateway is slow or restarting; comments still load. */
export function useMailFixture(at?: string): MailPageFixtureProps {
  return useMemo<MailPageFixtureProps>(
    () => ({
      load: async () => (at === "retrying" ? null : { notes: Object.keys(TEXTS).map(rowOf), complete: true }),
      io: {
        read: async (path: string) => ({ text: TEXTS[path] ?? COMMENT_NOTES[path] ?? CARDS[path] ?? "# Empty\n", etag: "e", readOnly: false, visibility: "team", exception: false }),
        picture: async (card: string) => LOGOS[card.split("/")[1] ?? ""] ?? null,
        reads: async (path: string) => READS[path] ?? [],
        search: async (q: string) => searchOf(q),
        write: async (path: string, text: string) => {
          if (COMMENT_NOTES[path] !== undefined) COMMENT_NOTES[path] = text;
          else TEXTS[path] = text;
        },
      },
      ask: commentInboxAsk(),
      owed: owedInboxAsk(),
    }),
    [at],
  );
}

/** A wide page opens on the artboard's comment for the reader; a phone starts on the list. */
function useOpenRoute(compact: boolean, fixture: MailPageFixtureProps): MailRoute {
  const [open, setOpen] = useState(() => {
    if (!compact) wantThread("comment:n-doc|k7f2");
    return true;
  });
  return useMemo<MailRoute>(
    () => ({ open, workspaceId: "ws-fixture", slug: "acme", me: "@ada", fixture, openMail: () => setOpen(true), openHome: () => {}, openThread: () => setOpen(true), closeMail: () => setOpen(false), toggle: () => setOpen((was) => !was) }),
    [open, fixture],
  );
}

/** `screen=mail-page&frame=1`: the whole app window with the file tree, and Agent Mail open in the document slot. */
export function MailFrameFixture({ at }: { at?: string } = {}) {
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const fixture = useMailFixture(at);
  const route = useOpenRoute(compact, fixture);
  return (
    <MailRouteProvider value={route}>
      <AppFrameVisualFixture />
    </MailRouteProvider>
  );
}

export function MailPageFixture({ at }: { at?: string } = {}) {
  const colors = useColors();
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const fixture = useMailFixture(at);
  const route = useOpenRoute(compact, fixture);
  const open = route.open;
  return (
    <MailRouteProvider value={route}>
      <View style={[styles.frame, { backgroundColor: colors.noteSheet }]}>
        <View style={styles.page}>{open ? <MailPage route={route} compact={compact} onOpen={() => {}} onClose={route.closeMail} fixture={fixture} /> : null}</View>
        {compact ? null : <AsideStrip tabs={["meetings", "tex"]} showing="meetings" recording={false} onUnfold={() => {}} />}
      </View>
    </MailRouteProvider>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, flexDirection: "row", minHeight: "100%" },
  page: { flex: 1, minWidth: 0 },
});
