import { ScrollView, StyleSheet, View } from "react-native";
import { ShareDialog } from "../console/files/ShareDialog";
import type { AccessMember } from "../console/files/access";
import type { NoteShare } from "../console/files/shares";
import type { GrantList } from "../console/files/shareDialog/grants";
import type { ShareGrants } from "../console/files/shareDialog/useShareGrants";
import type { RecipientGroup } from "../console/files/recipients";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors } from "../design/theme";

/**
 * The share dialog open over a plain page, for screenshots: `/e2e-fixture?screen=share-dialog`.
 *
 * It is the real `ShareDialog`, drawn with dense invented data: one note shared with four people in two roles, one
 * pending email invitation, one group, and link sharing on (so the collect and short-name rows show). Every name and
 * address is invented (`Example`, `example.com`), and every write only resolves, so nothing reaches an account.
 */
export function ShareDialogFixture() {
  const styles = useThemedStyles(makeStyles);

  const owner: AccessMember = {
    userId: "u-sam",
    role: "owner",
    name: "Sam Example",
    email: "sam@example.com",
    isMe: true,
  };
  const members: AccessMember[] = [
    owner,
    { userId: "u-avery", role: "editor", name: "Avery Example", email: "avery@example.com", isMe: false },
    { userId: "u-jordan", role: "member", name: "Jordan Sample", email: "jordan@example.com", isMe: false },
    { userId: "u-lee", role: "editor", name: "Lee Placeholder", email: "lee@example.com", isMe: false },
    { userId: "u-morgan", role: "member", name: "Morgan Demo", email: "morgan@example.com", isMe: false },
  ];

  const list: GrantList = {
    version: 1,
    kind: "file",
    base: "private",
    tier: "private",
    from: null,
    domains: [],
    grantees: [
      { kind: "user", userId: "u-avery", label: "Avery Example", detail: "avery@example.com", member: true, role: "edit" },
      { kind: "user", userId: "u-jordan", label: "Jordan Sample", detail: "jordan@example.com", member: true, role: "view" },
      { kind: "user", userId: "u-lee", label: "Lee Placeholder", detail: "lee@example.com", member: true, role: "edit" },
      { kind: "user", userId: "u-morgan", label: "Morgan Demo", detail: "morgan@example.com", member: true, role: "view" },
      { kind: "email", email: "pat@example.com", role: "view" },
      { kind: "group", groupId: "g-example-crew", name: "example-crew", label: "@example-crew", count: 3, role: "view" },
    ],
  };
  const grants: ShareGrants = { list, save: async () => null, saving: false };

  // Link sharing on: an open link to this note, which turns on the collect and short-name rows beneath General access.
  const shares: NoteShare[] = [
    {
      shareId: "s-open",
      token: "example-token-open",
      recipient: "Anyone with the link",
      audience: "anyone",
      entryPath: "Example/Roadmap.md",
      titleInPreview: false,
      collecting: false,
      createdAt: 0,
    },
    // One made for a person by name, before people were added to the note itself.
    {
      shareId: "s-named",
      token: "example-token-named",
      recipient: "@robin",
      audience: "name",
      entryPath: "Example/Roadmap.md",
      titleInPreview: false,
      collecting: false,
      createdAt: 0,
    },
  ];

  const groups: RecipientGroup[] = [{ name: "example-crew", label: "@example-crew", liveCount: 3 }];

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.column}>
        <Text variant="paneTitle">Example workspace</Text>
        <Text variant="body">Roadmap</Text>
        <Text variant="body">Plan for the spring release. Owners review it on Mondays and send notes to the group.</Text>
        <Text variant="body">Open questions: pricing for the example tier, and who signs off the handoff.</Text>
      </View>
      <ShareDialog
        path="Example/Roadmap.md"
        shares={shares}
        origin="https://example.com"
        onShare={() => {}}
        onCopyLink={async () => ({ ok: true, message: null })}
        onRevoke={() => {}}
        onSetPreviewTitle={() => {}}
        onSetSlug={async () => true}
        onSetCollecting={async () => true}
        onClose={() => {}}
        access={{ visibility: "private", exception: true, members }}
        context={{ slug: "example", kind: "shared", viewerIsOwner: true }}
        grants={grants}
        groups={groups}
        entryKind="file"
      />
    </ScrollView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flexGrow: 1, backgroundColor: colors.ground, paddingVertical: 40, paddingHorizontal: 16, alignItems: "center" },
    column: { width: "100%", maxWidth: 640, gap: 10 },
  });
