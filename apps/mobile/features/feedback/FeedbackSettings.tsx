import { useState } from "react";
import { Platform } from "react-native";
import { useConvexAuth } from "convex/react";
import { Switch } from "../design/components/Switch";
import { useCanSendFeedback } from "./transport";
import {
  setPreferences,
  useTelemetryPreferences,
  type TelemetryPreferences,
} from "../observability/preferences";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../console/settings/rows/SettingsRow";
import type { SettingsIconName } from "../console/settings/rows/settingsDrawings";
import { settingsSectionLabel } from "../console/settings/sections";
import { openFeedback } from "./request";
import { useTexSharing } from "./texSharing";

/**
 * Settings › Crash and usage reports: a switch for each thing the early-beta
 * notice describes, and what is never collected.
 *
 * No shake row: shake-to-report needs a native module this build does not
 * carry, and a row that cannot work is left out rather than greyed.
 */
export function FeedbackSettings({ workspaceId = null, endpoint = null }: { workspaceId?: string | null; endpoint?: string | null } = {}) {
  const prefs = useTelemetryPreferences();
  const canReport = useCanSendFeedback();
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reading, setReading] = useState(false);

  const change = (patch: Partial<TelemetryPreferences>) => {
    setFailed(false);
    // The stored value is the truth: the switch moves when the write lands,
    // and stays where it was when it does not.
    setPreferences(patch).catch(() => setFailed(true));
  };

  const loading = prefs === null;
  const web = Platform.OS === "web";

  // Tex conversations are the account's alone: no device copy, off until they say yes. Tex keeps the yes, asked
  // through the gateway on the console's own grant (`texSharing.ts`).
  const { isAuthenticated } = useConvexAuth();
  const { sharing, set: setSharing } = useTexSharing({ workspaceId: isAuthenticated ? workspaceId : null, endpoint });
  const changeSharing = (share: boolean) => {
    setFailed(false);
    setSharing(share).then((landed) => landed || setFailed(true));
  };

  const countsOff = prefs?.screenCounts === false;
  return (
    <SettingsPage title={settingsSectionLabel("feedback")}>
      <SettingsGroup>
        <SwitchRow
          icon="bug"
          title="Crash reports"
          line="Names and text removed"
          value={prefs?.crashReports ?? true}
          disabled={loading}
          onChange={(crashReports) => change({ crashReports })}
          testID="privacy-crash-reports"
        />
        <SwitchRow
          icon="grid"
          title="Screen counts"
          line="Linked to your account"
          value={prefs?.screenCounts ?? true}
          disabled={loading}
          onChange={(screenCounts) => change({ screenCounts })}
          testID="privacy-screen-counts"
        />
        {web ? (
          <SwitchRow
            icon="video"
            title="Screen recordings"
            line={countsOff ? "Off while screen counts are off" : "Words and pictures hidden"}
            value={(prefs?.recordings ?? true) && !countsOff}
            disabled={loading || countsOff}
            onChange={(recordings) => change({ recordings })}
            testID="privacy-recordings"
          />
        ) : null}
        {isAuthenticated && workspaceId !== null ? (
          <>
            <SwitchRow
              icon="chat"
              title="Share finished Tex chats"
              line="The Context team can read them"
              value={sharing === true}
              disabled={sharing === undefined || sharing === null}
              // Turning it on is a yes to somebody reading: said in full first. Off is at once.
              onChange={(next) => (next ? setAsking(true) : (setAsking(false), changeSharing(false)))}
              testID="privacy-tex-conversations"
            />
            {asking && sharing !== true ? (
              <RowDetail testID="privacy-tex-conversations-ask">
                <RowNote>
                  When a chat with Tex ends, the Context team can read it, with a score of how it went. To try a fix
                  they can text a test copy, where Tex reads your notes as it would for you; nothing done there changes your
                  notes or reaches anyone.
                </RowNote>
                <RowButtons>
                  <RowButton
                    label="Share"
                    kind="primary"
                    accessibilityLabel="Share finished Tex conversations with the Context team"
                    onPress={() => {
                      setAsking(false);
                      changeSharing(true);
                    }}
                    testID="privacy-tex-conversations-share"
                  />
                  <RowButton label="Cancel" onPress={() => setAsking(false)} testID="privacy-tex-conversations-cancel" />
                </RowButtons>
              </RowDetail>
            ) : null}
          </>
        ) : null}
        {failed ? <RowProblem testID="privacy-save-failed">Couldn't save that change. Try again.</RowProblem> : null}
        <SettingsRow
          icon="shield"
          title="What we never collect"
          control={
            <RowButton
              label={reading ? "Close" : "Read"}
              expanded={reading}
              accessibilityLabel={reading ? "Close what we never collect" : "Read what we never collect"}
              onPress={() => setReading(!reading)}
              testID="privacy-never-collected"
            />
          }
        />
        {reading ? (
          <RowDetail>
            <RowNote>
              Note text, titles, folder names, links, your email or your @handle, unless you put them in a report yourself, or
              share Tex chats above.
            </RowNote>
          </RowDetail>
        ) : null}
        {canReport ? (
          <SettingsRow
            icon="mail"
            title="Feedback"
            control={<RowButton label="Send" accessibilityLabel="Send feedback" onPress={() => openFeedback("settings")} testID="privacy-send-feedback" />}
          />
        ) : null}
      </SettingsGroup>
    </SettingsPage>
  );
}

function SwitchRow({
  icon,
  title,
  line,
  value,
  disabled,
  onChange,
  testID,
}: {
  icon: SettingsIconName;
  title: string;
  line: string;
  value: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
  testID: string;
}) {
  return (
    <SettingsRow
      icon={icon}
      title={title}
      value={line}
      control={<Switch value={value} onValueChange={onChange} label={title} disabled={disabled} testID={testID} />}
    />
  );
}
