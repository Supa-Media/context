import type { Id } from "@context/convex/_generated/dataModel";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Button } from "../../../design/components/Button";
import { ChoiceGroup, TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { toFileError } from "../../files/browser/errors";
import { useReadNote } from "../../files/useReadNote";
import { useWriteNote } from "../../files/useWriteNote";
import { positionName, type Position } from "./projectAuthority";

export type PositionNote = Position & { path?: string; etag?: string; noteWritable?: boolean; handle?: string; order?: number };
export type EditablePositionNote = PositionNote & { path: string; etag: string };
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// A position is a folder whose about.md is its note; a flat `<slug>.md` not yet moved still edits in place.
const positionPath = /^organization\/positions\/[a-z0-9-]+(?:\.md|\/about\.md)$/;

export function canEditPosition(position: PositionNote): position is EditablePositionNote {
  return (
    position.noteWritable === true &&
    typeof position.etag === "string" &&
    !!position.etag &&
    typeof position.path === "string" &&
    positionPath.test(position.path)
  );
}

class PositionFormatError extends Error {}

export function writePositionFields(text: string, fields: Record<string, string | null>) {
  const block = /^(\uFEFF?---\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(text);
  if (!block || block.index !== 0)
    throw new PositionFormatError("The position note has no readable frontmatter.");
  const opening = block[1];
  const newline = opening.endsWith("\r\n") ? "\r\n" : "\n";
  const lines: string[] = block[2].match(/[^\r\n]*\r?\n/g) ?? [];
  for (const [key, value] of Object.entries(fields)) {
    // Position fields are top-level scalar properties. Leave unrelated lines
    // and the note body byte-for-byte intact.
    const target = new RegExp(`^(?:${key}|"${key}"|'${key}')[ \\t]*:`);
    const indices = lines.flatMap((line, index) => (target.test(line) ? [index] : []));
    const replacement = value === null ? null : `${key}: ${JSON.stringify(value)}`;
    if (indices.length === 0) {
      if (replacement !== null) lines.push(replacement + newline);
      continue;
    }
    const [index] = indices;
    const entry = lines[index];
    const ending = entry.endsWith("\r\n") ? "\r\n" : "\n";
    const tail = entry.slice(entry.indexOf(":") + 1, -ending.length);
    const inline = /^(?:\s*"(?:[^"\\]|\\.)*"|\s*'(?:[^']|'')*'|.*?)(\s+#.*)?$/.exec(tail);
    if (
      indices.length > 1 ||
      /^\s*[|>]/.test(tail) ||
      (lines[index + 1] != null && /^[ \t]+[^# \t]/.test(lines[index + 1])) ||
      !inline
    ) {
      throw new PositionFormatError("Open the position note in Files to edit its frontmatter.");
    }
    const comment = inline[1] ?? "";
    if (replacement === null) lines.splice(index, 1, ...(comment ? [comment + ending] : []));
    else lines[index] = replacement + comment + ending;
  }
  return opening + lines.join("") + text.slice(opening.length + block[2].length);
}

export function PositionNoteForm({
  workspaceId,
  position,
  positions,
  onSave,
  onCancel,
  onReload,
}: {
  workspaceId: Id<"workspaces">;
  position: EditablePositionNote | null;
  positions: PositionNote[];
  onSave: (changed: boolean) => void;
  onCancel: () => void;
  onReload: () => void;
}) {
  const read = useReadNote({ peek: true });
  const write = useWriteNote();
  const [id, setId] = useState(position?.id ?? "");
  const [title, setTitle] = useState(position?.title ?? "");
  const [actor, setActor] = useState(position?.actor ?? "");
  const [kind, setKind] = useState(position?.kind === "bot" ? "bot" : "human");
  const [parent, setParent] = useState(position?.parent ?? "");
  const [choosingParent, setChoosingParent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const byId = new Map(positions.map((seat) => [seat.id, seat]));
  const manager = byId.get(parent);

  const parentOptions = positions.filter((seat) => {
    const seen = new Set([position?.id]);
    for (let candidate: PositionNote | undefined = seat; candidate;) {
      if (seen.has(candidate.id)) return false;
      seen.add(candidate.id);
      candidate = candidate.parent ? byId.get(candidate.parent) : undefined;
    }
    return true;
  });

  async function save() {
    if (pending.current) return;
    const nextId = id.trim();
    if (!position && !slugPattern.test(nextId)) {
      setError("Use lowercase letters, numbers and hyphens for the position ID.");
      return;
    }
    if (!position && byId.has(nextId)) {
      setError("This position ID already exists.");
      return;
    }
    if (parent && (parent === nextId || !parentOptions.some((seat) => seat.id === parent))) {
      setError("Choose a valid reporting parent.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const path = position?.path ?? `organization/positions/${nextId}/about.md`;
      const nextTitle = title.trim() || null;
      const nextActor = actor.trim() || null;
      const nextParent = parent || null;
      const fields = {
        ...(!position ? { id: nextId } : {}),
        ...(!position || nextTitle !== (position.title ?? null) ? { title: nextTitle } : {}),
        ...(!position || kind !== position.kind ? { kind } : {}),
        ...(!position || nextActor !== position.actor ? { actor: nextActor } : {}),
        ...(!position || nextParent !== (position.parent ?? null) ? { reports_to: nextParent } : {}),
      };
      let original = "---\n---\n";
      if (position) {
        const note = await read({ workspaceId, path });
        if (!mounted.current) return;
        if (note.encrypted || note.etag !== position.etag) {
          setStale(true);
          setError("The position note changed. Reload the chart before editing again.");
          return;
        }
        original = note.text;
      }
      const text = writePositionFields(original, fields);
      if (text !== original) {
        await write({ workspaceId, path, text, ...(position ? { expectedEtag: position.etag } : {}) });
      }
      if (mounted.current) onSave(text !== original);
    } catch (issue) {
      if (!mounted.current) return;
      const failure = toFileError(issue);
      if (position && failure.code === "CONFLICT") {
        setStale(true);
        setError("The position note changed. Reload the chart before editing again.");
      } else {
        setError(issue instanceof PositionFormatError ? issue.message : failure.message);
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <View style={{ gap: space.x3, width: "100%", maxWidth: 640 }}>
      <Text role="heading" aria-level={2} variant="paneTitle">
        {position ? "Edit position" : "Create position"}
      </Text>
      {position ? (
        <Text variant="rowSub">Position ID · {position.id}</Text>
      ) : (
        <TextField
          label="Position ID"
          value={id}
          onChangeText={setId}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
        />
      )}
      <TextField label="Title (optional)" value={title} onChangeText={setTitle} editable={!busy} />
      <ChoiceGroup
        label="Position type"
        options={[
          { value: "human", label: "Person" },
          { value: "bot", label: "Bot" },
        ]}
        value={kind}
        onChange={setKind}
        disabled={busy}
      />
      <TextField
        label={kind === "bot" ? "Bot ID (optional)" : "Person ID (optional)"}
        value={actor}
        onChangeText={setActor}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!busy}
      />
      <Text variant="rowSub">
        Reporting parent · {manager ? `${positionName(manager)} (${manager.id})` : "None"}
      </Text>
      <Button
        label={choosingParent ? "Close reporting parent picker" : "Choose reporting parent"}
        size="lg"
        disabled={busy}
        onPress={() => setChoosingParent(!choosingParent)}
      />
      {choosingParent && (
        <ChoiceGroup
          label="Reporting parent"
          options={[
            { value: "", label: "No reporting parent" },
            ...parentOptions.map((seat) => ({
              value: seat.id,
              label: positionName(seat),
              detail: `${seat.actor || "Vacant"} · ${seat.id}`,
            })),
          ]}
          value={parent}
          onChange={(value) => {
            setParent(value);
            setChoosingParent(false);
          }}
          disabled={busy}
        />
      )}
      {!!error && (
        <Text variant="rowSub" accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.x2 }}>
        <Button label="Cancel" size="lg" disabled={busy} onPress={onCancel} />
        {stale ? (
          <Button label="Reload chart" size="lg" onPress={onReload} />
        ) : (
          <Button
            label={busy ? "Saving…" : "Save position"}
            size="lg"
            kind="primary"
            disabled={busy}
            onPress={() => void save()}
          />
        )}
      </View>
    </View>
  );
}
