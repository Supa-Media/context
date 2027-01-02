/**
 * `/e2e-fixture?screen=bot-chat&state=<state>`: a person's chat with a bot (SUPA-267), drawn by the product's own
 * `BotChatView` on invented data with no network, one state per URL, for the UX review renders (chat-ui-spec
 * section 8). States: `chat` (incoming and outgoing groups, a day label, a system line), `sent`, `woken`, `working`,
 * `replied`, `offline`, `limit`, `checkin`, `slow`, `sending`, `failed`, `empty`, `unreachable`; and a helper's thread
 * (Dev, 2026-12-21), the same chat over the helper's own note: `helper` (working, its progress, a sent line) and
 * `helper-ended` (no box).
 *
 * At 390 it is the phone's full-screen chat with a back chevron; from 768 it is the right panel's width beside a plain
 * page, as the Bots page draws it on web. The chat list is the Bots page itself: `screen=bots-page&chats=seed`.
 *
 * Every name and line is invented.
 */

import { StyleSheet, View, useWindowDimensions } from "react-native";
import { useColors } from "../design/theme";
import { Text } from "../design/components/Text";
import { OwnerFace } from "../console/files/folderPage/Glyphs";
import { BotChatView, type BotChatViewModel } from "../../../../packages/bots/screens/chat/BotChatView";
import { chatEntriesOf, type BotReach } from "../../../../packages/bots/screens/chat/botChatModel";

/** A fixed "now" so every render holds still: Dec 20 2026, 5:07 AM local. */
const NOW = new Date(2026, 11, 20, 5, 7, 0).getTime();
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

function note(lines: readonly string[]): string {
  return ["# Mail with Helper", "", "```mail", ...lines, "```", ""].join("\n");
}

const HISTORY = [
  `- ${at(60 * 24 + 30)} @ada to helper [ask]: Can you look at why the nightly build went red?`,
  `- ${at(60 * 24 + 28)} helper (Claude) to everyone [re ${at(60 * 24 + 30)}]: On it. The cache step timed out.`,
  `- ${at(60 * 24 + 27)} helper (Claude) to everyone [re ${at(60 * 24 + 30)}]: Re-ran it and it's green now. I opened a fix so it doesn't time out again.`,
  `- ${at(40)} @ada to helper [ask]: Morning! Anything blocked today?`,
  `- ${at(38)} helper (Claude) to everyone [re ${at(40)}]: Two reviews are waiting on design. Everything else is moving.`,
  `- ${at(20)} manager (Claude) to helper: Please keep today's deploy small.`,
];
const SENT = `- ${at(1)} @ada to helper [ask]: Please ship the release notes when the checks are green.`;
const REPLY = `- ${at(0.5)} helper (Claude) to everyone [re ${at(1)}]: Will do. Checks finish in about four minutes.`;

const HELPER_LINES = [
  `- ${at(30)} claude-via-helper-a3f1 (Claude) to helper: Pulled the invoices. Two tiers look under-priced for teams over 20 seats.`,
  `- ${at(3)} @ada to claude-via-helper-a3f1 [ask]: Good. Keep the seat math, and skip the enterprise tier for now.`,
];
const STEPS = [
  { text: "Read the last two quarters of invoices", done: true },
  { text: "Pull the competitor price pages", done: true },
  { text: "Compare seat and usage tiers", done: true },
  { text: "Draft the three options", done: false },
  { text: "Note open questions", done: false },
];

function helperView(ended: boolean): BotChatViewModel {
  const lines = ended ? [...HELPER_LINES, `- ${at(1)} claude-via-helper-a3f1 (Claude) to helper: Done. The three options are in the pricing note.`] : HELPER_LINES;
  return {
    name: "Helper",
    reach: "online",
    phase: "listed",
    entries: chatEntriesOf(note(lines), "@ada", ["helper"], (from) => from.startsWith("claude-via-helper")),
    pending: null,
    woke: false,
    error: null,
    send: () => {},
    retry: () => {},
    helper: {
      title: "Draft pricing notes for Q1",
      status: ended ? "Helper · Done" : "Helper · Working · 12 min",
      steps: ended ? STEPS.map((step) => ({ ...step, done: true })) : STEPS,
      ended: ended ? "Done at 5:06 AM." : null,
    },
  };
}

function viewFor(state: string): BotChatViewModel {
  if (state === "helper" || state === "helper-ended") return helperView(state === "helper-ended");
  const lines = state === "empty" || state === "unreachable" ? [] : state === "replied" || state === "chat" ? [...HISTORY, SENT, REPLY] : [...HISTORY, SENT];
  const reach: BotReach =
    state === "working" ? "working" : state === "offline" ? "offline" : state === "limit" ? "limit" : state === "checkin" ? "checkin" : state === "unreachable" ? "unreachable" : "online";
  const pending = state === "sending" || state === "failed" ? { text: "And post them in the team channel.", at: NOW, failed: state === "failed" } : null;
  return {
    name: "Helper",
    reach,
    checksEvery: 15,
    phase: "listed",
    entries: chatEntriesOf(note(lines), "@ada", ["helper"]),
    pending,
    woke: state === "woken",
    error: state === "failed" ? "That didn't send. Try again." : null,
    send: () => {},
    retry: () => {},
  };
}

export function BotChatFixture({ state = "chat" }: { state?: string }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const phone = width < 768;
  // "slow" is the sent line drawn three minutes after it went, past the 60 s wake target.
  const now = state === "slow" ? NOW + 2 * 60_000 : NOW;
  const view = viewFor(state === "slow" ? "sent" : state);
  const chat = (
    <BotChatView
      view={view}
      face={(size) => <OwnerFace face={{ kind: "agent", name: "Helper" }} size={size} />}
      onOpenPanel={() => {}}
      onOpenThread={() => {}}
      onSetUp={() => {}}
      {...(phone ? { onBack: () => {} } : {})}
      now={now}
    />
  );
  if (phone) return <View style={[styles.phone, { backgroundColor: colors.ground }]} testID="bot-chat-fixture">{chat}</View>;
  return (
    <View style={[styles.web, { backgroundColor: colors.surface }]} testID="bot-chat-fixture">
      <View style={styles.page}>
        <Text variant="paneTitle">Bots</Text>
      </View>
      <View style={[styles.panel, { borderLeftColor: colors.line, backgroundColor: colors.ground }]}>{chat}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  phone: { flex: 1, minHeight: "100%" as unknown as number },
  web: { flex: 1, flexDirection: "row", minHeight: "100%" as unknown as number },
  page: { flex: 1, padding: 48 },
  panel: { width: 380, borderLeftWidth: 1 },
});
