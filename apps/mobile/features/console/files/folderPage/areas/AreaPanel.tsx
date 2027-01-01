/**
 * An area's details beside the Areas list: one click on an area opens it here,
 * a double click opens the area's own page (the owner, 2026-11-24: "one click
 * open up the right panel, double click to get into more details"). It is the
 * side-panel prototype the owner tried, built: the name and its owner, the one
 * headline metric with its latest reading, trend and goal, the owner and their
 * agent with how to reach them, the modes, the routines the area's bot is sent
 * on a schedule (`PanelRoutines.tsx`), its mail, and the sub-areas.
 *
 * Everything is edited in place, with no pop-up (the owner, 2026-11-24: "why
 * cant I make changes inline?"): the metric's name and goal, then Owner and
 * Delegate (the one bot that acts for a person owner in this area) as
 * dropdowns, the modes, and the holder's phone and email, the approval rules (both handed in, `areaParts.ts`), the
 * sub-areas and the area's notes. Each change is the seat's own lines in its
 * `about.md`, or a holder's card, written through the same save the seat
 * pop-up uses, so it is drawn at once and taken back if refused.
 */

import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { PanelHead } from "../panel/PanelHead";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { folderLabel } from "../../paths";
import { OwnerFace, type Face } from "../Glyphs";
import { headlineOf } from "./headline";
import { PanelMail, type PanelMailTools } from "./PanelMail";
import { PanelProjects, type PanelProjectsTools } from "./PanelProjects";
import { PanelRoutines, type PanelRoutinesTools } from "./PanelRoutines";
import { PanelNotes } from "./PanelNotes";
import type { AreaParts } from "./areaParts";
import { PanelContribution } from "./PanelContribution";
import { PanelGoal } from "./PanelGoal";
import { areaStatus } from "./areaStatus";
import { StatusWords } from "../../../../design/components/StatusWords";
import { PanelTrend } from "./PanelTrend";
import type { Reading } from "./readings";
import { readingSource, type AreaReading } from "./areaMetric";
import type { Card } from "../cards";
import type { PanelSeatTools } from "../holderTools";
import { areaTitle } from "../noteLines";
import type { AreaNode, Seat, SeatEdit } from "../areaSeat";

export interface AreaPanelProps {
  node: AreaNode;
  /** The top of the page, named as its row is (the workspace's name); open already, so no Open area. */
  top?: string;
  /** The panel's inner width, from `PanelBeside`. */
  width: number;
  canEdit: boolean;
  faceOf: (owner: string | null) => Face;
  readingOf: (seat: Seat) => Reading | AreaReading | undefined;
  /** Opens the metric picker for this area; absent for a reader. */
  onPick?: (seat: Seat) => void;
  /** Writes the seat's lines and any changed cards; resolves a problem sentence, or null when saved. */
  onSave: (seat: Seat, edit: SeatEdit, cards: readonly Card[]) => Promise<string | null>;
  /** The owner pickers' people, agents and cards. */
  tools: PanelSeatTools;
  /** Who holds the area and what they may decide (`areaParts.ts`). */
  parts: Pick<AreaParts, "Owner" | "Rules">;
  /** The area's mail, one note per sender; absent where there is none to show. */
  mail?: PanelMailTools;
  /** The projects serving this area, from the Projects folder; absent where that folder is not read. */
  projects?: PanelProjectsTools;
  /** The area's routines, its `routines/` notes and how they ran; absent where there is none to show. */
  routines?: PanelRoutinesTools;
  /** Shows another area here. */
  onPeek: (folder: string) => void;
  /** Opens an area's own page. */
  onOpen: (folder: string) => void;
  onClose: () => void;
}

/** The seat as an edit, with one change laid over it. */
export function editOf(seat: Seat, patch: Partial<SeatEdit>): SeatEdit {
  return { owner: seat.ownOwner, delegate: seat.delegate, modes: seat.modes, metrics: seat.metrics, approvals: seat.approvals, ...patch };
}

export function AreaPanel({ node, top, width, canEdit, faceOf, readingOf, onPick, onSave, tools, parts, mail, projects, routines, onPeek, onOpen, onClose }: AreaPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { seat } = node;
  const reading = readingOf(seat);
  const headline = headlineOf(seat, reading);
  const metric = seat.metrics[0];
  const [problem, setProblem] = useState<string | null>(null);
  const write = async (patch: Partial<SeatEdit>, cards: readonly Card[] = []) => setProblem(await onSave(seat, editOf(seat, patch), cards));
  const setGoal = (target: string | null) => {
    if (metric === undefined || target === metric.target) return;
    void write({ metrics: [{ ...metric, target }, ...seat.metrics.slice(1)] });
  };
  const agree = () => {
    if (metric === undefined) return;
    void write({ metrics: [{ name: metric.name, target: metric.target }, ...seat.metrics.slice(1)] });
  };

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const doc = (globalThis as unknown as { document?: Document }).document;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    doc?.addEventListener("keydown", onKey);
    return () => doc?.removeEventListener("keydown", onKey);
  }, [onClose]);

  const quiet = headline?.status === "hidden" || headline?.status === "loading" || headline?.proposed === true;
  // Numbers stay plain ink (the approved mock): colour belongs to the status words beside the value only.
  const ink = quiet ? colors.muted : colors.text;
  const status = quiet ? null : areaStatus(headline?.verdict ?? null, null);
  const owner = seat.owner;
  const trail = seat.folder.split("/").slice(0, -1).map(folderLabel).join(" / ");
  return (
    <View style={styles.panel} testID="area-panel">
      <View style={styles.headBlock}>
        {/* The shared panel head: where the area is, then Expand (its own page) and Close. The workspace row has nothing to expand. */}
        <PanelHead
          where={top ?? (trail === "" ? areaTitle(seat.name) : `${trail} / ${areaTitle(seat.name)}`)}
          parent={null}
          onShow={() => {}}
          onExpand={top === undefined ? () => onOpen(seat.folder) : null}
          onNewTab={null}
          onClose={onClose}
        />
        <View style={styles.head}>
          <Text variant="paneTitle" style={styles.title} numberOfLines={1} role="heading" aria-level={2}>
            {top ?? areaTitle(seat.name)}
          </Text>
        </View>
        {top !== undefined ? null : (
          <Button label="Open area" kind="primary" size="sm" onPress={() => onOpen(seat.folder)} accessibilityLabel={`Open ${areaTitle(seat.name)}`} style={{ marginLeft: 30, alignSelf: "center" }} testID="area-panel-open" />
        )}
      </View>
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}

      <Section title="Metric">
        {/* Label and value rows, as the approved mock draws the panel: Metric, Now (the number in plain ink, its status words), Goal. */}
        <View style={styles.kv}>
          <Text variant="meta" style={styles.kvLabel}>Metric</Text>
          <View style={styles.kvValue}>
            <Text variant="tree" style={[styles.metricName, metric === undefined && styles.muted]} numberOfLines={2} testID="area-panel-metric">
              {metric?.name ?? (onPick === undefined ? "No metric yet" : "No metric")}
            </Text>
            {onPick === undefined ? null : (
              <Button label={metric === undefined ? "Pick a metric" : "Change"} kind="quiet" size="sm" style={{ alignSelf: "center" }} onPress={() => onPick(seat)} accessibilityLabel={metric === undefined ? "Pick a metric" : "Change metric"} testID="area-panel-pick" />
            )}
          </View>
        </View>
        {metric === undefined ? null : (
          <View style={styles.kv}>
            <Text variant="meta" style={styles.kvLabel}>Now</Text>
            <View style={styles.kvValue}>
              {headline?.value != null ? (
                <>
                  <Text variant="tree" style={[styles.value, { color: ink }]} testID="area-panel-value">
                    {headline.value}
                  </Text>
                  {status === null ? null : (
                    <StatusWords tone={status.tone} variant="meta" testID="area-panel-status">
                      {status.words}
                    </StatusWords>
                  )}
                </>
              ) : (
                <Text variant="tree" style={styles.noData}>No data yet</Text>
              )}
            </View>
          </View>
        )}
        {metric === undefined ? null : (
          <View style={styles.kv}>
            <Text variant="meta" style={styles.kvLabel}>Goal</Text>
            <View style={styles.kvValue}>
              <PanelGoal target={metric.target} canEdit={canEdit} onSave={setGoal} inRow />
            </View>
          </View>
        )}
        {headline?.trend == null ? null : (
          <PanelTrend geometry={headline.trend} points={headline.points} ink={headline.state === "met" ? colors.ok : headline.state === "missed" ? colors.warn : colors.muted} width={Math.max(160, width)} height={64} />
        )}
        {headline?.verdict?.pace ? (
          <Text variant="treeMeta" style={styles.muted} testID="area-panel-pace">
            {headline.verdict.pace}
          </Text>
        ) : null}
        {metric === undefined ? null : (
          <Text variant="treeMeta" style={styles.muted}>
            {headline?.period ? `Covers ${periodWords(headline.period)}. ` : ""}
            {headline?.date ? `Latest ${headline.date}. ` : ""}
            {readingSource(metric, fromWorkspace(reading))}
            {headline?.source ? sourceSentence(headline.source) : ""}
          </Text>
        )}
        {headline?.proposed !== true ? null : (
          <View style={styles.proposed} testID="area-panel-proposed">
            <Text variant="treeMeta" style={styles.muted}>Proposed target, not agreed yet.</Text>
            {!canEdit ? null : (
              <Button label="Mark agreed" kind="quiet" size="sm" style={{ alignSelf: "center" }} onPress={agree} accessibilityLabel="Mark the target agreed" testID="area-panel-agree" />
            )}
          </View>
        )}
      </Section>


      <Section title="Owner">
        <parts.Owner
          seat={seat}
          tools={tools}
          canEdit={canEdit}
          faceOf={faceOf}
          inherited={seat.ownerFrom === null ? null : `Held through ${folderLabel(seat.ownerFrom)}`}
          write={(patch, cards) => void write(patch, cards)}
        />
      </Section>

      {projects === undefined || top !== undefined ? null : (
        <Section title="Projects">
          <PanelProjects area={seat.folder} tools={projects} onProblem={setProblem} />
        </Section>
      )}


      {/* Who holds the area, what they're sent on a schedule, then where they answer. */}
      {/* Routines go to the area's bot, so an area only a person holds has none to show (Dev, 2026-11-27), unless some
          are already there: they say they can't be sent. */}
      {routines === undefined || top !== undefined || (!routines.hasBot && routines.routines.length === 0) ? null : (
        <Section title="Routines">
          <PanelRoutines key={seat.folder} tools={routines} />
        </Section>
      )}

      {top !== undefined || (!canEdit && (seat.contributes ?? null) === null) ? null : (
        <Section title="Helps the objective">
          <PanelContribution value={seat.contributes ?? null} canEdit={canEdit} onSave={(next) => void write({ contributes: next })} />
        </Section>
      )}

      {mail === undefined || top !== undefined ? null : (
        <Section title="Mail">
          <PanelMail area={seat.folder} holder={owner} label={tools.label} tools={mail} />
        </Section>
      )}

      {seat.approvals.length === 0 && !canEdit ? null : (
        <Section title="Needs approval">
          <parts.Rules seat={seat} canEdit={canEdit} write={(patch) => void write(patch)} />
        </Section>
      )}

      {node.areas.length === 0 ? null : (
        <Section title="Sub-areas">
          {node.areas.map((sub) => {
            const subLine = headlineOf(sub.seat, readingOf(sub.seat));
            return (
              <Pressable key={sub.seat.folder} onPress={() => onPeek(sub.seat.folder)} role="button" accessibilityLabel={`Show ${areaTitle(sub.seat.name)}`} style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.sub, hovered && styles.subHover]} testID={`area-panel-sub-${sub.seat.folder}`}>
                <OwnerFace face={faceOf(sub.seat.owner)} size={16} />
                <Text variant="tree" style={styles.subName} numberOfLines={1}>{areaTitle(sub.seat.name)}</Text>
                <Text variant="treeMeta" style={subLine?.state === "met" ? styles.subMet : subLine?.state === "missed" ? styles.subMissed : styles.muted} numberOfLines={1}>{subLine === null ? "" : (subLine.value ?? "")}</Text>
              </Pressable>
            );
          })}
        </Section>
      )}

      {node.files.length === 0 ? null : (
        <Section title="Notes">
          <PanelNotes files={node.files} onOpen={onOpen} />
        </Section>
      )}
    </View>
  );
}

function fromWorkspace(reading: Reading | AreaReading | undefined): AreaReading | undefined {
  return reading !== undefined && "from" in reading ? reading : undefined;
}

/** The when of "Stripe + Cloudflare · last row 1h ago", as a sentence after the panel's: its sources are said before it. */
export function sourceSentence(source: string): string {
  const when = source.split(" · ").find((part) => part.startsWith("last row "));
  return when === undefined ? "" : ` ${when.charAt(0).toUpperCase()}${when.slice(1)}.`;
}

/** A metric's time range in words, for the panel: "7d" → "the last 7 days", "MTD" → "this month so far". */
export function periodWords(period: string): string {
  const days = /^(\d+)d$/i.exec(period);
  if (days !== null) return days[1] === "1" ? "the last day" : `the last ${days[1]} days`;
  const hours = /^(\d+)h$/i.exec(period);
  if (hours !== null) return `the last ${hours[1]} hours`;
  const known: Record<string, string> = { mtd: "this month so far", now: "right now", today: "today" };
  return known[period.toLowerCase()] ?? period;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.section}>
      <Text variant="meta" style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { gap: 18 },
    proposed: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
    headBlock: { gap: space.x3, paddingBottom: 18, borderBottomWidth: 1, borderBottomColor: colors.line },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    title: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: pointerType.lede, lineHeight: 20, fontWeight: "600" },
    problem: { color: colors.critText },
    // A hairline between sections, as the prototype draws them.
    section: { gap: space.x2, paddingBottom: 18, borderBottomWidth: 1, borderBottomColor: colors.line },
    sectionTitle: { color: colors.muted, fontWeight: "600" },
    muted: { color: colors.muted },
    metricName: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: pointerType.ui, fontWeight: "600", color: colors.text },
    noData: { color: colors.muted },
    value: { flexShrink: 0, fontWeight: "600" },
    kv: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 32, paddingVertical: space.x1, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    kvLabel: { width: 72, flexShrink: 0, color: colors.muted },
    kvValue: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
    subMet: { color: colors.okText },
    subMissed: { color: colors.warnText },
    sub: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 30, paddingHorizontal: space.x1, marginHorizontal: -space.x1, borderRadius: radii.sm },
    subHover: { backgroundColor: colors.chipFill },
    subName: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  });
