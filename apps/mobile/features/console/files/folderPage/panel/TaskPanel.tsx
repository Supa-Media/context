/**
 * One row of the page, open beside its List or Board — Notion's side peek:
 * where it is, then Expand, Open in new tab and ✕ (`PanelHead.tsx`), its
 * name, and then —
 *
 * - for a **task** (anything with a status: a task, a subtask, a project on
 *   the projects folder's page): its values (`PanelProperties.tsx`), its
 *   subtasks with dots that tick them off, the notes in it, "+ Add subtask"
 *   and "+ Add a note";
 * - for a **plain note**: nothing else; for a plain folder, what is in it;
 * - and for either, the note's words (`PanelBody.tsx`) — a folder's are its
 *   front note's.
 *
 * - A **subtask's dot** flips it between the list's first Done word and its
 *   first Not started word that is not Backlog (`tickStatus`). Two levels of
 *   task and no deeper: a subtask has no Subtasks section.
 * - **Adding** a subtask or a note is planned first (`planAddSubtask`,
 *   `planAddNote`) and run through the console's own writes; a one-note task
 *   becomes a folder on the first, and the panel follows it there.
 * - A **name** — a subtask, a note in the task — opens it here, in this
 *   one's place; the crumb goes back up.
 *
 * Nothing is read but the device's notes at the reader's clearance, and a
 * member is shown the same row with nothing to press that would write.
 */

import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { Button } from "../../../../design/components/Button";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useConsoleNav } from "../../../ConsoleNavContext";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import type { ItemActions } from "../items";
import { makeItTaskStatus } from "../taskBasics";
import type { FolderItem } from "../model";
import { folderStatuses } from "../statuses";
import { QuickAddComposer, type QuickAddTask } from "../tasks/QuickAddComposer";
import { planAddNote, planAddSubtask, type Planned, type TaskRef } from "../tasks/taskWrites";
import type { TaskControls } from "../tasks/useTaskActions";
import { tagsInUse } from "../tasks/taskWords";
import type { PropertyChanges } from "../useFolderPage";
import { PanelBody } from "./PanelBody";
import { PanelHead } from "./PanelHead";
import { PanelProperties } from "./PanelProperties";
import { ProjectHealthLine, ProjectLinks, type PanelProjectWrites } from "./PanelProjectRows";
import { ProjectCommentsFor, type ProjectCommentsHost } from "./ProjectComments";
import { faceFor } from "../taskFace";
import { ownersOf } from "../taskProps";
import { projectsFolderNow } from "../../jobIcons/jobFoldersNow";
import { ControllerPanel } from "../projects/ControllerPanel";
import { isProjectId } from "../projects/projectIds";
import { projectName } from "../projects/projectFilters";
import { projectsLook } from "../projectsLook";
import { Add, NoteLine, Subtask, subtaskHead } from "./PanelRows";
import { ProjectLifecycle, type ProjectLifecycleHost } from "../projects/LifecycleStatus";
import { DenseRows } from "./PanelRow";
import { bodyPath, panelEntry, taskRefOf, type PanelEntry } from "./panelModel";
import type { PeekEditing } from "./peekEditing";
import { useFoldTree } from "./useFoldTree";

export interface TaskPanelProps {
  /** The row shown: a task, a subtask, a plain note, a project. */
  path: string;
  /** The project's folder. */
  folder: string;
  notes: readonly ListNote[];
  /** What the project is called, for where the task is. */
  projectTitle: string;
  actions: ItemActions;
  /** Several properties of one note, as the page writes them (`FolderNotes.chooseMany`); null for a member. */
  chooseMany: ((target: string, changes: PropertyChanges, creates: boolean) => Promise<string | null>) | null;
  /**
   * The List's own write road (`TaskControls.perform`): drawn at once, read
   * again, put into this device's copy and said with an Undo. Null where the
   * page cannot write, and nothing is offered that needs it.
   */
  perform: TaskControls["perform"] | null;
  /** Every path the page's listing shows, so a new name misses them too. */
  paths: readonly string[];
  now: number;
  /** Where the words are read from (`FolderListSource.readBody`). */
  source: FolderListSource | undefined;
  /** The width the panel's contents are drawn at (`PanelBeside`). */
  width: number;
  /** Show another row here. */
  onShow: (path: string) => void;
  /** Leave for a note's or a folder's own page. */
  onNavigate: (path: string) => void;
  onClose: () => void;
  /** The console's editor, lent to the peek so a writer types in the note here; absent for a member. */
  editing?: PeekEditing;
  /**
   * With the Projects redesign on: the page's one write road for a single value (`TaskControls`'s `choose`,
   * with its toast and Undo); lists still go through `chooseMany`. Null where the page cannot write.
   */
  choose?: ((item: FolderItem, key: string, value: string | null) => void) | null;
  /** A project's rank, percent and area rows, with the redesign on (`PanelProjectRows.tsx`); absent otherwise. */
  projects?: PanelProjectWrites | null;
  /** On a phone, where the panel is drawn in place of the list: back to the list. */
  onBack?: () => void;
  /** The phone's bar over the panel has that Back, so the panel only says what the row is inside. */
  backInBar?: boolean;
  /** The project's comment threads, read and written in its front note (`ProjectComments.tsx`). */
  comments?: ProjectCommentsHost;
  /** The project's lifecycle.csv, read and approved (`projects/LifecycleStatus.tsx`). */
  lifecycle?: ProjectLifecycleHost;
}

export function TaskPanel(props: TaskPanelProps) {
  const { path, folder, notes, actions, chooseMany, perform, now, onShow, onNavigate, onClose } = props;
  const styles = useThemedStyles(makeStyles);
  const nav = useConsoleNav();
  // Notion's side peek: the file tree gives the panel its width while it is on screen. Drawn in place of the
  // list (`onBack`), it needs none, and folding the tree there widens the page past the line that put it there.
  useFoldTree(props.onBack === undefined);
  // What was last shown stays while the device's copy catches up with a move (a task that just became a folder).
  const last = useRef<PanelEntry | null>(null);
  // A one-note task that just became a folder is drawn as that folder at once (the List's pending
  // overlay), before the panel is told to follow it there: it is the same task, not one that went.
  const found = panelEntry(path, folder, notes) ?? (/\.md$/i.test(path) ? panelEntry(path.replace(/\.md$/i, ""), folder, notes) : null);
  if (found !== null) last.current = found;
  const entry = found ?? (last.current !== null && became(last.current.item, path) ? last.current : null);
  const [opened, setOpened] = useState<{ path: string; kind: "subtask" | "note" } | null>(null);
  // A composer belongs to the task it was opened on, and stays open as that task becomes a folder.
  const adding = opened !== null && (opened.path === path || opened.path.replace(/\.md$/i, "") === path) ? opened.kind : null;
  const setAdding = (kind: "subtask" | "note" | null) => setOpened(kind === null ? null : { path, kind });
  // A project's More: what the approved mock leaves out of its panel, folded until asked for.
  const [more, setMore] = useState(false);
  // A task that went while it was open (archived, moved out of the project) closes the panel.
  const gone = entry === null;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (entry === null) return null;
  const { item, parent } = entry;
  const ref = taskRefOf(item, path);
  const write =
    chooseMany === null
      ? null
      : (key: string, value: string | readonly string[] | null) => {
          // A single value with the redesign on is the page's own write, said with its Undo; a list is written as before.
          if (projectsLook.redesign && props.choose && (value === null || typeof value === "string")) return props.choose(item, key, value);
          void chooseMany(ref.target, [[key, value]], ref.creates);
        };
  const run = async (planned: Planned): Promise<string | null> => {
    if (perform === null) return "This can’t be changed from here.";
    return perform(planned, {
      quiet: true,
      // A one-note task is a folder now; the panel follows it there.
      after: () => {
        if (ref.kind === "note") onShow(ref.path.replace(/\.md$/i, ""));
      },
    });
  };
  const snapshot = { folder, notes, paths: props.paths };
  const canAdd = write !== null && perform !== null;
  const isTask = item.status !== "";
  const project = isTask && props.projects !== undefined && props.projects !== null && parent === null;
  // A project can have lost its status and still have an ID. Its checks also belong on the plain note panel.
  const controller = props.source && isProjectId(item.properties.id) ? (
    <ControllerPanel key={item.path} source={props.source} folder={projectsFolderNow()} project={item.target} />
  ) : null;
  // A tab holds a note: a folder opens its front note, and one with none is not offered a tab.
  const words = bodyPath(ref);
  const onNewTab = nav === null || words === null ? null : () => nav.follow(words, "background");
  // A plain folder lists what is in it, to open here; a task's are its subtasks and its notes.
  const inside = isTask ? entry.notes : [...(entry.subtasks ?? []), ...entry.notes];
  // A writer types in the note itself here (`PanelBody`); a member reads it.
  const editing = chooseMany === null ? undefined : props.editing;
  const done = actions.toneOf(item.status) === "done";
  const subtasks =
    !isTask || entry.subtasks === null ? null : (
      <View style={styles.section}>
        <Text variant="tree" style={styles.head} testID="task-panel-subtasks-head">
          {subtaskHead(entry.subtasks, notes)}
        </Text>
        {entry.subtasks.map((sub) => (
          <Subtask key={sub.path} item={sub} notes={notes} actions={actions} chooseMany={chooseMany} onShow={onShow} />
        ))}
        {canAdd ? (
          adding === "subtask" ? (
            <QuickAddComposer
              compact
              onAdd={(task) => run(planAddSubtask(ref, newSubtask(task, ref, notes), snapshot))}
              onCancel={() => setAdding(null)}
            />
          ) : (
            <Add label="+ Add subtask" onPress={() => setAdding("subtask")} testID="task-panel-add-subtask" />
          )
        ) : null}
      </View>
    );
  const addNote =
    isTask && canAdd ? (
      adding === "note" ? (
        <QuickAddComposer
          compact
          placeholder="Name the note…"
          fieldLabel="New note"
          onAdd={(task) => run(planAddNote(ref, task.title, snapshot))}
          onCancel={() => setAdding(null)}
        />
      ) : (
        <Add label="+ Add a note" onPress={() => setAdding("note")} testID="task-panel-add-note" />
      )
    ) : null;
  const body = (
    <View style={isTask ? styles.words : undefined}>
      <PanelBody
        source={props.source}
        path={words}
        title={item.label}
        width={props.width}
        onOpenNote={(to, mode) => (mode === "background" && nav !== null ? nav.follow(to, "background") : onNavigate(to))}
        {...(editing === undefined ? {} : { editing })}
        onExpand={() => onNavigate(ref.path)}
      />
    </View>
  );
  // A project in the redesign is drawn as the approved mock's panel: its name and health, Rank, Owner, Status, Done and
  // Updated, the latest update, its pull requests, mail and chat, and the notes in its folder, in compact rows. What the
  // mock leaves out (moving the rank, Area, Estimate, Tags, Due, subtasks) waits under More, and the note's words come last.
  if (project) {
    return (
      <DenseRows.Provider value>
        <View style={[styles.panel, styles.projectPanel]} role="complementary" aria-label="Project details" testID="task-panel">
          {props.backInBar === true && parent === null ? null : (
            <PanelHead
              where={props.projectTitle}
              parent={parent}
              onShow={onShow}
              onExpand={() => onNavigate(ref.path)}
              onNewTab={onNewTab}
              onClose={onClose}
              {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
            />
          )}
          <View style={styles.title}>
            <Text variant="paneTitle" testID="task-panel-title">
              {projectName(item)}
            </Text>
            <ProjectHealthLine item={item} now={now} done={done} source={props.source} />
          </View>
          {controller}
          <ProjectLifecycle
            host={props.lifecycle}
            source={props.source}
            project={item.path}
            kind={item.kind}
            status={item.status}
            onOpen={(file) => (nav === null ? onNavigate(file) : nav.follow(file, "background"))}
            onEdit={onNavigate}
            phone={props.onBack !== undefined}
          />
          <PanelProperties
            item={item}
            target={item.creates ? null : ref.target}
            actions={actions}
            write={write}
            tagSuggestions={tagsInUse(notes, folder)}
            now={now}
            projects={props.projects ?? null}
            part="lead"
          />
          <ProjectLinks
            item={item}
            notes={entry.notes}
            onOpen={onShow}
            {...(props.projects?.repos === undefined ? {} : { repos: props.projects.repos })}
            {...(props.source?.readBody === undefined ? {} : { readSheet: props.source.readBody })}
          />
          {props.comments === undefined || words === null ? null : (
            <ProjectCommentsFor
              host={props.comments}
              path={words}
              source={props.source}
              faceOf={(author) => faceFor(actions, author)}
              phone={props.onBack !== undefined || props.width < PHONE_WIDTH}
              owners={ownersOf(item.properties)}
            />
          )}
          {/* The rest of the project's fields, folded: a quiet button as the List's Filter is, not a link (Dev2, 2026-12-07). */}
          <View style={styles.more}>
            <Button label={more ? "Less" : "More"} kind="quiet" size="sm" onPress={() => setMore(!more)} testID="task-panel-more" />
          </View>
          {more ? (
            <>
              <PanelProperties
                item={item}
                target={item.creates ? null : ref.target}
                actions={actions}
                write={write}
                tagSuggestions={tagsInUse(notes, folder)}
                now={now}
                projects={props.projects ?? null}
                part="more"
              />
              {subtasks}
              {addNote}
            </>
          ) : null}
          {/* The project's own words stay in reach below the mock's sections, where a writer types them. */}
          {body}
        </View>
      </DenseRows.Provider>
    );
  }
  return (
    <View style={styles.panel} role="complementary" aria-label={isTask ? "Task details" : "Note"} testID="task-panel">
      {props.backInBar === true && parent === null ? null : (
        <PanelHead
          where={props.projectTitle}
          parent={parent}
          onShow={onShow}
          onExpand={() => onNavigate(ref.path)}
          onNewTab={onNewTab}
          onClose={onClose}
          {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        />
      )}
      <View style={styles.title}>
        <Text variant="paneTitle" testID="task-panel-title">
          {item.label}
        </Text>
      </View>
      {controller}
      {isTask ? (
        <PanelProperties
          item={item}
          target={item.creates ? null : ref.target}
          actions={actions}
          write={write}
          tagSuggestions={tagsInUse(notes, folder)}
          now={now}
          projects={props.projects ?? null}
        />
      ) : null}
      {subtasks}
      {inside.length === 0 && !(isTask && canAdd) ? null : (
        <View style={styles.section}>
          <Text variant="tree" style={styles.head} testID="task-panel-notes-head">
            {`${isTask ? "Notes" : "In this folder"} · ${inside.length}`}
          </Text>
          {inside.map((each) => (
            <NoteLine key={each.path} item={each} onShow={onShow} />
          ))}
          {addNote}
        </View>
      )}
      {body}
    </View>
  );
}

/** `path` is the folder a remembered one-note task just became, which the device's copy may not show yet. */
function became(item: FolderItem, path: string): boolean {
  return item.kind === "note" && item.path !== path && item.path.replace(/\.md$/i, "") === path;
}

/** A subtask starts at the first To do of the list inside its task (`to do` by default), never Backlog. */
function newSubtask(task: QuickAddTask, parent: TaskRef, notes: readonly ListNote[]) {
  const inside = parent.kind === "folder" ? parent.path : parent.path.replace(/\.md$/i, "");
  return { ...task, status: makeItTaskStatus(folderStatuses(inside, notes).list) };
}

/** Narrower than this, the panel's comments are drawn with phone-sized rows. */
const PHONE_WIDTH = 500;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The frame, the width and the scrolling are the peek's (`PanelBeside`).
    panel: { gap: space.x5 },
    projectPanel: { gap: space.x4 },
    more: { alignSelf: "flex-start", paddingVertical: 0 },
    title: { gap: space.x2 },
    section: { gap: 2 },
    head: { color: colors.muted, fontWeight: "600", paddingBottom: space.x1 },
    // Under a task's values and lists, the words start below a rule.
    words: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.x5 },
  });
