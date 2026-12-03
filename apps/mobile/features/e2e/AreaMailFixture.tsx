import { StyleSheet, View } from "react-native";
import { PanelMail } from "../console/files/folderPage/areas/PanelMail";
import { useColors } from "../design/theme";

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
    "```",
  ].join("\n"),
  "areas/devops/Workhorse/mail/billy.md": [
    "```mail",
    `- ${AT(30)} billy (Grok) to workhorse: [topic: Memory to staging] Sayo says yes.`,
    `- ${AT(29)} billy (Grok) to workhorse [close] [re ${AT(30)}]: done`,
    `- ${AT(5)} billy (Grok) to workhorse: [topic: Splice scan retry] One retry, preflight first.`,
    `- ${AT(4)} workhorse (Claude) to billy [re ${AT(5)}]: Preflight clean; retry run 46933199686 finished green.`,
    "```",
  ].join("\n"),
  "areas/devops/Workhorse/mail/antigravity.md": ["```mail", `- ${AT(3)} antigravity (Claude) to everyone: [topic: Runner ladder change] Moved previews to the 2-vCPU tier.`, "```"].join("\n"),
};

export function AreaMailFixture() {
  const colors = useColors();
  return (
    <View style={[styles.page, { backgroundColor: colors.pageSurface }]}>
      <View style={[styles.panel, { borderColor: colors.line }]} testID="fixture-area-mail">
        <PanelMail
          area="areas/devops/Workhorse"
          holder="Workhorse"
          label={(owner) => owner}
          tools={{
            notesIn: () => Object.keys(NOTES),
            read: async (path) => ({ text: NOTES[path] ?? "", encrypted: false }),
            me: "@seyi",
            open: () => undefined,
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24 },
  panel: { width: 320, padding: 16, borderWidth: 1, borderRadius: 12 },
});
