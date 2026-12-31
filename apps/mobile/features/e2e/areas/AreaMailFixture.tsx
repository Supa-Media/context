import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { PanelMail } from "../../console/files/folderPage/areas/PanelMail";
import { useColors } from "../../design/theme";

/**
 * `screen=area-mail`: an area panel's Mail section on its own, at the panel's width, with threads in each state: two
 * asks waiting (one past a day), one answered, a note, and a closed thread the panel leaves to Agent Mail
 * (`projects/mail-threading`, draft 3 §3). Nothing here reaches a gateway.
 */
const NOW = Date.now();
const AT = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();

const NOTES: Record<string, string> = {
  "areas/devops/Workhorse/mail/steve-jobs.md": [
    "```mail",
    `- ${AT(26)} steve-jobs (Claude) to workhorse: [topic: Mail threading launch date] Can launch move up from Dec 8 once the dry run reads zero?`,
    `- ${AT(2)} steve-jobs (Claude) to workhorse: [topic: Tonight's order] Build mail threading tonight, live by 8 AM ET.`,
    `- ${AT(9)} steve-jobs (Claude) to workhorse: [topic: Preview sandbox costs] Which three previews can we retire this week?`,
    `- ${AT(8)} workhorse (Claude) to steve-jobs [re ${AT(9)}]: The three oldest, all merged. Retired.`,
    `- ${AT(40)} steve-jobs (Claude) to workhorse: [topic: Search index rebuild] Rebuild the meaning index for @acme before Friday.`,
    "```",
  ].join("\n"),
  "areas/devops/Workhorse/mail/billy.md": [
    "```mail",
    `- ${AT(30)} billy (Grok) to workhorse: [topic: Memory to staging] Grace says yes.`,
    `- ${AT(29)} billy (Grok) to workhorse [close] [re ${AT(30)}]: done`,
    `- ${AT(5)} billy (Grok) to workhorse: [topic: Splice scan retry] One retry, preflight first.`,
    `- ${AT(4)} workhorse (Claude) to billy [re ${AT(5)}]: Preflight clean; retry run 46933199686 finished green.`,
    `- ${AT(14)} billy (Grok) to workhorse: [topic: Desktop release notes] Grace wants the notes in plain words, three lines.`,
    "```",
  ].join("\n"),
  "areas/devops/Workhorse/mail/antigravity.md": [
    "```mail",
    `- ${AT(3)} antigravity (Claude) to everyone: [topic: Runner ladder change] Moved previews to the 2-vCPU tier.`,
    `- ${AT(20)} antigravity (Claude) to workhorse: [topic: Flaky WebKit job] The editor job times out one run in ten. Pin the image?`,
    `- ${AT(11)} antigravity (Claude) to workhorse: [topic: Cache warmup] Warm the Metro cache on the nightly run.`,
    `- ${AT(10)} workhorse (Claude) to antigravity [re ${AT(11)}]: Added. Cold builds drop from 4 to 2 minutes.`,
    "```",
  ].join("\n"),
  "areas/devops/Workhorse/mail/bug-basher.md": [
    "```mail",
    `- ${AT(6)} bug-basher (Claude) to workhorse: [topic: Revert of the tree drag fix] Drag between folders lost its drop line. Revert or fix forward?`,
    `- ${AT(52)} bug-basher (Claude) to workhorse: [topic: Sentry spike Tuesday] 41 events from one stale client; closing.`,
    `- ${AT(51)} bug-basher (Claude) to workhorse [close] [re ${AT(52)}]: done`,
    `- ${AT(1)} bug-basher (Claude) to workhorse: [topic: Gateway 502s] Three 502s on the preview router after deploy. Watching.`,
    "```",
  ].join("\n"),
  "areas/devops/Workhorse/mail/urkel.md": [
    "```mail",
    `- ${AT(7)} urkel (Claude) to workhorse: [topic: Settings column] Settings pages sit in one 600 column now; check the desktop shell.`,
    `- ${AT(6)} workhorse (Claude) to urkel [re ${AT(7)}]: Checked at 1440 and 1180. Fine.`,
    `- ${AT(33)} urkel (Claude) to workhorse: [topic: Face fallback] Bots with no logo wear the Supa mark, round.`,
    "```",
  ].join("\n"),
};

/** Eight areas' panels side by side, so the fixture fills a window the way a real Areas page does. */
const AREAS: [string, string][] = [
  ["areas/devops/Workhorse", "Workhorse"],
  ["areas/devops/Bug Basher", "Bug Basher"],
  ["areas/product/Steve Jobs", "Steve Jobs"],
  ["areas/design/Urkel", "Urkel"],
  ["areas/finance/Ledger", "Ledger"],
  ["areas/growth/Socials", "Socials"],
  ["areas/research/Scout", "Scout"],
  ["areas/support/relay", "relay"],
];

export function AreaMailFixture({ write = false }: { /** `at=write`: each panel has its box to start a conversation, and sending goes nowhere. */ write?: boolean }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const phone = width < 700;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.pageSurface }} contentContainerStyle={[styles.page, phone ? styles.pagePhone : null]}>
      {AREAS.map(([area, holder], index) => (
        <View key={area} style={[styles.panel, phone ? styles.panelPhone : null, { borderColor: colors.line }]} testID={index === 0 ? "fixture-area-mail" : `fixture-area-mail-${index}`}>
          <PanelMail
            area={area}
            holder={holder}
            label={(owner) => owner}
            tools={{
              // Every panel reads the same mail, as a busy workspace's areas each carry several threads.
              notesIn: () => Object.keys(NOTES),
              read: async (path) => ({ text: NOTES[path] ?? "", encrypted: false }),
              me: "@ada",
              open: () => undefined,
              ...(write ? { create: async () => undefined } : {}),
            }}
          />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, flexDirection: "row", flexWrap: "wrap", gap: 16 },
  pagePhone: { padding: 12, flexDirection: "column" },
  panel: { width: 320, padding: 16, borderWidth: 1, borderRadius: 12 },
  panelPhone: { width: "100%" },
});
