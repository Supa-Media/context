/** One folder per mount. The address chooses the area. Only the short trips away from it live in this page. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { whenChanges, whenWords, type CheckIn } from "@context/areas/rules/checkIns.js";
import {
  AreaPage, AreasHome, AreasSide, CheckInFlow, CheckInNote, NewArea,
  type AppArea, type AreaNumber, type Shared,
} from "@context/areas/screens/app";
import { useOptionalConsoleData } from "../../../../ConsoleDataContext";
import { projectAppId } from "../../../../plugins/appViews";
import { appInstalled } from "../../../../plugins/contextPlugins";
import { errorWords } from "../../../browser/errorWords";
import { useDataMaking } from "../../../data/useDataMaking";
import type { Listings } from "../../../data/useDataWorkspace";
import type { FormOutcome, FormSubmission } from "../../../formBlock";
import { dataFolderNow, projectsFolderNow } from "../../../jobIcons/jobFoldersNow";
import type { ListNote } from "../../../listBlock/model";
import { parentPath } from "../../../paths";
import type { AreaNode, Seat } from "../../areaSeat";
import type { Face } from "../../Glyphs";
import { useOwnerLabels } from "../../useOwnerLabels";
import type { FolderNotes, FolderPageHost } from "../../useFolderPage";
import { areaReading, metricOptions } from "../areaMetric";
import { headlineOf } from "../headline";
import { RebuiltPicker } from "../rebuiltPicker";
import { seatChanges } from "../seat";
import { useAreaProjects } from "../useAreaProjects";
import { useReadings } from "../useReadings";
import { trackedMetrics, useWorkspaceMetrics } from "../useWorkspaceMetrics";
import {
  addedEdit, appAreas, dayWords, flowItems, introOf, isAskedAnything, newArea, newCheckIn, nextWords,
  quickCheckIn, quickValues, saidAbout, valuesOf, withQuestion, type FlowItem, type ReadCheckIn,
} from "./areasModel";
import { makeDrawings } from "./drawings";
import { useCheckIns } from "./useCheckIns";

interface Props extends Pick<FolderNotes, "chooseMany" | "canEdit"> {
  compact: boolean;
  host: FolderPageHost;
  listings: Listings;
  tree: AreaNode;
  seats: readonly Seat[];
  notes: readonly ListNote[];
  selected: string;
  onSelect: (path: string) => void;
  submit: (submission: FormSubmission, at?: string) => Promise<FormOutcome>;
}

type Open =
  | { kind: "add"; first: boolean }
  | { kind: "answer"; items: readonly FlowItem[] }
  | { kind: "note"; folder: string }
  | null;

const join = (names: string[]) => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1);

export function AreasAppPage({ compact, host, listings, tree, seats, notes, selected, canEdit, chooseMany, onSelect, submit }: Props) {
  const root = tree.seat.folder;
  const me = host.botOwnerHandle?.trim() ?? "";
  const { source, tasks } = host;
  const [open, setOpen] = useState<Open>(() => !seats.length && canEdit ? { kind: "add", first: true } : null);
  const [picking, setPicking] = useState(false);
  const [everyMetric, setEveryMetric] = useState(false);
  const readings = useReadings(tree, notes, source.readBody);
  const tracked = useMemo(() => everyMetric ? null : trackedMetrics(tree), [everyMetric, tree]);
  const { metrics, ws } = useWorkspaceMetrics(source, listings, tracked, host.workspaceId);
  const making = useDataMaking({ host: canEdit ? host : undefined, listings, ws, compact, open: onSelect, stay: true });
  const plugins = useOptionalConsoleData()?.contextPlugins;
  const projectsOn = !!projectAppId && appInstalled(plugins, projectAppId);
  const projects = useAreaProjects(projectsOn && selected !== root ? host : undefined, projectsFolderNow());
  const { checkIns, refresh } = useCheckIns(ws.sources, source.readBody);

  const now = Date.now();
  const areas = appAreas({
    seats, notes, checkIns, now,
    readingOf: (seat) => areaReading(seat.metrics[0], metrics, readings.get(seat.folder)),
  });
  const names = checkIns.flatMap(({ checkIn, answers }) => [...checkIn.asks, ...answers.map((answer) => answer.by)]);
  const resolved = useOwnerLabels(source.resolveOwners, names);
  const label = (name: string) => resolved(name).replace(/^@/, "");
  const asks = (checkIn: CheckIn) => join(checkIn.asks.map(label)) || "the author";
  const faceOf = useMemo(() => (name: string | null): Face =>
    name ? { kind: "person", name: resolved(name) } : { kind: "nobody" }, [resolved]);
  const draw = useMemo(() => makeDrawings(faceOf), [faceOf]);
  const shared: Shared = { compact, draw, label, dayOf: (at) => dayWords(at, now) };

  // A delayed creation must not send the reader back to a folder they have left.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const creating = useRef(false);
  const redirect = useRef(false);
  const quick = me ? quickCheckIn(selected, checkIns, me) : null;
  const currentQuick = useRef(quick);
  useLayoutEffect(() => {
    currentQuick.current = quick;
    if (open || picking) redirect.current = false;
  }, [quick, open, picking]);
  const savingMetric = useRef(false);
  const madeArea = useRef(false);
  const close = () => setOpen(null);
  const home = () => onSelect(root);
  const add = canEdit ? () => setOpen({ kind: "add", first: false }) : null;

  async function send(from: ReadCheckIn, values: FormSubmission["values"]) {
    const latest = await source.readBody?.(from.aboutPath);
    if (!latest || latest.encrypted || latest.text !== from.text) return "That check-in changed. Open it again.";
    const answer = await submit({ formId: from.checkIn.formId, values }, from.aboutPath);
    if (!answer.ok) return answer.message;
    refresh();
    return null;
  }

  if (open?.kind === "add" && canEdit) {
    const { first } = open;
    return (
      <NewArea {...shared} areas={areas} first={first}
        onMake={async (name, good) => {
          const made = newArea(root, name, good, seats, notes);
          if ("problem" in made) return made.problem;
          const why = await chooseMany(made.target, made.changes, true);
          if (why === null) madeArea.current = true;
          return why;
        }}
        onClose={() => {
          if (!here.current) return;
          if (first && !madeArea.current && !areas.length) onSelect("");
          else close();
        }} />
    );
  }

  const asked = !!me && isAskedAnything(checkIns, me);
  const waiting = asked ? flowItems(checkIns, areas, me, now) : [];
  if (open?.kind === "answer") {
    // The queue and count stay fixed. Only show answers and area details still visible to this reader.
    const items = open.items.map((item) => {
      const from = checkIns.find((candidate) => candidate.aboutPath === item.from.aboutPath);
      const area = areas.find((candidate) => candidate.folder === item.area.folder);
      if (!from || !area || !from.checkIn.areas.includes(area.folder)) return null;
      const last = from.answers.find((answer) => answer.area === area.folder && answer.id === item.last?.id) ?? null;
      return { id: item.id, area, questions: item.questions, last };
    });
    if (items.every((item) => item !== null)) return (
      <CheckInFlow {...shared} items={items} next={nextWords(checkIns, me, now)} onClose={close}
        onAnswer={async (item, values) => {
          // Keep the original count, but don't send an answer to a changed form or one that no longer asks me.
          const current = waiting.find(({ id }) => id === item.id);
          const original = open.items.find(({ id }) => id === item.id);
          if (!current || !original || current.from.text !== original.from.text) {
            return "That check-in changed. Open it again.";
          }
          return send(current.from, valuesOf(current.from, item.area.folder, values));
        }} />
    );
  }

  const note = open?.kind === "note" ? checkIns.find(({ checkIn }) => checkIn.folder === open.folder) : null;
  if (note) {
    const { aboutPath, checkIn, answers, text } = note;
    const set = canEdit ? source.setProperties : undefined;
    const edit = canEdit ? tasks?.io.edit : undefined;
    const save = async (write: Promise<string | null>) => {
      const why = await write;
      if (why === null) refresh();
      return why;
    };
    const about = checkIn.areas.flatMap((folder) => areas.filter((area) => area.folder === folder).map((area) => area.name));
    return (
      <CheckInNote {...shared} title={checkIn.title} when={checkIn} whenWords={whenWords(checkIn)}
        asks={asks(checkIn)} about={join(about)} paused={checkIn.paused} intro={introOf(text)}
        questions={checkIn.questions} answers={[...answers].reverse()} onBack={close} onText={() => onSelect(aboutPath)}
        onWhen={set ? (when) => save(set(aboutPath, whenChanges(when))) : null}
        onPause={set ? (paused) => save(set(aboutPath, [["paused", paused ? "true" : null]])) : null}
        onQuestion={edit ? async (question) => {
          let problem: string | null = null;
          const why = await edit(aboutPath, (latest) => {
            if (latest !== text) {
              problem = "That check-in changed. Open it again.";
              return null;
            }
            const next = withQuestion(latest, question);
            if (!("problem" in next)) return next.text;
            problem = next.problem;
            return null;
          });
          if (problem === null && why === null) refresh();
          return problem ?? why;
        } : null} />
    );
  }

  const dataFolder = dataFolderNow();
  async function addCheckIn(area: AppArea) {
    if (!tasks || !canEdit || !me || !dataFolder || creating.current) return;
    creating.current = true;
    redirect.current = true;
    try {
      const taken = listings.listingOf(dataFolder)?.entries.map((entry) => entry.path) ?? [];
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const made = newCheckIn({ dataFolder, area, me, timeZone, taken });
      await tasks.io.create(made.path, made.text);
      if (!here.current) return;
      tasks.refresh([dataFolder, parentPath(made.path)]);
      if (redirect.current) onSelect(made.path);
    } catch (error) {
      if (here.current) tasks.say(errorWords(error, "The check-in couldn’t be made. Try again."));
    } finally {
      creating.current = false;
    }
  }

  const seat = seats.find(({ folder }) => folder === selected);
  const area = areas.find(({ folder }) => folder === selected);
  const group = projects?.of(selected);
  const related = group ? [...group.inProgress, ...group.notStarted, ...group.other, ...group.done] : null;
  const others = seat?.metrics.slice(1).map((metric): AreaNumber => {
    const reading = areaReading(metric, metrics, readings.get(selected));
    const headline = headlineOf({ ...seat, metrics: [metric] }, reading, now);
    const { value, goal, proposed, verdict, status } = headline!;
    return {
      name: metric.name,
      words: status === "ok" && value ? [value, !proposed && goal].filter(Boolean).join(", ") : "No readings yet",
      state: !verdict ? "quiet" : verdict.good ? "fine" : "slipping",
    };
  }) ?? [];
  const last = checkIns.reduce<number | null>((latest, { answers }) => {
    const at = answers.at(-1)?.at;
    return at !== undefined && (latest === null || at > latest) ? at : latest;
  }, null);
  return (
    <View style={styles.page}>
      {!compact ? (
        <AreasSide {...shared} areas={areas} open={area?.folder ?? null} onHome={home} onArea={onSelect} onAdd={add} />
      ) : null}
      {seat && area ? (
        <AreaPage {...shared} area={area} said={saidAbout(selected, checkIns)} others={others}
          checkIns={checkIns.filter(({ checkIn }) => checkIn.areas.includes(selected)).map(({ checkIn }) => ({
            folder: checkIn.folder, when: checkIn.paused ? "Paused" : whenWords(checkIn), asks: "Asks " + asks(checkIn),
          }))}
          projects={related?.map(({ folder, name, status }) => ({ folder, name, words: status })) ?? null}
          onSay={quick ? async (standing, words) => {
            const current = currentQuick.current;
            if (current?.aboutPath !== quick.aboutPath || current.text !== quick.text) {
              return "That check-in changed. Copy your words before reopening it.";
            }
            const values = quickValues(quick, selected, standing, words);
            return "problem" in values ? values.problem : send(quick, values);
          } : null}
          onEdit={canEdit ? () => onSelect(seat.about.target) : null}
          onAddNumber={canEdit && source.setProperties ? () => { setEveryMetric(true); setPicking(true); } : null}
          onAddCheckIn={canEdit && tasks && dataFolder && me ? () => void addCheckIn(area) : null}
          onCheckInNote={(folder) => setOpen({ kind: "note", folder })} onProject={onSelect} onBack={home} />
      ) : (
        <AreasHome {...shared} areas={areas} last={last} waiting={asked ? waiting.length : null}
          onCheckIn={asked ? () => setOpen({ kind: "answer", items: waiting }) : null} onAdd={add} onArea={onSelect} />
      )}
      {picking && canEdit && seat && area ? (
        <RebuiltPicker area={area.name} face={faceOf(seat.owner)} owner={seat.owner === null ? null : label(seat.owner)}
          aboutPath={seat.about.target} options={metricOptions(metrics)} known={metrics.known}
          current={null} target={null} sheet={compact}
          onNewMetric={making.newMetric ? () => { setPicking(false); making.newMetric?.(); } : undefined}
          onConnect={making.connect ? () => { setPicking(false); making.connect?.(); } : undefined}
          onSave={async (option, _mode, _value, target) => {
            if (savingMetric.current) return "That change is still saving.";
            savingMetric.current = true;
            try {
              const changes = seatChanges(addedEdit(seat, option.name, target ?? null));
              return await chooseMany(seat.about.target, changes, seat.about.creates);
            } finally {
              savingMetric.current = false;
            }
          }}
          onClose={() => setPicking(false)} />
      ) : null}
      {making.dialogs}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, minWidth: 0, flexDirection: "row" } });
