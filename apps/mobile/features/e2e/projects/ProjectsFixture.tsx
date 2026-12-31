/**
 * `/e2e-fixture?screen=projects` — a projects folder's page, the real
 * `FolderView` and everything under it (List, Board, Backlog, the side peek),
 * on an in-memory folder (`projectsStore.ts`), at whatever size the browser
 * is. `view=list|board|lanes` opens it in that view (remembered for this
 * folder, as a click would); `open=<name>` presses the first row or card
 * whose text holds that name, so its side panel is open at once. With
 * `redesign=1` it is the redesign's own folder (`redesignSeed`); with `leads=1` too, a folder with an org chart (`leadsSeed.ts`),
 * whose `view=list|areas` are its Leads and Areas. `role=member` draws it for somebody who may only read; `slow=<ms>`
 * holds every note's words back that long, as the bucket does, so a folder's
 * about can be watched arriving into the room kept for it. Some rows carry an
 * emoji, and each page its chaos line, counted from the folder itself.
 *
 * Why a fixture of its own: the console fixture's folder pages read this
 * device's copy through Convex, which a fixture build has no deployment
 * behind, so its List is always empty. Rows squeezing their titles to "Po…"
 * are a layout claim, which only a browser can check. Gated like every
 * screen of `/e2e-fixture` (`app/e2e-fixture.tsx`); nothing here reaches a
 * bucket.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { baseName } from "../../console/files/paths";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { FolderView } from "../../console/files/FolderView";
import type { FolderPageHost } from "../../console/files/folderPage/FolderPage";
import type { TaskHost } from "../../console/files/folderPage/tasks/taskHost";
import type { PeekEditing } from "../../console/files/folderPage/panel/peekEditing";
import type { ProjectCommentsHost } from "../../console/files/folderPage/panel/ProjectComments";
import type { EditorState } from "../../console/files/editor";
import { PROJECTS, projectsStore, REDESIGN_BOTS } from "./projectsStore";
import { barRoomFor } from "../../console/phoneShell/barRoom";
import { usePhoneShell } from "../../console/phoneShell/PhoneShellContext";
import { LEADS_BOTS, LEADS_CHART, LEADS_FILES } from "./leadsSeed";
import type { LeadChart, SheetHost } from "@context/sdk/folder";
import { ChaosProvider, type ChaosView } from "../../chaos/ChaosContext";
import { rebuiltPages } from "../../console/files/folderPage/appHost/eitherPage";
import { setProjectsRedesign } from "../../console/files/folderPage/projectsLook";
import { setBots } from "../../console/faces/botIdentity";
import { rememberView } from "../../console/files/folderPage/viewMemory";
import type { FolderPageView } from "../../console/files/folderPage/model";

/** Emoji on some rows, as somebody's picks are: a folder's, a note's. */
const ICONS: Readonly<Record<string, string>> = {
  [`${PROJECTS}/togather`]: "🤝",
  [`${PROJECTS}/cafe`]: "☕",
  [`${PROJECTS}/reading-list.md`]: "📚",
  [`${PROJECTS}/backlog`]: "🗃️",
};

interface Toast {
  readonly id: number;
  readonly message: string;
  readonly undo?: () => void;
}

/**
 * What a mock hands in before the page loads (`redesign=1`): a folder of its
 * own and the bots its owners are. Set by the screenshot script with
 * Playwright's `addInitScript`, so a mock can be drawn on a workspace's real
 * projects without one of their names being committed here.
 */
interface MockFolder {
  readonly files: readonly (readonly [string, string])[];
  readonly chart?: LeadChart;
  readonly bots?: readonly { name: string; keys: readonly string[]; src?: string | null }[];
}

function mockFolder(): MockFolder | undefined {
  return (globalThis as { __PROJECTS_MOCK__?: MockFolder }).__PROJECTS_MOCK__;
}

/** What the gateway would list with `noinbox=1`: Grace approves Harbor's brief and the newsletter's QA, and has no card. */
const NO_INBOX = [
  { path: `${PROJECTS}/harbor/lifecycle.csv`, step: "brief", name: "Grace" },
  { path: `${PROJECTS}/newsletter/lifecycle.csv`, step: "qa", name: "Grace" },
] as const;

export function ProjectsFixture({
  member = false,
  slowBodies = 0,
  redesign = false,
  rebuilt = false,
  leads = false,
  comments = false,
  lifecycle = false,
  noInbox = false,
  parked = false,
  at = PROJECTS,
  view,
  open,
}: {
  member?: boolean;
  slowBodies?: number;
  redesign?: boolean;
  /** `rebuilt=1`: the pages rebuilt inside the Projects app, in place of their old versions. */
  rebuilt?: boolean;
  /** `leads=1`, with `redesign=1`: a workspace with an org chart. */
  leads?: boolean;
  /** `comments=1`: the project panel's Comments section, over the Harbor refit's threads in memory. */
  comments?: boolean;
  /** `lifecycle=1`: each project's lifecycle.csv as the panel's Status section, read and approved in memory as Ada. */
  lifecycle?: boolean;
  /** `noinbox=1`, with `lifecycle=1`: Grace reaches no inbox, as the gateway would say (SUPA-201). */
  noInbox?: boolean;
  /** `parked=1`, with `lifecycle=1`: Harbor's brief is parked until a review, its reason in `link` (t_hjjd). */
  parked?: boolean;
  /** `at=<folder>`: another folder of the same files to open in place of the Projects folder. */
  at?: string;
  view?: FolderPageView;
  /** A row or card to open at once: the first whose text holds this name (its file's, or its heading's). */
  open?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  // Set before the first draw, so every component reads the look it is mocked in.
  setProjectsRedesign(redesign);
  rebuiltPages.forced = rebuilt;
  const store = useMemo(() => {
    const mock = mockFolder();
    if (mock?.bots !== undefined) setBots(mock.bots);
    else if (redesign) setBots(leads ? LEADS_BOTS : REDESIGN_BOTS);
    return projectsStore({
      canWrite: !member,
      slowBodies,
      comments,
      lifecycle,
      parked,
      ...(mock === undefined && leads ? { files: LEADS_FILES } : mock === undefined ? { seed: redesign ? "redesign" : "busy" } : { files: mock.files }),
    });
  }, [member, slowBodies, redesign, leads, comments, lifecycle, parked]);
  // The view the page opens in: remembered for this folder before the page first reads it.
  useState(() => {
    if (view !== undefined) rememberView("ws_fixture", PROJECTS, view);
    return true;
  });
  useOpenAtOnce(open);
  const chaos = useMemo<ChaosView>(
    () => ({
      result: null,
      version: 0,
      refresh: () => {},
      panel: null,
      openPanel: () => {},
      closePanel: () => {},
      open: () => {},
      // The folder's own count, scored as the server would: thin, calm or crowded.
      folderScore: async (at: string) => {
        const items = store.listing(at).entries.filter((each) => !/\/(overview|about)\.md$/.test(each.path)).length;
        const score = items === 0 ? 100 : items < 4 ? 40 : items <= 5 ? 0 : Math.min(100, (items - 5) * 10);
        return { kind: "chaosScore", available: true, score, word: null, weekAgo: null, folders: [], longNotes: [], folder: { folder: at, items, chaos: score } };
      },
    }),
    [store],
  );
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [folder, setFolder] = useState(at);
  const [toasts, setToasts] = useState<readonly Toast[]>([]);
  useEffect(() => store.subscribe(redraw), [store]);

  const tasks = useMemo<TaskHost | undefined>(
    () =>
      member
        ? undefined
        : {
            io: {
              create: async (path, text) => store.create(path, text),
              move: async (from, to) => store.move(from, to),
              setProperties: (path, changes, opts) => store.source.setProperties!(path, changes, opts),
              remove: async (path) => store.remove(path),
            },
            say: (message, undo) => setToasts((current) => [...current.slice(-2), { id: Date.now() + Math.random(), message, ...(undo === undefined ? {} : { undo }) }]),
            refresh: () => redraw(),
          },
    [member, store],
  );
  const editing = useFixtureEditor(store, !member);
  // The project's comments, read and written in its front note in memory, as Ada (a member reads them, writes nothing).
  const commentsHost = useMemo<ProjectCommentsHost | undefined>(
    () =>
      comments
        ? {
            io: {
              read: async (path) => ({ text: store.text(path) ?? "", etag: "fixture", readOnly: member }),
              write: async (path, text) => {
                store.write(path, text);
              },
            },
            me: member ? null : "@ada",
            members: [
              { handle: "ada", name: "Ada" },
              { handle: "bo", name: "Bo" },
            ],
            bots: [
              { handle: "@lint-bot", name: "Lint Bot", kind: "bot" },
              { handle: "@mail-bot", name: "Mail Bot", kind: "bot" },
            ],
          }
        : undefined,
    [comments, member, store],
  );
  const lifecycleHost = useMemo<SheetHost | undefined>(
    () =>
      lifecycle
        ? {
            io: {
              read: async (path) => ({ text: store.text(path) ?? "", etag: "fixture", readOnly: member }),
              write: async (path, text) => {
                store.write(path, text);
              },
            },
            me: member ? [] : ["Ada", "@ada"],
            ...(noInbox ? { noInbox: async (path: string) => NO_INBOX.filter((row) => row.path === path) } : {}),
          }
        : undefined,
    [lifecycle, noInbox, member, store],
  );
  const chart = mockFolder()?.chart ?? (leads ? LEADS_CHART : undefined);
  const page = useMemo<FolderPageHost>(
    () => ({
      source: store.source,
      workspaceId: "ws_fixture",
      people: ["Ada", "Grace", "Lin"],
      me: ["Ada"],
      ...(tasks === undefined ? {} : { tasks }),
      editing,
      ...(chart === undefined ? {} : { leadChart: async () => chart }),
      ...(commentsHost === undefined ? {} : { comments: commentsHost }),
      ...(lifecycleHost === undefined ? {} : { lifecycle: lifecycleHost }),
    }),
    [store, tasks, editing, chart, commentsHost, lifecycleHost],
  );
  const listing = store.listing(folder);
  const inShell = usePhoneShell() !== null;
  return (
    <ChaosProvider value={chaos}>
    <View style={[styles.screen, inShell && styles.onGround]} testID="projects-fixture">
      <ScrollView contentContainerStyle={inShell ? styles.shellPage : styles.page}>
        <FolderView
          iconOf={(path) => ICONS[path] ?? null}
          nesting={{ listingOf: (path) => store.listing(path), loadListing: () => {} }}
          entry={{ kind: "folder", path: folder, name: baseName(folder), visibility: "team", inherited: "team", exception: false, readOnly: false }}
          listing={listing}
          canSetVisibility={!member}
          contextLabel="@ada"
          onSelect={(path) => {
            if (!path.endsWith(".md")) setFolder(path);
          }}
          page={page}
        />
      </ScrollView>
      {/* Said only while a save is under way or just landed: a resting "Saved" line sat over the panel's last rows on a phone. */}
      {editing.editor.path === null || editing.editor.status === "clean" ? null : (
        <Text variant="treeMeta" style={styles.saveMark} testID="fixture-save-mark">
          {`${editing.editor.path.split("/").slice(-2).join("/")} · ${editing.editor.status === "dirty" ? "Saving…" : "Saved"}`}
        </Text>
      )}
      <View style={styles.toasts} pointerEvents="box-none">
        {toasts.map((toast) => (
          <View key={toast.id} style={styles.toast} testID="fixture-toast">
            <Text variant="tree" style={styles.toastText}>
              {toast.message}
            </Text>
            {toast.undo === undefined ? null : (
              <Pressable
                onPress={() => {
                  toast.undo?.();
                  setToasts((current) => current.filter((each) => each.id !== toast.id));
                }}
                role="button"
                testID="fixture-toast-undo"
              >
                <Text variant="tree" style={styles.undo}>
                  Undo
                </Text>
              </Pressable>
            )}
          </View>
        ))}
      </View>
    </View>
    </ChaosProvider>
  );
}

type Held = Pick<EditorState, "path" | "draft" | "status" | "readOnly" | "encrypted">;
const EMPTY: Held = { path: null, draft: "", status: "clean", readOnly: false, encrypted: false };

/**
 * The console's one editor, as a fixture has it: one note at a time, a draft
 * that saves itself a moment after the last keystroke (the save mark in the
 * corner says which), written back to the in-memory folder so the List reads
 * what was typed. The real one is the file browser's (`usePeekEditing`).
 */
function useFixtureEditor(store: ReturnType<typeof projectsStore>, canEdit: boolean): PeekEditing {
  const [held, setHeld] = useState<Held>(EMPTY);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(held);
  latest.current = held;
  const save = useCallback(() => {
    const now = latest.current;
    if (now.path === null || now.status !== "dirty") return;
    store.write(now.path, now.draft);
    setHeld({ ...now, status: "saved" });
  }, [store]);
  const open = useCallback(
    (path: string) => {
      save();
      const text = store.text(path);
      if (text === null) return false;
      setHeld({ path, draft: text, status: "clean", readOnly: false, encrypted: false });
      return true;
    },
    [store, save],
  );
  const close = useCallback(
    (path: string) => {
      if (latest.current.path !== path) return true;
      save();
      setHeld(EMPTY);
      return true;
    },
    [save],
  );
  const onChange = useCallback(
    (text: string) => {
      setHeld((now) => ({ ...now, draft: text, status: "dirty" }));
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(save, 700);
    },
    [save],
  );
  return useMemo(() => ({ open, close, editor: held, canEdit, onChange, onSave: save }), [open, close, held, canEdit, onChange, save]);
}

/** Presses the first row or card that holds `name`, once the page has drawn, so a side panel is open for a screenshot. */
function useOpenAtOnce(name: string | undefined) {
  useEffect(() => {
    if (name === undefined || typeof document === "undefined") return;
    const timer = setTimeout(() => {
      const stem = name.replace(/\.md$/, "").toLowerCase();
      const node = [...document.querySelectorAll<HTMLElement>('[data-testid="folder-row"], [data-testid="folder-card"]')].find((each) =>
        (each.textContent ?? "").toLowerCase().includes(stem),
      );
      if (node === undefined) return;
      for (const type of ["mousedown", "mouseup", "click"]) node.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }, 400);
    return () => clearTimeout(timer);
  }, [name]);
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.noteSheet },
    // As the console's own scroller has it (`DocumentSurface`).
    onGround: { backgroundColor: colors.ground },
    shellPage: { paddingBottom: barRoomFor(0) },
    page: { paddingHorizontal: space.x6, paddingVertical: space.x8 },
    toasts: { position: "absolute", left: 0, right: 0, bottom: space.x6, alignItems: "center", gap: space.x2 },
    toast: { flexDirection: "row", gap: space.x4, alignItems: "center", paddingHorizontal: space.x4, paddingVertical: space.x2, borderRadius: 8, backgroundColor: colors.text },
    toastText: { color: colors.pageSurface },
    undo: { color: colors.accent, fontWeight: "600" },
    saveMark: { position: "absolute", right: space.x4, bottom: space.x2, color: colors.muted },
  });
