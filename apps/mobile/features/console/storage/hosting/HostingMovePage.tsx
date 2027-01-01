import { StyleSheet, View } from "react-native";
import { Loading } from "../../../design/components/Loading";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { radii } from "../../../design/tokens/radii";
import { FlowButton } from "../../../flow/Flow";
import { RowNote, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../../settings/rows/SettingsRow";
import type { HostingMove, HostingMovePlan, HostingMoveState } from "../hostingMove";
import { HostingFoot, WayOut } from "./HostingFoot";
import { changes, failedItems, moveLabel, movePercent, moveSteps, placeName, planSize, stoppedSteps, whatMoves } from "./hostingWords";

type Moving = Extract<HostingMoveState, { kind: "moving" }>;
type Failed = Extract<HostingMoveState, { kind: "failed" }>;

/** Whether a move has a page of its own to draw now: it takes the place of the hosting page until it is closed. */
export const moveHasPage = (state: HostingMoveState): boolean => state.kind !== "idle" && state.kind !== "done";

/**
 * A move between Context Cloud and a computer: what changes, how it is going, and what stopped it.
 *
 * It says only what `HostingMove` knows. Every page says where the notes are now, because that is the one thing
 * somebody whose notes are moving wants to be sure of.
 */
export function HostingMovePage({ handle, move, onKeepWriting }: {
  handle: string;
  move: HostingMove;
  /** Back to the notes with the move still going. */
  onKeepWriting?: () => void;
}) {
  const { state } = move;
  if (state.kind === "planning") return <SettingsPage title="Hosting"><Loading words="Counting what moves" /></SettingsPage>;
  if (state.kind === "review") return <Review handle={handle} plan={state.plan} move={move} />;
  if (state.kind === "moving") return <Progress handle={handle} state={state} move={move} onKeepWriting={onKeepWriting} />;
  if (state.kind === "failed") return <Stopped handle={handle} state={state} move={move} />;
  return null;
}

function Review({ handle, plan, move }: { handle: string; plan: HostingMovePlan; move: HostingMove }) {
  const blocked = plan.blocked !== undefined;
  return (
    <SettingsPage title={`Move ${handle} to ${placeName(plan.to, move.on)}?`} back={{ to: "Hosting", onPress: move.close }}>
      <SettingsGroup title="What moves" testID="hosting-review">
        <SettingsRow icon="note" title={plan.notes + plan.files === 0 ? "Nothing in it yet" : whatMoves(plan)} value={planSize(plan)} wrap />
        {blocked ? <RowProblem testID="hosting-blocked">{plan.blocked}</RowProblem> : null}
      </SettingsGroup>
      <SettingsGroup title="What changes">
        {changes(plan, move.on).map((row) => <SettingsRow key={row.title} {...row} wrap />)}
      </SettingsGroup>
      <HostingFoot>
        {blocked ? null : <FlowButton kind="primary" label={moveLabel(plan, move.on)} onPress={move.start} testID="hosting-move-start" />}
        <WayOut label={blocked ? "Back" : "Not now"} onPress={move.close} />
      </HostingFoot>
    </SettingsPage>
  );
}

function Progress({ handle, state, move, onKeepWriting }: { handle: string; state: Moving; move: HostingMove; onKeepWriting?: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const percent = movePercent(state);
  const switching = state.step === "switching";
  return (
    <SettingsPage title={`Moving to ${placeName(state.to, move.on)}`}>
      <View role="progressbar" aria-label={`Moving ${handle}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} style={styles.track} testID="hosting-progress">
        <View style={[styles.fill, { width: `${percent}%` }]} />
      </View>
      <SettingsGroup title="Progress">
        {moveSteps(state, move.on).map(({ key, ...step }) => <SettingsRow key={key} {...step} testID={`hosting-step-${key}`} />)}
      </SettingsGroup>
      <RowNote>{`${handle} stays ${state.to === "mac" ? "in the cloud" : `on ${placeName("mac", move.on)}`} until every note is checked.`}</RowNote>
      <HostingFoot>
        {onKeepWriting === undefined ? null : <FlowButton kind="primary" label="Keep writing" onPress={onKeepWriting} testID="hosting-keep-writing" />}
        {switching ? null : <WayOut label={state.stopping ? "Stopping…" : "Cancel move"} disabled={state.stopping === true} onPress={move.cancel} testID="hosting-move-cancel" />}
      </HostingFoot>
    </SettingsPage>
  );
}

function Stopped({ handle, state, move }: { handle: string; state: Failed; move: HostingMove }) {
  const { shown, more } = failedItems(state.items);
  const stays = state.to === "mac" ? "in the cloud" : `on ${placeName("mac", move.on)}`;
  return (
    <SettingsPage title={state.unsure ? "The switch isn’t confirmed" : "The move stopped"} back={{ to: "Hosting", onPress: move.close }}>
      <SettingsGroup title="What happened" testID="hosting-stopped">
        {state.at === undefined ? (
          <SettingsRow title={`Move to ${placeName(state.to, move.on)}`} tone="blocked" value={state.message} wrap />
        ) : (
          // Things that didn’t copy are the copy’s, whichever step found them.
          stoppedSteps(state.to, shown.length === 0 ? state.at : { ...state.at, step: "copying" }, state.message, move.on).map(({ key, ...step }) => <SettingsRow key={key} {...step} wrap testID={`hosting-stopped-${key}`} />)
        )}
      </SettingsGroup>
      {shown.length === 0 ? null : (
        <SettingsGroup title="Didn’t copy" aside={more === 0 ? undefined : `and ${more} more`} testID="hosting-stopped-items">
          {shown.map((item) => <SettingsRow key={item} icon="note" title={item} />)}
        </SettingsGroup>
      )}
      {state.unsure ? null : <RowNote>{`${handle} is still ${stays} and works as before.`}</RowNote>}
      <HostingFoot>
        <FlowButton kind="primary" label="Try again" onPress={move.retry} testID="hosting-move-retry" />
        <WayOut label={state.unsure ? "Later" : `Keep it ${stays}`} onPress={move.close} />
      </HostingFoot>
    </SettingsPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    track: { height: 6, borderRadius: radii.pill, backgroundColor: colors.line, overflow: "hidden" },
    fill: { height: "100%", borderRadius: radii.pill, backgroundColor: colors.switchOn },
  });
