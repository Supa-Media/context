import { useState } from "react";
import { View } from "react-native";
import { Button } from "../../../design/components/Button";
import { ChoiceGroup, TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { space } from "../../../design/tokens";
import { positionName, type Chart, type Position } from "./projectAuthority";

type PositionDraft = {
  id: string;
  title: string;
  actor: string;
  parent: string | null;
  kind: "human" | "bot";
  areas: string;
  metrics: string;
};

const blank: PositionDraft = {
  id: "",
  title: "",
  actor: "",
  parent: null,
  kind: "human",
  areas: "",
  metrics: "",
};
const kinds = [
  { value: "human", label: "Person" },
  { value: "bot", label: "Bot" },
] as const;
const lines = (value: string) =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

export function proposePosition(
  chart: Chart,
  editing: string | null,
  draft: PositionDraft,
): { error: string } | { chart: Chart; position: Position } {
  const id = editing ?? draft.id.trim();
  const previous = chart.positions.find((position) => position.id === editing);
  if (editing !== null && !previous)
    return { error: "This position changed. Reopen the editor and try again." };
  if (editing === null && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    return {
      error: "Use lowercase letters, numbers and hyphens for the position ID.",
    };
  }
  if (
    chart.positions.some(
      (position) => position.id === id && position.id !== editing,
    )
  ) {
    return { error: "This position ID already exists. Choose another ID." };
  }
  const areas = lines(draft.areas);
  const metrics = lines(draft.metrics);
  if (new Set(areas).size !== areas.length)
    return { error: "Enter each area once." };
  if (new Set(metrics).size !== metrics.length)
    return { error: "Enter each metric once." };
  const other = chart.positions.find(
    (position) =>
      position.id !== editing &&
      position.areas.some((area) => areas.includes(area)),
  );
  if (other)
    return {
      error: `One of these areas belongs to ${positionName(other)}. Use the area transfer to change owners.`,
    };
  for (const area of previous?.areas ?? []) {
    if (areas.includes(area)) continue;
    if (
      Object.hasOwn(chart.authorizedHumans, area) ||
      chart.links.some((link) => link.to === id && link.areas.includes(area))
    ) {
      return {
        error: `${area} has reviewers or an authority link. Review those settings before removing it.`,
      };
    }
  }
  const byId = new Map(
    chart.positions.map((position) => [position.id, position]),
  );
  const seen = new Set([id]);
  for (let manager = draft.parent; manager !== null;) {
    if (seen.has(manager))
      return {
        error:
          "This reporting parent would create a cycle. Choose another position.",
      };
    seen.add(manager);
    const parent = byId.get(manager);
    if (!parent) return { error: "Choose an existing reporting position." };
    manager = parent.parent ?? null;
  }
  if (
    draft.kind === "bot" &&
    Object.values(chart.authorizedHumans).some((reviewers) =>
      reviewers.includes(id),
    )
  ) {
    return {
      error:
        "This position is listed as a human reviewer. Change its reviewer assignments before choosing Bot.",
    };
  }
  const position: Position = {
    id,
    title: draft.title.trim() || undefined,
    kind: draft.kind,
    actor: draft.actor.trim() || null,
    parent: draft.parent,
    areas,
    metrics,
  };
  const positions = previous
    ? chart.positions.map((current) => (current.id === id ? position : current))
    : [...chart.positions, position];
  const proposedById = new Map(
    positions.map((current) => [current.id, current]),
  );
  for (const { area } of chart.rules) {
    const reviewers = chart.authorizedHumans[area] ?? [];
    let current = positions.find((candidate) => candidate.areas.includes(area));
    while (
      current &&
      !(
        current.kind === "human" &&
        current.actor &&
        reviewers.includes(current.id)
      )
    ) {
      current = current.parent ? proposedById.get(current.parent) : undefined;
    }
    if (!current)
      return {
        error: `${area} needs an occupied human reviewer in its reporting path.`,
      };
  }
  return { chart: { ...chart, positions }, position };
}

export function PositionEditor({
  chart,
  busy,
  onSave,
}: {
  chart: Chart;
  busy: boolean;
  onSave: (chart: Chart) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<PositionDraft>(blank);
  const [checked, setChecked] = useState(false);
  const [selectingNew, setSelectingNew] = useState(false);
  const [choosingPosition, setChoosingPosition] = useState(true);
  const [choosingParent, setChoosingParent] = useState(false);
  const patch = (values: Partial<PositionDraft>) => {
    setChecked(false);
    setDraft((current) => ({ ...current, ...values }));
  };
  const select = (position: Position | null) => {
    setChecked(false);
    setSelectingNew(position === null);
    setChoosingPosition(false);
    setChoosingParent(false);
    setEditing(position?.id ?? null);
    setDraft(
      position
        ? {
            id: position.id,
            title: position.title ?? "",
            actor: position.actor ?? "",
            kind: position.kind === "bot" ? "bot" : "human",
            parent: position.parent ?? null,
            areas: position.areas.join("\n"),
            metrics: (position.metrics ?? []).join("\n"),
          }
        : blank,
    );
  };
  const result = checked ? proposePosition(chart, editing, draft) : null;
  const byId = new Map(
    chart.positions.map((position) => [position.id, position]),
  );
  const positionChoice = (position: Position) => {
    const manager = position.parent ? byId.get(position.parent) : undefined;
    return {
      value: position.id,
      label: positionName(position),
      detail: [
        position.actor || "Vacant",
        manager ? `Reports to ${positionName(manager)}` : "No reporting parent",
        position.id,
      ].join(" · "),
    };
  };
  const parentLabel = (id: string | null) => {
    const parent = id === null ? undefined : byId.get(id);
    return parent
      ? `${positionName(parent)} · ${parent.id}`
      : "No reporting parent";
  };
  const old = chart.positions.find((position) => position.id === editing);
  return (
    <View style={{ gap: space.x2 }}>
      <Text variant="rowTitle" role="heading" aria-level={2}>
        Positions
      </Text>
      <Button
        label="Add position"
        kind="quiet"
        size="lg"
        disabled={busy}
        onPress={() => select(null)}
      />
      {chart.positions.length > 0 &&
        (choosingPosition ? (
          <ChoiceGroup
            label="Choose a position to edit"
            disabled={busy}
            value={editing}
            options={chart.positions.map(positionChoice)}
            onChange={(id) => select(byId.get(id) ?? null)}
          />
        ) : (
          <Button
            label="Choose a position to edit"
            size="lg"
            disabled={busy}
            onPress={() => setChoosingPosition(true)}
          />
        ))}
      {(selectingNew || editing !== null) && (
        <>
          {editing === null && (
            <TextField
              label="Position ID"
              value={draft.id}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(id) => patch({ id })}
            />
          )}
          <TextField
            label="Title (optional)"
            value={draft.title}
            editable={!busy}
            onChangeText={(title) => patch({ title })}
          />
          <ViewSwitch
            label="Occupant type"
            role="radiogroup"
            value={draft.kind}
            options={kinds}
            disabled={busy}
            onChange={(kind) => patch({ kind })}
          />
          <TextField
            label={
              draft.kind === "bot"
                ? "Bot ID (optional)"
                : "Person ID (optional)"
            }
            value={draft.actor}
            editable={!busy}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(actor) => patch({ actor })}
          />
          {draft.actor !== "" && (
            <Button
              label="Vacate position"
              kind="quiet"
              size="lg"
              disabled={busy}
              onPress={() => patch({ actor: "" })}
            />
          )}
          <Text variant="rowSub">
            Reporting parent · {parentLabel(draft.parent)}
          </Text>
          <Button
            label={
              choosingParent
                ? "Close reporting parent picker"
                : "Choose reporting parent"
            }
            size="lg"
            disabled={busy}
            onPress={() => setChoosingParent(!choosingParent)}
          />
          {choosingParent && (
            <ChoiceGroup
              label="Reporting parent"
              disabled={busy}
              value={draft.parent ?? ""}
              options={[
                { value: "", label: "No reporting parent" },
                ...chart.positions
                  .filter((position) => position.id !== editing)
                  .map(positionChoice),
              ]}
              onChange={(parent) => {
                patch({ parent: parent || null });
                setChoosingParent(false);
              }}
            />
          )}
          <TextField
            label="Area paths (one per line)"
            value={draft.areas}
            editable={!busy}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(areas) => patch({ areas })}
          />
          <TextField
            label="Metrics (one per line)"
            value={draft.metrics}
            editable={!busy}
            multiline
            onChangeText={(metrics) => patch({ metrics })}
          />
          <Button
            label="Preview position"
            kind="quiet"
            size="lg"
            disabled={busy}
            onPress={() => setChecked(true)}
          />
          {result && "error" in result && (
            <Text variant="rowSub" accessibilityRole="alert">
              {result.error}
            </Text>
          )}
          {result && "chart" in result && (
            <View style={{ gap: space.x2 }}>
              <Text variant="rowTitle">{positionName(result.position)}</Text>
              <Text variant="rowSub">
                Occupant · {result.position.actor ?? "Vacant"}
              </Text>
              <Text variant="rowSub">
                Reports to · {parentLabel(result.position.parent ?? null)}
              </Text>
              <Text variant="rowSub">
                Areas · {result.position.areas.join(", ") || "None assigned"}
              </Text>
              <Text variant="rowSub">
                Metrics ·{" "}
                {result.position.metrics?.join(", ") || "None assigned"}
              </Text>
              {old && old.actor !== result.position.actor && (
                <Text variant="rowSub">
                  The occupant change affects who can use this position’s
                  existing authority.
                </Text>
              )}
              <Button
                label="Save position"
                kind="primary"
                size="lg"
                disabled={busy}
                onPress={() => onSave(result.chart)}
              />
            </View>
          )}
        </>
      )}
    </View>
  );
}
