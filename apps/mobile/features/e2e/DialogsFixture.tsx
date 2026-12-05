import { ScrollView, View } from "react-native";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";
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

/**
 * The shared Dialog's callers, one at a time over a page, for before/after
 * review of Standardized UI step 3 (Urkel checks each batch in light, dark and
 * at 390). Props-only dialogs: nothing here reads the control plane.
 *
 * `/e2e-fixture?screen=dialogs&at=lock|passphrase|plugin-text|report|emoji|sheet-sources|area-add`
 */
export function DialogsFixture({ at }: { at?: string }) {
  const colors = useColors();
  const none = () => {};
  return (
    <View style={{ flex: 1, backgroundColor: colors.ground }} testID="dialogs-fixture">
      <ScrollView contentContainerStyle={{ padding: 32, gap: 12, maxWidth: 720 }}>
        <Text variant="paneTitle">Launch plan</Text>
        <Text variant="body">
          Notes for the team: what ships Saturday, who checks the preview, and what waits for Monday.
        </Text>
      </ScrollView>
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
    </View>
  );
}
