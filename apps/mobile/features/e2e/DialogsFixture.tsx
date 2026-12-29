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
import { ShareDialog } from "../console/files/ShareDialog";
import { PluginSuggestDialog } from "../console/plugins/PluginSuggestDialog";
import { PluginSettingsPane } from "../console/plugins/PluginSettingsPane";
import { InviteFriendsView } from "../referrals/InviteFriendsDialog";
import type { MyInvites } from "../referrals/invites";
import { FeedbackDialog } from "../feedback/FeedbackDialog";
import { RefusedDialog } from "../feedback/RefusedNotice";

/**
 * The shared Dialog's callers, one at a time over a page, for before/after
 * review of Standardized UI step 3 (Urkel checks each batch in light, dark and
 * at 390). Props-only dialogs: nothing here reads the control plane.
 *
 * `/e2e-fixture?screen=dialogs&at=lock|passphrase|plugin-text|report|emoji|sheet-sources|area-add|metric|email-proof|call-audio|about|secret-set|secret-replace|secret-delete|encryption-start|share|plugin-suggest|plugin-suggest-failed|plugin-settings|plugin-settings-error|invite-friends|invite-friends-blocked|feedback|feedback-offline|feedback-limited|feedback-failed|feedback-save-failed|feedback-refused|feedback-refused-many`
 * (the last six from Urkel's whole-app sweep, Dec 6, 2026; Allow for meeting
 * notes is on its own fixture, `screen=transcription-consent&at=dialog`).
 * The share, plugin and invite cases (Dec 10, 2026) use fake data only: the
 * share sheet's own props, a plugin's dialog and settings pane as the runtime
 * hands them over, and `InviteFriendsView` with its server calls stubbed.
 */
/** The note behind the dialogs: fake, but as full as a real one. */
const BACKDROP: [string, string][] = [
  ["Saturday release", "The sign-up page and starter notes go out together. Ada checks the preview at 9 AM; if the phone dialog clips, we hold that change and ship the rest. The release is staged by workspace and each rollout has an owner, a first check and a rollback note."],
  ["Release checklist", "Preview build passed on iOS, Android and web. Check invitation links, account switching, export, offline saves and the feedback queue. The help note is updated, support has the release summary, and the known issues list names every item still waiting."],
  ["Who checks what", "Lin reads every dialog at 390 in both themes. Marisol owns the copy. Tomas watches the error rate and queue depth for the first two hours after release. Ada confirms that account switching never shows another person's reports."],
  ["Work still moving", "The bulk invite flow has 18 of 24 cases complete. The second plugin settings page needs a keyboard pass. Storage migration is complete for 71 workspaces, with 12 waiting for their next sign-in. Each item has a next owner and a dated update."],
  ["Open questions", "Do we keep the old share link format for one week? Does the feedback dialog need the activity log on a phone, or only on desktop? Can support reproduce the failed-save case without network access? These are recorded for Monday's review."],
  ["Service notes", "Sign-in p95 is 420 ms against a 500 ms target. Preview failures: 2 of 186 builds, both recovered on retry. Feedback reports waiting: 7 across 5 test accounts. No customer reports were lost in the latest queue restart check."],
  ["Rollback and follow-up", "Each change sits behind its own flag. Turning one off needs no deploy; the release note names the flag beside each change. On Tuesday, review what people opened first, which dialogs they closed without acting, and the three slowest screens."],
];

const FEEDBACK_RESULTS: Record<string, { kind: "offline" | "limited" | "failed"; saveFailed?: boolean }> = {
  "feedback-offline": { kind: "offline" },
  "feedback-limited": { kind: "limited" },
  "feedback-failed": { kind: "failed" },
  "feedback-save-failed": { kind: "failed", saveFailed: true },
};

export function DialogsFixture({ at }: { at?: string }) {
  const colors = useColors();
  const none = () => {};
  const { width } = useWindowDimensions();
  return (
    <View style={{ flex: 1, backgroundColor: colors.ground }} testID="dialogs-fixture">
      <ScrollView contentContainerStyle={{ padding: 32, gap: 12, width: "100%" }}>
        <Text variant="paneTitle">Launch plan</Text>
        <Text variant="body">
          Notes for the team: what ships Saturday, who checks the preview, and what waits for Monday.
        </Text>
        {/* A full page behind every dialog, so a shot is never a dialog on empty ground. */}
        {BACKDROP.map(([head, body]) => (
          <View key={head} style={{ gap: 4, marginTop: 10 }}>
            <Text variant="rowTitle">{head}</Text>
            <Text variant="body">{body}</Text>
          </View>
        ))}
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
      {at === "share" ? (
        <ShareDialog
          path="projects/launch-plan.md"
          shares={[]}
          origin="https://context.lc"
          onShare={none}
          onCopyLink={() => Promise.resolve({ ok: true, message: null })}
          onRevoke={none}
          onSetPreviewTitle={none}
          onClose={none}
          access={{ visibility: "private", exception: false, members: [] }}
          onSetScope={none}
        />
      ) : null}
      {at === "plugin-suggest" || at === "plugin-suggest-failed" ? (
        <PluginSuggestDialog runtime={suggestRuntime(at === "plugin-suggest-failed")} />
      ) : null}
      {at === "plugin-settings" || at === "plugin-settings-error" ? (
        <PluginSettingsPane runtime={settingsRuntime(at === "plugin-settings-error")} />
      ) : null}
      {at === "invite-friends" || at === "invite-friends-blocked" ? (
        <InviteFriendsView
          onClose={none}
          mine={at === "invite-friends" ? INVITES : BLOCKED_INVITES}
          send={() => new Promise(() => {})}
          cancel={() => new Promise(() => {})}
          undoCancel={() => new Promise(() => {})}
        />
      ) : null}
      {at === "feedback" ? (
        <FeedbackDialog
          report={{ source: "menu", screen: "/projects/launch-plan", screenshot: Promise.resolve(null), openedAt: 0 }}
          onClose={none}
        />
      ) : null}
      {at !== undefined && at in FEEDBACK_RESULTS ? (
        <FeedbackDialog
          report={{ source: "menu", screen: "/projects/launch-plan", screenshot: Promise.resolve(null), openedAt: 0 }}
          onClose={none}
          startAt={FEEDBACK_RESULTS[at]}
        />
      ) : null}
      {at === "feedback-refused" || at === "feedback-refused-many" ? (
        <RefusedDialog count={at === "feedback-refused" ? 1 : 3} onDone={none} onSend={none} />
      ) : null}
    </View>
  );
}

/** A plugin's suggestion dialog open over a query, or the pick that did nothing. */
function suggestRuntime(failed: boolean): RuntimeView {
  const none = () => {};
  if (failed) {
    return { pickFailure: { pluginId: "bible-reference", reason: "no-note" }, actions: { dismissPickFailure: none } } as unknown as RuntimeView;
  }
  return {
    modal: {
      pluginId: "bible-reference",
      nonce: "fixture",
      placeholder: "Search a passage",
      instructions: [
        { command: "↑ ↓", purpose: "to move" },
        { command: "Enter", purpose: "to insert" },
      ],
    },
    actions: {
      askModalSuggestions: async () => [
        { text: "Genesis 1:1 In the beginning God created the heaven and the earth." },
        { text: "Ruth 1:16 Where you go I will go, and where you stay I will stay." },
        { text: "Psalm 23:1 The Lord is my shepherd; I shall not want." },
      ],
      pickModalSuggestion: none,
      dismissModal: none,
    },
  } as unknown as RuntimeView;
}

/** A plugin's settings pane with one of each control, or with `display()` failing part-way. */
function settingsRuntime(failed: boolean): RuntimeView {
  const none = () => {};
  return {
    settingsPane: {
      pluginId: "bible-reference",
      nonce: "fixture",
      error: failed ? "Cannot read properties of undefined" : null,
      rows: failed
        ? [{ kind: "heading", level: 2, text: "Translation" }]
        : [
            { kind: "heading", level: 2, text: "Translation" },
            { kind: "note", text: "Choose the translation a reference is quoted in." },
            {
              kind: "dropdown", index: 0, name: "translation", desc: "", label: "Translation", placeholder: "", disabled: false,
              value: "kjv", options: [{ value: "kjv", label: "King James" }, { value: "web", label: "World English" }],
            },
            { kind: "toggle", index: 1, name: "verses", desc: "", label: "Show verse numbers", placeholder: "", disabled: false, value: true },
            { kind: "text", index: 2, name: "prefix", desc: "", label: "Prefix", placeholder: "Bible: ", disabled: false, value: "" },
            { kind: "slider", index: 3, name: "size", desc: "", label: "Font size", placeholder: "", disabled: false, value: 14 },
            { kind: "button", index: 4, name: "clear", desc: "", label: "Clear cache", placeholder: "", disabled: false, value: "Clear" },
          ],
    },
    actions: { changeSetting: none, closeSettingsPane: none },
  } as unknown as RuntimeView;
}

const INVITES: MyInvites = {
  off: false,
  locked: null,
  unlocksAt: null,
  total: 3,
  left: 1,
  invites: [
    { id: "i1", email: "ada@example.com", status: "pending", sentAt: 1765324800000, expiresAt: 1766534400000, cancelledAt: null, joinedHandle: null },
    { id: "i2", email: "grace@example.com", status: "joined", sentAt: 1764460800000, expiresAt: 1765670400000, cancelledAt: null, joinedHandle: "grace" },
    { id: "i3", email: "alan@example.com", status: "cancelled", sentAt: 1763856000000, expiresAt: 1765065600000, cancelledAt: 1763942400000, joinedHandle: null },
  ],
};

const BLOCKED_INVITES: MyInvites = { ...INVITES, locked: "setup", invites: [] };
