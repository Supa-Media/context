/** Read-only projection shared by Projects, a lead, one project and a bot. */
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { diagnoseProject, type ProjectDiagnosis } from "@context/projects/diagnoseProject";
import { queryProjects } from "@context/projects/projectDirectory";
import type { NoteRow } from "@context/sdk/operations";
import { Icon } from "../../../../design/components/Icon";
import { Loading } from "../../../../design/components/Loading";
import { StatusWords } from "../../../../design/components/StatusWords";
import { SwipeChoice } from "../../../../design/components/sketch/SwipeChoice";
import { PressRow } from "../../../../design/components/PressRow";
import { areasType, layout, space } from "../../../../design/tokens";
import { archiveFolderNow } from "../../jobIcons/jobFoldersNow";
import { assigneeOf } from "../taskProps";
import { isProjectId } from "./projectIds";
import { Text } from "../../../../design/components/Text";
import { type Colors, useThemedStyles } from "../../../../design/theme";
import type { FolderListSource } from "../../listBlock/model";

interface Props {
  source?: FolderListSource | null;
  project?: string;
  folder?: string;
  holder?: string;
  /** Authoritative chart assignment when no explicit assignee exists. */
  inherited?: ReadonlySet<string>;
  /** Front-note paths for the active lead and everyone reporting to that position. */
  targets?: ReadonlySet<string>;
}
type RecordRow = { properties: NoteRow["properties"]; title: string; path: string; noteId: string; diagnosis: ProjectDiagnosis };
type Snapshot = { source: FolderListSource; rows: RecordRow[]; fallback: boolean };
const groups = ["Attention", "Next", "Monitoring", "Done"] as const;
const groupFor = (state: string) => (state === "complete" ? 3 : state === "monitoring" ? 2 : ["ready", "review", "close"].includes(state) ? 1 : 0);
function applies(row: Pick<NoteRow,"properties"|"path">, project?: string, holder?: string, inherited?: ReadonlySet<string>) {
  const p = row.properties;
  if (!isProjectId(p.id)) return false;
  if (project) return row.path === project;
  const archive = archiveFolderNow();
  if (archive && row.path.startsWith(archive + "/")) return false;
  if (!holder) return true;
  const assigned = assigneeOf(p);
  if (!assigned && /^(not started|backlog|parked|paused|idea|done|finished|closed|completed|archived|on hold)\b/i.test(String(p.status ?? "").trim())) return false;
  if (!assigned && inherited) return inherited.has(row.path);
  const names = assigned ? [assigned] : [p.builder, p.owner].flat();
  const first = names.find((name) => name?.trim());
  return first?.trim().toLowerCase() === holder.trim().toLowerCase();
}

/** The query covers immediate notes and child about notes. The signed-in
 * project index also knows other front notes, nested and outside projects. */
function inQuery(path: string, root: string) {
  if (!path.startsWith(root + "/")) return false;
  const name = path.slice(root.length + 1);
  return name !== "about.md" && (/^[^/]+\.md$/i.test(name) || /^[^/]+\/about\.md$/.test(name));
}

async function snapshot(source: FolderListSource, root: string, project?: string): Promise<Snapshot> {
  let notes: NoteRow[] = [];
  let fallback = false;
  const queryRoot = !project || inQuery(project, root);
  if (queryRoot) {
    try {
      notes = await queryProjects((page) => source.queryNotes!(page), root);
    } catch (err) {
      // Never widen a denied query or treat an incomplete index as an empty folder.
      if (!(err instanceof Error) || err.message !== "incomplete_properties" || !source.loadProjects) throw err;
      fallback = true;
    }
  }
  if (fallback || !queryRoot || !project) {
    const visible = await source.loadProjects?.().catch(() => null);
    if (!visible && (fallback || !queryRoot)) throw new Error("project_index_unavailable");
    const supplement = !fallback;
    const seen = new Set(notes.map((note) => note.noteId));
    for (const note of visible ?? []) {
      if (project && note.path !== project) continue;
      if (supplement && inQuery(note.path, root)) continue;
      if (!note.noteId) {
        fallback = true;
        continue;
      }
      if (seen.has(note.noteId)) continue;
      seen.add(note.noteId);
      const sheet = note.lifecycle;
      notes.push({
        noteId: note.noteId,
        path: note.path,
        properties: note.properties as NoteRow["properties"],
        diagnosis: diagnoseProject(note.properties, sheet?.own && !sheet.sealed ? sheet.text : null),
      });
    }
    if (fallback && !notes.length) throw new Error("incomplete_properties");
    fallback ||= !visible;
  }
  const rows = notes
    .filter((note) => applies(note, project))
    .map((note) => ({
      properties: note.properties,
      noteId: note.noteId,
      path: note.path,
      title: String(note.properties.title || note.properties.id || note.path),
      diagnosis: note.diagnosis ?? diagnoseProject(note.properties, null),
    }));
  rows.sort((a, b) => groupFor(a.diagnosis.state) - groupFor(b.diagnosis.state) || a.title.localeCompare(b.title));
  return { rows, source, fallback };
}

export function ControllerPanel(props: Props) {
  if (!props.source?.queryNotes) return null;
  return <Disclosure key={JSON.stringify([props.source.tabKey, props.project, props.folder, props.holder])} {...props} source={props.source} />;
}

function Disclosure({ source, project, folder = "projects", holder, inherited, targets }: Props & { source: FolderListSource }) {
  const st = useThemedStyles(styles);
  const [open, show] = useState(!!project);
  const [data, set] = useState<Snapshot | null>(null);
  const [error, fail] = useState(false);
  const [version, refresh] = useState(0);
  const [filter, choose] = useState<number | null>(null);
  const [limit, more] = useState(5);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    // Many mirror signals can arrive while a paginated read is running.
    // Discard a superseded snapshot and queue at most one fresh read.
    let reading = false;
    let again = false;
    const read = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      set(null);
      fail(false);
      do {
        again = false;
        try {
          const value = await snapshot(source, folder, project);
          if (alive && !again) set(value);
        } catch {
          if (alive && !again) fail(true);
        }
      } while (alive && again);
      reading = false;
    };
    void read();
    const stop = source.subscribe?.(read);
    return () => {
      alive = false;
      stop?.();
    };
  }, [source, folder, project, holder, open, version]);
  const current = data?.source === source ? data : null;
  const rows = current?.rows.filter((row) => (!targets || targets.has(row.path)) && (!holder || applies(row, project, holder, inherited))) ?? [];
  const title = project ? "Next action" : "Project controller";
  const visible = rows.filter((r) => filter === null || groupFor(r.diagnosis.state) === filter);
  const expandLabel = visible.length > limit ? "Show more (" + (visible.length - limit) + ")" : "Show fewer";
  return (
    <View style={st.shell}>
      <PressRow
        accessibilityLabel={title}
        ariaExpanded={open}
        testID="project-controller-toggle"
        style={[st.touch, st.bar, targets && st.disclosure]}
        onPress={() => {
          set(null);
          show(!open);
        }}
      >
        <Text variant="meta" style={st.strong}>
          {title}
        </Text>
        {targets ? <Icon name={open ? "chevronDown" : "chevronRight"} size={areasType.value} /> : (
          <Text variant="meta" style={st.link}>
            {open ? "Hide" : "Show"}
          </Text>
        )}
      </PressRow>
      {open && (
        <View style={st.content}>
          {error ? (
            <Text variant="meta" style={st.alert}>
              Couldn’t read projects. Check access or retry.
            </Text>
          ) : !current ? (
            <Loading words="Checking projects" />
          ) : (
            <>
              {current.fallback && (
                <Text variant="meta" style={st.alert}>
                  Partial index. Showing available project records.
                </Text>
              )}
              {!project && rows.length > 0 && (
                <View style={st.filters}>
                  {groups.map((label, i) => {
                    const count = rows.filter((row) => groupFor(row.diagnosis.state) === i).length;
                    if (!count && filter !== i) return null;
                    return (
                      <SwipeChoice
                        key={label}
                        label={label + " " + count}
                        accessibilityLabel={label + " " + count}
                        on={filter === i}
                        onPress={() => {
                          more(5);
                          choose(filter === i ? null : i);
                        }}
                        style={st.touch}
                      />
                    );
                  })}
                </View>
              )}
              {!visible.length && (
                <Text variant="meta" style={st.sub}>
                  {project ? "No visible project record." : "No matching projects."}
                </Text>
              )}
              {visible.slice(0, limit).map(({ noteId, title, diagnosis: d }) => (
                <View key={noteId} style={st.row}>
                  <View style={st.bar}>
                    <Text variant="meta" style={st.strong}>
                      {title}
                    </Text>
                    {d.percent !== null && (
                      <Text variant="meta" style={st.number}>
                        {d.percent}%
                      </Text>
                    )}
                  </View>
                  <StatusWords tone={d.state === "complete" ? "done" : ["access", "failed", "inconsistent"].includes(d.state) ? "blocked" : "waiting"}>
                    {[holder || d.owner, d.reason].filter(Boolean).join(" · ")}
                  </StatusWords>
                  {d.step ? (
                    <Text variant="meta" style={st.sub}>
                      {d.step}
                    </Text>
                  ) : null}
                  {d.due && d.state !== "complete" ? (
                    <Text variant="meta" style={st.sub}>
                      Due {d.due}
                    </Text>
                  ) : null}
                  {d.state !== "complete" && <Text variant="meta">{d.next}</Text>}
                </View>
              ))}
              {visible.length > 5 && (
                <PressRow style={st.touch} accessibilityLabel={expandLabel} onPress={() => more(visible.length > limit ? limit + 10 : 5)}>
                  <Text variant="meta" style={st.link}>
                    {expandLabel}
                  </Text>
                </PressRow>
              )}
            </>
          )}
          <View style={st.bar}>
            <Text variant="meta" style={st.sub}>
              Read-only · Lifecycle evidence
            </Text>
            <PressRow style={st.touch} accessibilityLabel="Refresh" onPress={() => refresh(version + 1)}>
              <Text variant="meta" style={st.link}>
                Refresh
              </Text>
            </PressRow>
          </View>
        </View>
      )}
    </View>
  );
}
const styles = (c: Colors) =>
  StyleSheet.create({
    shell: { minWidth: 0, alignSelf: "stretch", paddingVertical: space.x1 },
    content: { gap: space.x2, paddingBottom: space.x2 },
    disclosure: { alignSelf: "flex-start", gap: space.x1 },
    bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2 },
    filters: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x1 },
    touch: { minWidth: layout.minTouchTarget, minHeight: layout.minTouchTarget, justifyContent: "center" },
    row: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, paddingVertical: space.x1, gap: space.x1 },
    number: { color: c.text, fontVariant: ["tabular-nums"], fontWeight: "600" },
    link: { color: c.noteLink, fontWeight: "600" },
    strong: { flexShrink: 1, fontWeight: "600", color: c.text },
    sub: { color: c.text2, flexShrink: 1 },
    alert: { color: c.warnText },
  });
