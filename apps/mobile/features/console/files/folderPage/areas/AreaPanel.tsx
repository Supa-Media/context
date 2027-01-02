/**
 * An area's details beside the Areas list: one click on an area opens it here, a double click opens the area's own page
 * (the owner, 2026-11-24). `packages/areas/screens/AreaPanel.tsx` draws it, handed what this page knows and the parts
 * Areas doesn't own.
 *
 * Everything is edited in place, with no pop-up (the owner, 2026-11-24: "why cant I make changes inline?"). Each change
 * is the seat's own lines in its `about.md`, or a holder's card, written through the same save the seat pop-up uses, so
 * it is drawn at once and taken back if refused.
 */
import { useEffect, useState } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { AreaPanel as Drawn, type AreaGoal, type PanelMetric, type PanelProject } from "@context/areas/screens";
import { densityFor } from "../../../../app/density";
import { useColors } from "../../../../design/theme";
import { leadingNumber } from "../../data/targets";
import { rowDateWords } from "../../data/trendPoints";
import { groupLabel } from "../../listBlock/words";
import { displayName, folderLabel } from "../../paths";
import { CONTRIBUTIONS, type AreaNode, type Contribution, type Seat, type SeatEdit } from "../areaSeat";
import type { Card } from "../cards";
import type { Face } from "../Glyphs";
import type { PanelSeatTools } from "../holderTools";
import { areaTitle } from "../noteLines";
import { PanelHead } from "../panel/PanelHead";
import { editOf, periodWords, sourceSentence } from "./panelWords";
import { readingSource, type AreaReading } from "./areaMetric";
import { restLine, servesWhere, type AreaProject, type PanelProjectsTools } from "./areaProjects";
import type { AreaParts, SeatWrite } from "./areaParts";
import { GOAL_SHAPES, goalParts, goalTarget, type GoalWord } from "./goalDirection";
import { headlineOf } from "./headline";
import { PanelMail, type PanelMailTools } from "./PanelMail";
import { PanelRoutines, type PanelRoutinesTools } from "./PanelRoutines";
import { PanelTrend } from "./PanelTrend";
import { metricFor } from "./AreasDrawn";
import type { Reading } from "./readings";
import { fileKind } from "./seat";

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

const contributionLabel = (word: Contribution): string => word.charAt(0).toUpperCase() + word.slice(1);

export function AreaPanel({ node, top, width, canEdit, faceOf, readingOf, onPick, onSave, tools, parts, mail, projects, routines, onPeek, onOpen, onClose }: AreaPanelProps) {
  const { seat } = node;
  const [problem, setProblem] = useState<string | null>(null);
  // What went wrong with one area says nothing of the next.
  useEffect(() => setProblem(null), [seat.folder]);
  const write: SeatWrite = (patch, cards: readonly Card[] = []) => void onSave(seat, editOf(seat, patch), cards).then(setProblem);
  useEscape(onClose);
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const title = top ?? areaTitle(seat.name);
  const trail = seat.folder.split("/").slice(0, -1).map(folderLabel).join(" / ");
  const helps = top !== undefined || (!canEdit && (seat.contributes ?? null) === null) ? null : {
    said: seat.contributes == null ? null : contributionLabel(seat.contributes),
    detail: CONTRIBUTIONS.find(({ word }) => word === seat.contributes)?.detail ?? "",
    words: CONTRIBUTIONS.map(({ word, detail }) => ({ id: contributionLabel(word), label: contributionLabel(word), detail })),
    save: canEdit ? (said: string | null) => {
      const word = CONTRIBUTIONS.find((each) => contributionLabel(each.word) === said)?.word ?? null;
      if (word !== (seat.contributes ?? null)) write({ contributes: word });
    } : null,
  };
  return (
    <Drawn
      node={node}
      title={title}
      top={top !== undefined}
      compact={compact}
      problem={problem}
      head={<PanelHead where={top ?? (trail === "" ? title : `${trail} / ${title}`)} parent={null} onShow={() => {}} onExpand={top === undefined ? () => onOpen(seat.folder) : null} onNewTab={null} onClose={onClose} />}
      metric={usePanelMetric({ seat, readingOf, canEdit, width }, write)}
      onPick={onPick === undefined ? null : () => onPick(seat)}
      helps={helps}
      projects={projects === undefined || top !== undefined ? null : drawnProjects(seat.folder, projects, setProblem)}
      notes={node.files.map((entry) => ({ path: entry.path, name: displayName(entry.name).replace(/\.page$/, ""), kind: fileKind(entry) }))}
      faceOf={faceOf}
      label={tools.label}
      nameOf={(sub) => areaTitle(sub.name)}
      metricOf={(sub) => metricFor(sub, readingOf(sub))}
      owner={<parts.Owner seat={seat} tools={tools} canEdit={canEdit} faceOf={faceOf} inherited={seat.ownerFrom === null ? null : `Held through ${folderLabel(seat.ownerFrom)}`} write={write} />}
      // Sent to the area's bot, so an area only a person holds shows them only when it has some, which say they can't be sent.
      routines={routines === undefined || top !== undefined || (!routines.hasBot && routines.routines.length === 0) ? null : <PanelRoutines key={seat.folder} tools={routines} compact={compact} />}
      mail={mail === undefined || top !== undefined ? null : <PanelMail area={seat.folder} holder={seat.owner} label={tools.label} tools={mail} />}
      rules={seat.approvals.length === 0 && !canEdit ? null : <parts.Rules seat={seat} canEdit={canEdit} write={write} />}
      onPeek={onPeek}
      onOpen={onOpen}
    />
  );
}

function usePanelMetric({ seat, readingOf, canEdit, width }: Pick<AreaPanelProps, "readingOf" | "canEdit" | "width"> & { seat: AreaPanelProps["node"]["seat"] }, write: SeatWrite): PanelMetric | null {
  const colors = useColors();
  const reading = readingOf(seat);
  const headline = headlineOf(seat, reading);
  const drawn = metricFor(seat, reading);
  const metric = seat.metrics[0];
  if (headline === null || drawn === null || metric === undefined) return null;
  const others = seat.metrics.slice(1);
  const from = reading !== undefined && "from" in reading ? (reading as AreaReading) : undefined;
  return {
    ...drawn,
    goalLine: goalLineOf(metric.target, canEdit ? (target) => target !== metric.target && write({ metrics: [{ ...metric, target }, ...others] }) : null),
    trend: headline.trend === null ? null : (
      <PanelTrend geometry={headline.trend} points={headline.points} ink={headline.state === "met" ? colors.ok : headline.state === "missed" ? colors.warn : colors.muted} width={Math.max(160, width)} height={64} />
    ),
    pace: headline.verdict?.pace ?? "",
    about: [
      headline.period ? `Covers ${periodWords(headline.period)}.` : "",
      headline.date ? `Latest ${rowDateWords(headline.date)}.` : "",
      `${readingSource(metric, from)}${headline.source ? sourceSentence(headline.source) : ""}`,
    ].filter((each) => each !== "").join(" "),
    proposed: headline.proposed ? { agree: canEdit ? () => write({ metrics: [{ name: metric.name, target: metric.target }, ...others] }) : null } : null,
  };
}

function goalLineOf(target: string | null, save: ((target: string | null) => void) | null): AreaGoal {
  const { word, bar } = goalParts(target);
  const shaped = bar === "" || leadingNumber(bar) !== null;
  return {
    shape: shaped ? word : null,
    shapes: GOAL_SHAPES.map(({ word: id, detail }) => ({ id, label: id, detail })),
    bar: shaped ? bar : (target ?? ""),
    save: save === null ? null : (shape, said) => save(shape === null ? said || null : goalTarget(shape as GoalWord, said)),
  };
}

const TONE = { "not-started": "quiet", "in-progress": "track", done: "done" } as const;

function drawnProjects(area: string, { projects, choices, open, attach }: PanelProjectsTools, onProblem: (problem: string | null) => void) {
  const drawn = (where: (project: AreaProject) => string) => (project: AreaProject): PanelProject => ({
    folder: project.folder,
    name: project.name,
    status: { tone: project.group === null ? "quiet" : TONE[project.group], words: groupLabel("status", project.status) },
    where: where(project),
    owner: project.owner,
  });
  const here = drawn((project) => servesWhere(area, project));
  const rest = [...projects.notStarted, ...projects.other, ...projects.done];
  const all = [...projects.inProgress, ...rest, ...choices];
  return {
    now: projects.inProgress.map(here),
    rest: rest.map(here),
    restWords: restLine(projects),
    choices: choices.map(drawn((project) => (project.area === null ? "" : areaTitle(project.area.slice(project.area.lastIndexOf("/") + 1))))),
    open,
    attach: attach === undefined ? null : (folder: string, on: boolean) => {
      const project = all.find((each) => each.folder === folder);
      if (project !== undefined) void attach(project, on ? area : null).then(onProblem);
    },
  };
}

/** Escape closes the panel, unless something open over it took the key. */
function useEscape(onClose: () => void) {
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && document.querySelector('[role="dialog"][aria-modal="true"]') === null) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
}
