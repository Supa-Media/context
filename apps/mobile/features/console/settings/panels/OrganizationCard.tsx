import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { Switch } from "../../../design/components/Switch";
import { RowButton, RowControls, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { PickMenu } from "./PickMenu";
import {
  NO_OFFER,
  ORGANIZATION_INTRO,
  ROLE_LABELS,
  domainTitle,
  joinedLine,
  offerLine,
  type DomainRole,
} from "./organization";

/**
 * "Your organization" (Dev2, 2026-10-09, board s3): a shared workspace opened
 * to everyone at an email domain. Owners of shared workspaces only; the
 * server refuses everybody else and decides which domains may be added. One
 * switch per domain, and what the people joining that way can do.
 */
export function OrganizationCard({ workspaceId }: { workspaceId: string }) {
  const id = workspaceId as Id<"workspaces">;
  const card = useQuery(api.functions.workspaceDomains.listWorkspaceDomains, { workspaceId: id });
  const addDomain = useMutation(api.functions.workspaceDomains.addWorkspaceDomain);
  const updateDomain = useMutation(api.functions.workspaceDomains.updateWorkspaceDomain);
  const removeDomain = useMutation(api.functions.workspaceDomains.removeWorkspaceDomain);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError((failure as { data?: { message?: string } })?.data?.message ?? "That didn't work. Try again.");
    }
  }

  if (card === undefined) return null;
  return (
    <SettingsGroup title="Your organization" testID="organization">
      {card.domains.map((row, index) => (
        <SettingsRow
          key={row.domain}
          icon="people"
          title={domainTitle(row.domain)}
          value={`${ROLE_LABELS[row.role]} · ${joinedLine(row.joined, row.enabled)}`}
          control={
            <RowControls>
              <PickMenu<DomainRole | "remove">
                label="Change"
                options={[
                  { key: "member", label: ROLE_LABELS.member },
                  { key: "editor", label: ROLE_LABELS.editor },
                  { key: "remove", label: "Remove domain", danger: true },
                ]}
                selected={row.role}
                onPick={(key) =>
                  void run(() =>
                    key === "remove"
                      ? removeDomain({ workspaceId: id, domain: row.domain })
                      : updateDomain({ workspaceId: id, domain: row.domain, role: key }),
                  )
                }
                accessibilityLabel={`What people at ${row.domain} can do`}
                testID={`organization-role-${index}`}
              />
              <Switch
                value={row.enabled}
                onValueChange={(enabled) => void run(() => updateDomain({ workspaceId: id, domain: row.domain, enabled }))}
                label={domainTitle(row.domain)}
                testID={`organization-switch-${index}`}
              />
            </RowControls>
          }
        />
      ))}
      <SettingsRow
        icon="plus"
        title={card.domains.length === 0 ? "Everyone at your organization" : "Another domain"}
        control={
          <RowButton
            label={adding ? "Close" : "Add"}
            expanded={adding}
            accessibilityLabel={adding ? "Close the list of domains" : "Add a domain"}
            onPress={() => setAdding(!adding)}
            testID="organization-add"
          />
        }
      />
      {adding ? (
        <>
          {/* What adding a domain gives, said where it is given. */}
          <RowDetail>
            <RowNote>{card.offer.length === 0 ? NO_OFFER : ORGANIZATION_INTRO}</RowNote>
          </RowDetail>
          {card.offer.map((row) => (
            <SettingsRow
              key={row.domain}
              nested
              title={row.domain}
              value={offerLine(row.status, row.email)}
              control={
                row.status === "ok" ? (
                  <RowButton
                    label="Add"
                    accessibilityLabel={`Add ${row.domain}`}
                    onPress={() =>
                      void run(async () => {
                        await addDomain({ workspaceId: id, domain: row.domain });
                        setAdding(false);
                      })
                    }
                    testID={`organization-add-${row.domain}`}
                  />
                ) : null
              }
            />
          ))}
        </>
      ) : null}
      {error === null ? null : <RowProblem>{error}</RowProblem>}
    </SettingsGroup>
  );
}
