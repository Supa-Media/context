import { useState } from "react";
import { View } from "react-native";
import { Button } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { StatusWords } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { space } from "../../../design/tokens";
import { approvalVote, type Chart, type Confirmation, type Review, type Vote } from "./projectAuthority";

const reasonText: Record<string, string> = {
  human_ruling: "Decided by a direct human ruling.",
  conflicting_rulings: "Human rulings conflict.",
  conflicting_votes: "Agent votes conflict.",
  declined: "An agent declined the request.",
  missing_authorized_human: "No authorized reviewer is on the reporting path.",
  impossible_quorum: "Too few eligible agents to reach quorum.",
  timeout: "Agent review timed out.",
};

const deliveryText: Record<string, string> = {
  pending: "Waiting to update the project step.",
  queued: "Project step updated. Resume delivery is queued.",
  held: "Project step updated. Resume delivery is on hold.",
  acknowledged: "Resume delivery acknowledged.",
};

export function ApprovalReview({
  review,
  own,
  chart,
  chartVersion,
  needsReload,
  onReload,
  name,
  busy,
  onVote,
  onRetry,
}: {
  review: Review;
  own: string[];
  chart: Chart;
  chartVersion: number;
  needsReload: boolean;
  onReload: () => void;
  name: (id: string) => string;
  busy: boolean;
  onVote: (vote: Vote) => void;
  onRetry: () => void;
}) {
  const [position, setPosition] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const open = review.status === "pending" || review.status === "escalate" || review.status === "blocked";
  const eligible = chart.positions
    .filter(
      ({ id, kind, actor }) =>
        kind === "human" && actor && own.includes(id) && chart.authorizedHumans[review.area]?.includes(id),
    )
    .map(({ id }) => id);
  const delegations = chart.links.filter(
    (link) => link.areas.includes(review.area) && link.actions.includes(review.decision),
  );
  const vote =
    confirmation === null ? null : approvalVote({ ...review, eligible, approved: [] }, confirmation, reason);
  const actions = position !== null && eligible.includes(position) && open;
  if (needsReload) {
    return (
      <View style={{ gap: space.x3 }}>
        <Text variant="paneTitle" role="heading" aria-level={1}>
          Approval review
        </Text>
        <Button label="Reload review" size="lg" disabled={busy} onPress={onReload} />
      </View>
    );
  }
  return (
    <View style={{ gap: space.x3 }}>
      <Text variant="rowSub">Approval review</Text>
      <Text variant="paneTitle" role="heading" aria-level={1}>
        {review.subject || review.decision}
      </Text>
      {!!review.subject && <Text variant="rowSub">Decision · {review.decision}</Text>}
      <Text variant="rowSub">Project · {review.project}</Text>
      <Text variant="rowSub">Step · {review.step}</Text>
      <Text variant="rowSub">Area · {review.area}</Text>
      {!!review.owner && <Text variant="rowSub">Step owner · {review.owner}</Text>}
      {!!review.evidence && <Text variant="rowSub">Evidence · {review.evidence}</Text>}
      <StatusWords
        tone={
          review.status === "declined" || review.status === "blocked" ? "blocked" : open ? "waiting" : "done"
        }
      >
        {review.status === "escalate" ? "Escalated" : review.status[0].toUpperCase() + review.status.slice(1)}
        {open && review.nextHuman ? ` · Waiting for ${name(review.nextHuman)}` : ""}
      </StatusWords>
      {review.reason && reasonText[review.reason] && (
        <Text variant="rowSub">{reasonText[review.reason]}</Text>
      )}
      {review.delivery && deliveryText[review.delivery] && (
        <Text variant="rowSub">{deliveryText[review.delivery]}</Text>
      )}
      {review.guidance && (
        <View style={{ gap: space.x1 }}>
          <Text variant="rowTitle" role="heading" aria-level={2}>
            Policy guidance
          </Text>
          <Text variant="rowSub">Source · {review.guidance.path}</Text>
          <Text variant="rowSub">{review.guidance.text}</Text>
        </View>
      )}
      {!!review.feedback?.length && <Text variant="rowTitle">Review feedback</Text>}
      {review.feedback?.map((item) => (
        <Text variant="rowSub" key={item.position}>
          {name(item.position)} · {item.outcome === "approve" ? "Approved" : "Declined"} · {item.reason}
        </Text>
      ))}
      <View style={{ gap: space.x2 }}>
        <Text variant="rowTitle" role="heading" aria-level={2}>
          Decision authority
        </Text>
        <Text variant="rowSub">
          Scope · {review.area} · {review.decision}
        </Text>
        <Text variant="rowSub">
          Chart version · {chartVersion} · Review version {review.version}
        </Text>
        {eligible.length > 0 && <Text variant="rowSub">Direct human ruling · Workspace chart reviewers</Text>}
      </View>
      {delegations.length > 0 && (
        <View style={{ gap: space.x2 }}>
          <Text variant="rowTitle" role="heading" aria-level={2}>
            Delegations recorded on the chart
          </Text>
          {delegations.map((link) => (
            <View key={JSON.stringify([link.from, link.to])} style={{ gap: space.x1 }}>
              <Text variant="rowSub">
                {name(link.from)} acts for {name(link.to)}
              </Text>
              <Text variant="rowSub">
                Grant scope · {link.areas.join(", ")} · {link.actions.join(", ")}
              </Text>
              <Text variant="rowSub">Exclusions · {link.exclusions?.join(", ") || "None listed"}</Text>
              <Text variant="rowSub">
                Source · {link.source || "Workspace chart"}
                {link.grantor ? ` · Grantor ${link.grantor}` : ""}
              </Text>
              <Text variant="rowSub">
                Expires ·{" "}
                {link.expiresAt == null ? "No expiry listed" : new Date(link.expiresAt).toLocaleString()}
              </Text>
            </View>
          ))}
        </View>
      )}
      {open && eligible.length === 0 && (
        <Text variant="rowSub">An eligible reviewer can decide this request.</Text>
      )}
      {open && eligible.length > 0 && (
        <>
          <Text variant="rowTitle" role="heading" aria-level={2}>
            Acting position
          </Text>
          <ViewSwitch
            label="Acting position"
            role="radiogroup"
            wrap
            minOptionHeight={44}
            value={position}
            options={eligible.map((value) => ({ value, label: name(value) }))}
            disabled={busy}
            onChange={(value) => {
              setPosition(value);
              setConfirmation(null);
              setReason("");
            }}
          />
        </>
      )}
      {actions && confirmation === null && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.x2 }}>
          <Button
            label="Approve"
            kind="primary"
            size="lg"
            disabled={busy}
            onPress={() =>
              setConfirmation({
                version: review.version,
                position,
                outcome: "approve",
              })
            }
          />
          <Button
            label="Decline"
            size="lg"
            disabled={busy}
            onPress={() =>
              setConfirmation({
                version: review.version,
                position,
                outcome: "decline",
              })
            }
          />
        </View>
      )}
      {actions && vote !== null && (
        <>
          <Text variant="rowTitle">
            {vote.outcome === "approve" ? "Approve" : "Decline"} as {name(vote.position)}
          </Text>
          <Text variant="rowSub">
            Scope · {review.area} · {review.decision}
          </Text>
          <TextField
            label="Reason (saved as review feedback)"
            optional
            multiline
            maxLength={4096}
            value={reason}
            onChangeText={setReason}
            editable={!busy}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.x2 }}>
            <Button
              kind="primary"
              size="lg"
              label={vote.outcome === "approve" ? "Confirm approval" : "Confirm decline"}
              disabled={busy}
              onPress={() => {
                setConfirmation(null);
                onVote(vote);
              }}
            />
            <Button label="Cancel" size="lg" disabled={busy} onPress={() => setConfirmation(null)} />
          </View>
        </>
      )}
      {(review.delivery === "pending" || review.delivery === "queued") && (
        <Button label="Retry delivery" size="lg" disabled={busy} onPress={onRetry} />
      )}
      {review.status === "pending" && (
        <Button label="Check for escalation" size="lg" disabled={busy} onPress={onRetry} />
      )}
    </View>
  );
}
