/**
 * An area's routines in its side panel: each one's schedule and last run, sent at once with Run now (Dev, 2026-11-27),
 * and changed where it stands. The job itself is the note's text, so "Open the job" opens it.
 */
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Busy, Button, Icon, ListGroup, ListRow, Loading, RowFact, StatusWords, Text } from "@context/sdk/screens";
import type { AreaRoutinesProps, RoutineLine } from "./contract";
import { blankDraft, type Draft } from "./routineDraft";
import { RoutineEditor } from "./RoutineEditor";

/** One sitting with a routine's editor. */
interface Editing {
  readonly key: string;
  readonly path: string;
  /** Its draft as opened, or as a move wrote it, for when the notes and the answer to a move don't yet agree where it is. */
  readonly draft: Draft | null;
  /** Where the routine is now, set the moment a move lands and before the next render: a change waiting its turn writes there. */
  readonly now: { path: string };
}

export function AreaRoutines(props: AreaRoutinesProps) {
  const { routines, compact, create, change, pulse, week } = props;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [adding, setAdding] = useState(false);
  const sittings = useRef(0);
  const { busy, problem, once } = useOnce(props.errorWords);
  const edit = (path: string) => setEditing({ key: `edit:${(sittings.current += 1)}`, path, draft: props.draftOf(path), now: { path } });
  const draft = editing === null ? null : (props.draftOf(editing.path) ?? editing.draft);
  // Keyed by its sitting, in the same list as the rows: a move changes the path and the place, and the editor stays.
  const editor = editing === null || draft === null || change === null ? null : (
    <RoutineEditor
      key={editing.key}
      draft={draft}
      path={editing.path}
      compact={compact}
      words={props.words}
      errorWords={props.errorWords}
      onChange={async (before, after) => {
        const from = editing.now.path;
        const done = await change(from, before, after);
        if ("problem" in done) return done.problem;
        if (done.path !== from) {
          editing.now.path = done.path;
          setEditing((open) => (open?.key === editing.key ? { ...open, path: done.path, draft: after } : open));
        }
        return null;
      }}
      onOpen={() => props.open(editing.now.path)}
      onDone={() => setEditing(null)}
    />
  );
  const rows = routines.map((routine) =>
    editor !== null && routine.path === editing?.path ? editor : (
      <Row key={routine.path} routine={routine} compact={compact} errorWords={props.errorWords} onEdit={change === null ? null : () => edit(routine.path)} />
    ),
  );
  // Just moved to another folder, before the notes say where it went.
  if (editor !== null && !rows.includes(editor)) rows.push(editor);
  const none = rows.length === 0 && !adding;
  return (
    <View style={styles.all} testID="area-panel-routines">
      {none ? <RowFact wrap>{props.none}</RowFact> : null}
      {routines.length === 0 || week === null ? null : week === "asking" ? <Loading words="Reading this week" place="line" testID="area-panel-routines-budget-loading" /> : week.warn ? (
        <StatusWords tone="waiting" variant="meta" testID="area-panel-routines-budget">{week.words}</StatusWords>
      ) : (
        <RowFact wrap testID="area-panel-routines-budget">{week.words}</RowFact>
      )}
      {rows.length === 0 ? null : <ListGroup>{rows}</ListGroup>}
      {adding && create !== null ? (
        <RoutineEditor draft={blankDraft()} compact={compact} words={props.words} errorWords={props.errorWords} onCreate={create} onDone={() => setAdding(false)} />
      ) : create === null ? null : (
        <View style={styles.acts}>
          {pulse === null ? null : (
            <View style={styles.act}>
              <Button label="Turn on pulse checks" kind={none ? "primary" : "quiet"} size={compact ? "lg" : "sm"} disabled={busy} onPress={() => void once(pulse.turnOn)} testID="area-panel-pulse" />
              <RowFact wrap>{pulse.adds}</RowFact>
            </View>
          )}
          <Button label="Add a routine" kind="quiet" size={compact ? "lg" : "sm"} icon={({ size, color }) => <Icon name="plus" size={size} color={color} />} onPress={() => setAdding(true)} testID="area-panel-routine-add" />
        </View>
      )}
      {problem === null ? null : <Text variant="error" role="alert">{problem}</Text>}
    </View>
  );
}

function Row({ routine, compact, errorWords, onEdit }: Pick<AreaRoutinesProps, "compact" | "errorWords"> & { routine: RoutineLine; onEdit: (() => void) | null }) {
  const { busy, problem, once } = useOnce(errorWords);
  const { path, title, last, run } = routine;
  return (
    <ListRow
      title={title}
      label={routine.label}
      {...(onEdit === null ? {} : { onPress: onEdit })}
      {...(run === null ? {} : {
        button: <Button label="Run now" {...(busy ? { leading: <Busy /> } : {})} kind="quiet" size={compact ? "lg" : "sm"} disabled={busy} onPress={() => void once(run)} accessibilityLabel={`Run ${title} now`} testID={`area-panel-routine-run-${path}`} />,
      })}
      sub={
        <View style={styles.said}>
          {routine.problem === null ? <RowFact wrap>{routine.when}</RowFact> : <StatusWords tone="blocked" variant="rowSub">{`Won't run: ${routine.problem}`}</StatusWords>}
          {/* A line's room is kept while it is asked; the week above says that it is. */}
          {routine.problem !== null || last === null ? null : last === "asking" ? <RowFact>{"\u00a0"}</RowFact> : (
            <StatusWords tone={last.tone} variant="rowSub">{last.detail === "" ? last.words : `${last.words} · ${last.detail}`}</StatusWords>
          )}
          {problem === null ? null : <Text variant="error" role="alert">{problem}</Text>}
        </View>
      }
      testID={`area-panel-routine-${path}`}
    />
  );
}

/** One press, one send: a second before the first answers does nothing. What went wrong is kept until the next. */
function useOnce(errorWords: AreaRoutinesProps["errorWords"]) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const once = async (act: () => Promise<string | null>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      setProblem(await act());
    } catch (error) {
      setProblem(errorWords(error, "That didn't go through. Try again."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, problem, once };
}

const styles = StyleSheet.create({
  all: { gap: 4 },
  acts: { alignItems: "flex-start", gap: 12, paddingTop: 4 },
  act: { alignItems: "flex-start", gap: 4 },
  said: { gap: 4 },
});
