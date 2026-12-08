import { ScrollView, View, useWindowDimensions } from "react-native";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";
import { MeetingRefusal } from "../meetings/components/MeetingRefusal";
import { LockNoteDialog } from "../console/encryption/LockNoteDialog";
import { PassphraseActionDialog } from "../console/encryption/PassphraseActionDialog";
import { PluginTextDialog } from "../console/plugins/PluginTextDialog";
import type { RuntimeView } from "../console/plugins/runtime";
import { ReportDialogView } from "../report/ReportDialog";
import { AddEmojiDialog } from "../console/emoji/AddEmojiDialog";
import type { EmojiHostContext } from "../console/files/emoji/host";
import { SheetSourcesDialog } from "../console/files/sheet/SheetSources";
import { AddArea } from "../console/files/folderPage/areas/AreasView";
import type { Id } from "@context/convex/_generated/dataModel";
import { MetricPicker } from "../console/files/folderPage/areas/MetricPicker";
import { EmailProofDialog } from "../account/EmailProofDialog";
import { densityFor } from "../app/frame";
import { CallAudioPrimer } from "../meetings/components/CallAudioPrimer";
import { AboutSheet } from "../console/files/folderPage/AboutSheet";
import { DeleteSecretDialog, SetSecretDialog } from "../admin/SecretDialogs";
import { EncryptionStartDialog } from "../admin/EncryptionStartDialog";

/**
 * The shared Dialog's callers, one at a time over a page, for before/after
 * review of Standardized UI step 3 (Urkel checks each batch in light, dark and
 * at 390). Props-only dialogs: nothing here reads the control plane.
 *
 * `/e2e-fixture?screen=dialogs&at=lock|passphrase|plugin-text|report|emoji|sheet-sources|area-add|metric|email-proof|call-audio|about|secret-set|secret-replace|secret-delete|encryption-start`
 * (the last six from Urkel's whole-app sweep, Dec 6, 2026; Allow for meeting
 * notes is on its own fixture, `screen=transcription-consent&at=dialog`).
 */
export function DialogsFixture({ at }: { at?: string }) {
  const colors = useColors();
  const none = () => {};
  const { width } = useWindowDimensions();
  return (
    <View style={{ flex: 1, backgroundColor: colors.ground }} testID="dialogs-fixture">
      <ScrollView contentContainerStyle={{ padding: 32, gap: 12, maxWidth: 720 }}>
        <Text variant="paneTitle">Launch plan</Text>
        <Text variant="body">
          Notes for the team: what ships Saturday, who checks the preview, and what waits for Monday.
        </Text>
      </ScrollView>
      {/* `at=refusal`: the New meeting refusal. */}
      {at === "refusal" ? (
        <MeetingRefusal reason="Claim an @name first. Meetings are saved under it." onClaimName={none} onClose={none} />
      ) : null}
      {at === "lock" ? <LockNoteDialog path="projects/launch-plan.md" onLock={none} onClose={none} /> : null}
      {at === "passphrase" ? (
        <PassphraseActionDialog path="projects/launch-plan.md" mode="change" onConfirm={none} onClose={none} />
      ) : null}
      {at === "plugin-text" ? (
        <PluginTextDialog
          runtime={
            {
              textModal: {
                pluginId: "bible-reference",
                title: "Genesis 1:1",
                text: "In the beginning God created the heaven and the earth.",
              },
              actions: { dismissTextModal: none },
            } as unknown as RuntimeView
          }
        />
      ) : null}
      {at === "report" ? (
        <ReportDialogView
          target={{ kind: "share", token: "fixture" }}
          person={null}
          onClose={none}
          submit={() => new Promise(() => {})}
        />
      ) : null}
      {at === "emoji" ? (
        <AddEmojiDialog
          initialQuery="party"
          initialTab="upload"
          taken={[]}
          host={{} as EmojiHostContext}
          upload={() => new Promise(() => {})}
          onClose={none}
        />
      ) : null}
      {at === "sheet-sources" ? (
        <SheetSourcesDialog
          workspaceId={"fixture" as Id<"workspaces">}
          path="data/build-times.sheet.md"
          columns={["date", "job", "seconds"]}
          onClose={none}
        />
      ) : null}
      {at === "area-add" ? (
        <AddArea
          parent={{ name: "Product", folder: "areas/product" } as Parameters<typeof AddArea>[0]["parent"]}
          onAdd={() => new Promise(() => {})}
          onClose={none}
        />
      ) : null}
      {at === "metric" ? (
        <MetricPicker
          area="Finance"
          face={{ kind: "person", name: "Ada" }}
          owner="ada"
          aboutPath="areas/finance/about.md"
          options={[
            { path: "data/metrics/revenue.md", name: "Revenue", line: "Stripe · used by Finance", series: [3, 4, 4, 5, 6], shown: "$9.40", duplicate: false },
            { path: "data/metrics/ai-spend.md", name: "AI spend", line: "Cloudflare", series: [2, 2, 3, 3, 2], shown: "$4.10", duplicate: false },
          ]}
          known
          current="data/metrics/revenue.md"
          target="over $5"
          sheet={densityFor(width) === "compact"}
          onSave={() => new Promise(() => {})}
          onClose={none}
        />
      ) : null}
      {at === "email-proof" ? <EmailProofDialog /> : null}
      {at === "call-audio" ? <CallAudioPrimer onContinue={none} onRoom={none} onClose={none} /> : null}
      {at === "about" ? (
        <AboutSheet path="projects/launch-plan/about.md" title="Launch plan" source={undefined} onOpenNote={none} onClose={none} />
      ) : null}
      {at === "secret-set" ? <SetSecretDialog replacing={false} initialName="" unset={[]} onClose={none} onSaved={none} /> : null}
      {at === "secret-replace" ? (
        <SetSecretDialog replacing initialName="SEARCH_API_TOKEN" unset={[]} onClose={none} onSaved={none} />
      ) : null}
      {at === "secret-delete" ? <DeleteSecretDialog name="SEARCH_API_TOKEN" onClose={none} onDeleted={none} /> : null}
      {at === "encryption-start" ? <EncryptionStartDialog onClose={none} /> : null}
    </View>
  );
}
