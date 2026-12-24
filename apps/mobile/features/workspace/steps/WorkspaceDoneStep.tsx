import { endpointForContext } from "../../console/endpoints";
import { MCP_ENDPOINT } from "../../console/placeholderData";
import { RowButton, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { useCopy } from "../../design/useCopy";
import { CopiedTick } from "../../design/components/CopiedTick";
import { FlowButton, FlowFoot, FlowGroup, FlowNote } from "../../flow/Flow";
import { describeInvitesSent, peopleCaveat } from "../create";
import type { CreateWorkspaceController } from "../useCreateWorkspace";

/**
 * Step 6 — what exists now.
 *
 * The endpoint is the workspace's own, not the person's. It does not report
 * how many people have access, because the answer is one: invitations are
 * outstanding until they are answered, so the row says how long they stand.
 */
export function WorkspaceDoneStep({
  controller,
  onOpenWorkspace,
  onOpenPeople,
}: {
  controller: CreateWorkspaceController;
  onOpenWorkspace: () => void;
  /** The workspace's People & sharing settings. */
  onOpenPeople: () => void;
}) {
  const slug = controller.created?.slug ?? "the workspace";
  // The workspace's **own** URL, not the bare endpoint. `null` for a
  // self-hosted deployment whose routing this screen must not guess at — see
  // `endpointForContext` — in which case the plain endpoint is still true.
  const endpoint = endpointForContext(MCP_ENDPOINT, slug) ?? MCP_ENDPOINT;
  const copy = useCopy(endpoint);
  const sent = controller.sendResult?.sent.length ?? 0;
  const caveat = peopleCaveat(controller.shape);

  return (
    <>
      <FlowGroup>
        <SettingsRow
          icon="people"
          title={describeInvitesSent(sent) ?? "Nobody invited yet"}
          value={sent === 0 ? null : "They have 7 days to join"}
          control={
            <RowButton
              label={sent === 0 ? "Invite" : "Manage"}
              accessibilityLabel={sent === 0 ? "Invite people" : "Manage people"}
              onPress={onOpenPeople}
              testID="workspace-done-people"
            />
          }
        />
        <SettingsRow
          icon="link"
          title="Connect an AI app"
          value={endpoint.replace(/^https?:\/\//, "").replace(/\/mcp$/, "")}
          valueTestID="workspace-done-endpoint"
          control={<RowButton label={copy.label} leading={<CopiedTick on={copy.copied} />} accessibilityLabel="Copy the MCP endpoint" onPress={copy.copy} testID="workspace-done-endpoint-copy" />}
        />
      </FlowGroup>
      {caveat ? <FlowNote tone="warn">{caveat}</FlowNote> : null}
      <FlowFoot>
        <FlowButton kind="primary" label="Open it" accessibilityLabel={`Open @${slug}`} onPress={onOpenWorkspace} testID="workspace-done-open" />
      </FlowFoot>
    </>
  );
}
