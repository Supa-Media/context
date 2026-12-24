import { useCallback, useState } from "react";
import { GoogleConnectionsCard } from "../../google/GoogleConnectionsCard";
import { LiveOldCopies } from "../../google/LiveOldCopies";
import { selectedContext, type ConsoleData } from "../../types";
import { SettingsGroup, SettingsRow } from "../rows/SettingsRow";

/**
 * Mail and calendar: the Google accounts the AI reads and, while the owner has
 * not answered, the Old copies row. There is no per-account forwarding address
 * (Dev, 2026-12-01), so nothing here advertises one.
 *
 * `GoogleConnectionsCard` draws Add and Disconnect only with `googleActions`,
 * absent for anybody who is not the owner.
 */
export function SourcesPanel({ data }: { data: ConsoleData }) {
  const current = selectedContext(data);
  const personal = current?.kind === "personal";
  const [oldCopiesOpen, setOldCopiesOpen] = useState(false);
  const closeOldCopies = useCallback(() => setOldCopiesOpen(false), []);
  // Old copies are the owner's to answer, read from the server: never in the demo.
  const oldCopies = personal && current !== null && current.role === "owner" && !data.demo ? current.id : null;

  if (oldCopies !== null && oldCopiesOpen) {
    return <LiveOldCopies workspaceId={oldCopies} open onOpen={() => {}} onClose={closeOldCopies} />;
  }

  if (!personal) {
    return (
      <SettingsGroup title="Mail and calendar">
        <SettingsRow icon="mail" title="Mail and calendar" value="In your personal workspace" />
      </SettingsGroup>
    );
  }
  return (
    <GoogleConnectionsCard
      connections={data.googleConnections}
      actions={data.googleActions}
      loading={data.loading}
      old={
        oldCopies === null ? null : (
          <LiveOldCopies workspaceId={oldCopies} open={false} onOpen={() => setOldCopiesOpen(true)} onClose={() => {}} />
        )
      }
    />
  );
}
