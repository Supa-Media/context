import { errorWords } from "../../files/browser/errorWords";
import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback, useEffect, useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { Button, ButtonGroupContext } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { ConsoleContext } from "../../types";
import { ApprovalReview } from "./ApprovalReview";
import { OrganizationFolder } from "./OrganizationFolderEntry";
import {
  positionName,
  requestAuthority,
  type Chart,
  type Organization,
  type Request,
  type Review,
} from "./projectAuthority";

type AuthorityState = Organization & { authorityStale?: boolean };
type DecisionGrants = Omit<Chart, "positions">;

const phoneButtons = { size: "lg", fill: false } as const;
const emptyChart: Chart = {
  positions: [],
  links: [],
  rules: [],
  authorizedHumans: {},
};

export function OrganizationSettings({ context }: { context: ConsoleContext }) {
  return <WorkspaceOrganizationSettings key={JSON.stringify([context.id, context.slug])} context={context} />;
}

function WorkspaceOrganizationSettings({ context }: { context: ConsoleContext }) {
  const mint = useConsoleGrant();
  const compact = useWindowDimensions().width < 880;
  const [organization, setOrganization] = useState<AuthorityState | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [reloadPending, setReloadPending] = useState(false);
  const [folderRevision, setFolderRevision] = useState(0);
  const [lookup, setLookup] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showLoading, setShowLoading] = useState(false);
  const pending = useRef(false);
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(null);

  const run = useCallback(
    async (request: Request, refreshChart = false) => {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      setError("");
      try {
        const url = `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(context.slug)}/files/project-authority`;
        const send = (request: Request) =>
          requestAuthority({
            url,
            workspaceId: context.id,
            request,
            token: async (refresh) =>
              (await mint({ workspaceId: context.id as Id<"workspaces"> }, refresh)).accessToken,
          });
        const acceptChart = (body: unknown) => {
          const next = body as AuthorityState;
          if (
            !Number.isInteger(next.version) ||
            (next.chart !== null &&
              (!Array.isArray(next.chart?.positions) ||
                !Array.isArray(next.chart.links) ||
                !Array.isArray(next.chart.rules) ||
                !next.chart.authorizedHumans))
          ) {
            throw new Error("The workspace returned an unreadable chart.");
          }
          setOrganization(next);
        };
        if (refreshChart) acceptChart(await send({ action: "chart" }));
        let body = await send(request);
        if (request.action === "open" && typeof body.id === "string") {
          setCode(body.id);
          body = await send({ action: "read", id: body.id });
        }
        if (request.action === "chart" || request.action === "configure") {
          acceptChart(body);
          if (request.action === "configure") {
            setDraft(null);
            setFolderRevision((revision) => revision + 1);
          }
        } else {
          const next = body as unknown as Review;
          if (typeof next.id !== "string" || !Number.isInteger(next.version) || !next.status) {
            throw new Error("The workspace returned an unreadable review.");
          }
          setNeedsReload(false);
          setReview({
            ...next,
            eligible: next.eligible ?? [],
            approved: next.approved ?? [],
          });
          setCode(next.id);
          setOrganization((current) =>
            current === null
              ? null
              : {
                  ...current,
                  reviews: (current.reviews ?? []).filter(
                    (item) => item.id !== next.id || next.status === "pending",
                  ),
                },
          );
        }
      } catch (issue) {
        setError(errorWords(issue, "The workspace couldn’t complete this request."));
        if (request.action === "vote" || request.action === "retry") setNeedsReload(true);
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [context.id, context.slug, mint],
  );

  useEffect(() => {
    void run({ action: "chart" });
  }, [run]);
  useEffect(() => {
    if (!reloadPending || busy) return;
    setReloadPending(false);
    void run({ action: "chart" });
  }, [busy, reloadPending, run]);
  useEffect(() => {
    if (!busy) {
      setShowLoading(false);
      return;
    }
    const timeout = setTimeout(() => setShowLoading(true), 1000);
    return () => clearTimeout(timeout);
  }, [busy]);
  const chart = organization?.chart ?? emptyChart;
  const name = (id: string) => {
    const position = chart.positions.find((item) => item.id === id);
    return position ? positionName(position) : id;
  };
  const reloadAuthority = () => {
    setDraft(null);
    setReloadPending(true);
  };
  const save = () => {
    if (!draft || context.role !== "owner") return;
    let grants: DecisionGrants;
    try {
      const value = JSON.parse(draft.text) as DecisionGrants;
      if (
        !Array.isArray(value?.links) ||
        !Array.isArray(value.rules) ||
        !value.authorizedHumans ||
        typeof value.authorizedHumans !== "object" ||
        Array.isArray(value.authorizedHumans) ||
        Object.keys(value).some((key) => !["links", "rules", "authorizedHumans"].includes(key))
      ) {
        throw new Error();
      }
      const { links, rules, authorizedHumans } = value;
      grants = { links, rules, authorizedHumans };
    } catch {
      setError("Enter links, rules, and authorizedHumans by area.");
      return;
    }
    void run({
      action: "configure",
      chart: {
        ...grants,
        positions: chart.positions.map(({ id, title, actor, parent, kind, areas, metrics }) => ({
          id,
          title,
          actor,
          parent,
          kind,
          areas,
          metrics,
        })),
      },
      expectedVersion: draft.version,
    });
  };

  return (
    <ButtonGroupContext.Provider value={compact ? phoneButtons : null}>
      <View style={{ gap: space.x4 }}>
        {review === null && (
          <Text variant="paneTitle" role="heading" aria-level={1}>
            Organization
          </Text>
        )}
        {!!error && (
          <Text variant="rowSub" accessibilityRole="alert">
            {error}
          </Text>
        )}
        {busy && showLoading && (
          <Text variant="rowSub" accessibilityLiveRegion="polite">
            {organization ? "Updating workspace…" : "Loading organization…"}
          </Text>
        )}
        <View style={review !== null ? { display: "none" } : undefined}>
          <OrganizationFolder
            key={folderRevision}
            context={context}
            onPositionsChanged={reloadAuthority}
          />
        </View>
        {review === null && (
          <>
            {organization?.authorityStale === true && (
              <Text variant="rowSub">Decision grants are paused until the position notes are fixed.</Text>
            )}
            {!busy && (organization === null || !!error || context.role === "owner") && (
              <Button label="Reload authority" onPress={reloadAuthority} />
            )}
          </>
        )}
        {organization !== null && (
          <>
            {review === null && (
              <>
                {context.role === "owner" && draft === null && (
                  <Button
                    label="Edit decision grants"
                    disabled={busy}
                    onPress={() => {
                      const { links, rules, authorizedHumans } = chart;
                      setDraft({
                        text: JSON.stringify({ links, rules, authorizedHumans }, null, 2),
                        version: organization.version,
                      });
                    }}
                  />
                )}
                {context.role === "owner" && draft !== null && (
                  <>
                    <TextField
                      label="Decision grants JSON"
                      value={draft.text}
                      multiline
                      autoCapitalize="none"
                      autoCorrect={false}
                      onChangeText={(text) => setDraft({ ...draft, text })}
                      editable={!busy}
                    />
                    <Button label="Save decision grants" disabled={busy} onPress={save} />
                    <Button label="Cancel editing" disabled={busy} onPress={() => setDraft(null)} />
                  </>
                )}
                <Text variant="rowTitle" role="heading" aria-level={2}>
                  Approvals
                </Text>
                {organization.reviews?.map((item) => (
                  <Button
                    key={item.id}
                    label={`Review · ${item.project} · ${item.step} · ${item.decision}`}
                    disabled={busy}
                    onPress={() => {
                      setReview(null);
                      void run({ action: "read", id: item.id });
                    }}
                  />
                ))}
                {organization.authorityStale !== true &&
                  chart.rules.map(({ project, step, area, decision }) => (
                    <Button
                      key={JSON.stringify([project, step, decision])}
                      label={`Request review · ${project} · ${step} · ${decision}`}
                      disabled={busy}
                      onPress={() => {
                        setReview(null);
                        void run({
                          action: "open",
                          project,
                          step,
                          area,
                          decision,
                        });
                      }}
                    />
                  ))}
                {review === null && (
                  <>
                    <Button
                      label={lookup ? "Hide review lookup" : "Find review by ID"}
                      disabled={busy}
                      onPress={() => setLookup(!lookup)}
                    />
                    {lookup && (
                      <>
                        <TextField
                          label="Review ID"
                          autoCapitalize="none"
                          autoCorrect={false}
                          value={code}
                          editable={!busy}
                          onChangeText={setCode}
                        />
                        <Button
                          label="Load review"
                          disabled={busy || !code.trim()}
                          onPress={() => void run({ action: "read", id: code.trim() })}
                        />
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {review !== null && (
              <View
                style={{
                  width: "100%",
                  maxWidth: 600,
                  alignSelf: "center",
                  gap: space.x4,
                }}
              >
                <Button
                  label="Close review"
                  size="lg"
                  disabled={busy}
                  style={{ alignSelf: "flex-start" }}
                  onPress={() => setReview(null)}
                />
                <ApprovalReview
                  key={`${organization.version}:${review.id}:${review.version}:${needsReload}`}
                  review={review}
                  own={organization.myPositions ?? []}
                  chart={chart}
                  chartVersion={organization.version}
                  needsReload={needsReload}
                  onReload={() => void run({ action: "read", id: review.id }, true)}
                  name={name}
                  busy={busy}
                  onVote={(vote) => void run({ action: "vote", ...vote })}
                  onRetry={() =>
                    void run({
                      action: "retry",
                      id: review.id,
                      expectedVersion: review.version,
                    })
                  }
                />
              </View>
            )}
          </>
        )}
      </View>
    </ButtonGroupContext.Provider>
  );
}
