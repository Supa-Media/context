import { MembersSection } from "../../members/MembersSection";
import { shareBackSuggestions } from "../../members/members";
import { selectedContext, type ConsoleData } from "../../types";
import { SettingsGroup, SettingsPage } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";
import { GroupsPanel } from "./GroupsPanel";
import { OrganizationCard } from "./OrganizationCard";
import { PrivacyExplain, PrivacyPanel } from "./PrivacyPanel";
import { SharedLinksPanel } from "./SharedLinksPanel";

/**
 * Settings › People & sharing: who is here, who sees each folder, what was
 * handed out one link at a time, and (one press deeper) groups and activity.
 *
 * Presentation only: `PrivacyPanel` still reads the live manifest through the
 * same pure modules, and the members, groups and shares views are the same
 * owner-gated shapes they were.
 */
export function SharingSection({ data }: { data: ConsoleData }) {
  const current = selectedContext(data);
  return (
    <SettingsPage title={settingsSectionLabel("sharing")}>
      <MembersSection
        view={data.members}
        /*
          Defensive because this pane is rendered from fixtures that carry only
          the half of `members` their own subject needs. A missing invitations
          list is "nobody to suggest", not a crash.
        */
        shareBackWith={
          Array.isArray(data.members?.invitations)
            ? shareBackSuggestions(data.contexts, data.members)
            : []
        }
      />

      {current !== null && current.kind === "shared" && current.role === "owner" && !data.demo ? (
        <OrganizationCard workspaceId={current.id} />
      ) : null}

      <PrivacyPanel data={data} />

      <SettingsGroup title="More">
        <SharedLinksPanel view={data.shares} />
        <GroupsPanel view={data.groups} members={data.members.members} slug={current?.slug.replace(/^@/, "") ?? ""} />
        <PrivacyExplain data={data} />
      </SettingsGroup>
    </SettingsPage>
  );
}
