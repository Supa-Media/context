/* eslint-disable @supa-media/keyboard-aware-forms -- a fixture-only dev-slot screen; the two fields are a path picker and a rename box, not a mobile form */
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { Id } from "@context/convex/_generated/dataModel";
import { ConsoleGrantSessionContext } from "../agent/useConsoleGrant";
import { SaveMark } from "../console/SaveMark";
import { ConflictResolver } from "../console/files/ConflictResolverEntry";
import { NoteEditor } from "../console/files/NoteEditor";
import { baseName } from "../console/files/paths";
import { saveChip } from "../console/files/status";
import { useFileBrowser } from "../console/files/useFileBrowser";
import { useFieldFont } from "../design/fieldFont";
import { pointerType } from "../design/tokens";
import { useColors } from "../design/theme";

/**
 * `/e2e-fixture?screen=workspace`: the real console file browser and note editor over one writable,
 * offline synthetic dev-slot workspace, shared by independent browser windows.
 *
 * Test fixture code only. It runs in a `browser.yml` dev-slot build (see
 * `scripts/dev-slots/` on `driver/shared-preview`): the slot's `/__dev/workspace` API and
 * same-origin real gateway routes hold the synthetic workspace, and the real `useFileBrowser` /
 * `NoteEditor` hooks do every create, save, conflict and follow-moved path. Only the Convex
 * transport, the synthetic persona and the session are stubbed here, offline. Nothing here reaches
 * a real account, credential, outside service or production workspace.
 *
 * `&note=<path>` opens that note; otherwise the window reopens the note it last selected (a page
 * reload keeps the address in sessionStorage). New note creates a real untitled note in the
 * synthetic folder. The absent-only probe shows the real writer's visible refusal where the store
 * lacks `conditionalCreate`.
 */

interface WorkspaceInfo {
  synthetic: boolean;
  workspaceId: string;
  slug: string;
  folder: string;
  token: string;
  baseNotes?: string[];
}

/** Console actions the dev-slot control-plane bridge answers from the synthetic workspace. */
const BRIDGE_ACTIONS = new Set([
  "listFiles",
  "readNote",
  "readNotes",
  "writeNote",
  "moveEntry",
  "copyEntry",
  "duplicateEntry",
  "trashEntry",
  "restoreTrashEntry",
  "archiveEntry",
  "notePaths",
  "mintConsoleGrant",
  "listMyWorkspaces",
]);

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; value: unknown }> {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  let value: unknown = null;
  try {
    value = await response.json();
  } catch {
    value = null;
  }
  return { ok: response.ok, status: response.status, value };
}

function errorData(value: unknown): { code: string; message: string } {
  if (value !== null && typeof value === "object") {
    const record = value as { code?: unknown; message?: unknown };
    if (typeof record.code === "string") {
      return { code: record.code, message: typeof record.message === "string" ? record.message : "The synthetic workspace refused." };
    }
  }
  return { code: "UNKNOWN", message: "The synthetic workspace refused." };
}

/**
 * Convex transport stand-in: the synthetic workspace's own actions go to the dev-slot action
 * bridge; the few other control-plane calls the hooks make on mount answer empty.
 */
function workspaceClient(info: WorkspaceInfo): ConvexReactClient {
  const call = async (name: string, args: unknown) => {
    const answer = await postJson("/__dev/workspace/action", { name, args: args ?? {} });
    if (!answer.ok) throw new ConvexError(errorData(answer.value));
    return answer.value;
  };
  return {
    action: async (ref: FunctionReference<"action">, args: unknown) => {
      const name = getFunctionName(ref).split(":").at(-1) ?? "";
      if (BRIDGE_ACTIONS.has(name)) return await call(name, args);
      if (name === "list") return [];
      if (name === "searchContext") return { hits: [], indexMissing: false, indexIncomplete: false, reducedRecall: false, reducedRecallNotes: [] };
      return null;
    },
    query: async (ref: FunctionReference<"query">, args: unknown) => {
      const name = getFunctionName(ref).split(":").at(-1) ?? "";
      if (name === "listMyWorkspaces") {
        return [{ workspaceId: info.workspaceId, slug: info.slug, name: "Ada (synthetic)", kind: "personal", role: "owner", ...(args as object) }];
      }
      return null;
    },
    watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined }),
    mutation: async () => null,
  } as unknown as ConvexReactClient;
}

export function WorkspaceFixture({ note }: { note?: string | undefined }) {
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/__dev/workspace", { headers: { accept: "application/json" } });
        if (!response.ok) throw new Error(`/__dev/workspace answered ${response.status}`);
        const value = (await response.json()) as Partial<WorkspaceInfo> | null;
        if (
          value === null ||
          value.synthetic !== true ||
          typeof value.workspaceId !== "string" ||
          typeof value.slug !== "string" ||
          typeof value.folder !== "string"
        ) {
          throw new Error("/__dev/workspace did not name a synthetic workspace");
        }
        if (!cancelled) setInfo(value as WorkspaceInfo);
      } catch (error) {
        if (!cancelled) setProblem(error instanceof Error ? error.message : "the dev-slot workspace API is not available");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  if (problem !== null) {
    return (
      <View style={styles.problem} testID="workspace-fixture-problem">
        <Text>{`This fixture runs only in a dev slot. ${problem}`}</Text>
      </View>
    );
  }
  if (info === null) {
    return (
      <View style={styles.problem} testID="workspace-fixture-loading">
        <Text>Opening the synthetic dev-slot workspace…</Text>
      </View>
    );
  }
  return <WorkspaceSession info={info} note={note} />;
}

function WorkspaceSession({ info, note }: { info: WorkspaceInfo; note?: string | undefined }) {
  const client = useMemo(() => workspaceClient(info), [info]);
  return (
    <ConvexProvider client={client}>
      <ConsoleGrantSessionContext.Provider value={`devslot-${info.workspaceId}`}>
        <WorkspaceScreen info={info} note={note} />
      </ConsoleGrantSessionContext.Provider>
    </ConvexProvider>
  );
}

function WorkspaceScreen({ info, note }: { info: WorkspaceInfo; note?: string | undefined }) {
  const colors = useColors();
  const compact = useWindowDimensions().width < 700;
  const fieldFont = useFieldFont(pointerType.ui);
  const files = useFileBrowser({
    workspaceId: info.workspaceId as Id<"workspaces">,
    canEdit: true,
    isOwner: true,
    tier: "private",
    slug: info.slug,
    conditionalWrite: true,
    destinations: [],
  });
  const chip = saveChip({ editor: files.editor, now: Date.now() });
  const statusText = chip?.text ?? "";
  const [menu, setMenu] = useState(false);
  const [openPath, setOpenPath] = useState("");
  const [renameTo, setRenameTo] = useState("");
  const [absent, setAbsent] = useState<string | null>(null);
  const restored = useRef(false);
  const selected = files.selectedPath;

  // Reopen the note this window was on after a reload (or `&note=`), once the context is ready.
  useEffect(() => {
    if (restored.current || files.contextId !== info.workspaceId) return;
    restored.current = true;
    let wanted: string | null = note ?? null;
    if (wanted === null || wanted === "") {
      try {
        wanted = sessionStorage.getItem(`devslot.note:${info.slug}`);
      } catch {
        wanted = null;
      }
    }
    if (wanted !== null && wanted !== "") {
      setOpenPath(wanted);
      files.select(wanted);
    }
  }, [files, info.slug, info.workspaceId, note]);

  useEffect(() => {
    if (files.selectedPath === null) return;
    try {
      sessionStorage.setItem(`devslot.note:${info.slug}`, files.selectedPath);
    } catch {
      // Session storage is a convenience for reload only.
    }
  }, [files.selectedPath, info.slug]);

  useEffect(() => {
    if (files.editor.path !== null) setRenameTo(baseName(files.editor.path));
  }, [files.editor.path]);

  useEffect(() => {
    (globalThis as { __devslotFixture?: unknown }).__devslotFixture = { info, files, statusText };
  });

  const folderListing = files.listings[info.folder];
  const notes = (folderListing?.entries ?? []).filter((entry) => entry.kind === "file");

  const open = (path: string) => {
    if (path === "") return;
    files.select(path);
    setOpenPath(path);
  };

  const probeAbsentOnly = async (capability: boolean) => {
    const path = `${info.folder}/absent-only-${capability ? "allowed" : "refused"}.md`;
    const answer = await postJson("/__dev/workspace/absent-only", {
      path,
      text: `# Absent only\n\nsynthetic ${capability ? "capable" : "refused"} store\n`,
      capability,
    });
    const value = answer.value as { refused?: boolean; code?: string; error?: string; refusal?: { marker?: string; message?: string } } | null;
    const line = value?.refused === true
      ? `refused:${value.code ?? value.error ?? "refused"} ${value.refusal?.marker ?? ""} ${value.refusal?.message ?? ""}`.trim()
      : `${answer.status} ${value?.error ?? (value ? "written" : "no answer")}`;
    setAbsent(line);
    if (capability) void files.ensureListing(info.folder, true);
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.noteSheet }]} testID="workspace-fixture">
      <View style={[styles.bar, { borderBottomColor: colors.line }]}>
        <Text style={[styles.title, { color: colors.text }]} testID="workspace-title">{`Synthetic workspace · @${info.slug}`}</Text>
        <View style={styles.actions}>
          <Pressable
            testID="explorer-new"
            role="button"
            accessibilityLabel="New"
            onPress={() => setMenu((shown) => !shown)}
            style={[styles.button, { borderColor: colors.line }]}
          >
            <Text style={{ color: colors.text }}>New</Text>
          </Pressable>
          {menu ? (
            <Pressable
              testID="explorer-new-note"
              role="button"
              accessibilityLabel="New note"
              onPress={() => {
                setMenu(false);
                files.createUntitled(info.folder, "note");
              }}
              style={[styles.button, { borderColor: colors.line }]}
            >
              <Text style={{ color: colors.text }}>New note</Text>
            </Pressable>
          ) : null}
          <Pressable testID="save-now" role="button" accessibilityLabel="Save" onPress={() => files.save()} style={[styles.button, { borderColor: colors.line }]}>
            <Text style={{ color: colors.text }}>Save</Text>
          </Pressable>
          {Platform.OS === "web" ? (
            <Pressable
              testID="reload-page"
              role="button"
              accessibilityLabel="Reload page"
              onPress={() => window.location.reload()}
              style={[styles.button, { borderColor: colors.line }]}
            >
              <Text style={{ color: colors.text }}>Reload</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.statusRow}>
          <SaveMark editor={files.editor} />
          <View testID="status-save" {...({ "data-status": files.editor.status, "data-path": files.editor.path ?? "" } as object)}>
            <Text style={[styles.status, { color: colors.text }]}>{statusText}</Text>
          </View>
          <Text style={[styles.path, { color: colors.text }]} testID="open-note-path">{files.editor.path ?? "No note open"}</Text>
        </View>
        {files.notice !== null ? (
          <Text testID="workspace-notice" style={[styles.notice, { color: colors.critText }]}>{files.notice}</Text>
        ) : null}
      </View>
      <View style={[styles.body, compact ? styles.bodyCompact : styles.bodyWide]}>
        <ScrollView style={[styles.side, compact ? styles.sideCompact : styles.sideWide, { borderColor: colors.line }]} contentContainerStyle={styles.sideContent}>
          <View style={styles.field}>
            <TextInput
              testID="open-path-input"
              value={openPath}
              onChangeText={setOpenPath}
              placeholder="notes/example.md"
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { borderColor: colors.line, color: colors.text }, fieldFont]}
            />
            <Pressable testID="open-path-go" role="button" accessibilityLabel="Open path" onPress={() => open(openPath.trim())} style={[styles.button, { borderColor: colors.line }]}>
              <Text style={{ color: colors.text }}>Open</Text>
            </Pressable>
          </View>
          {files.editor.path !== null ? (
            <View style={styles.field}>
              <TextInput
                testID="rename-input"
                value={renameTo}
                onChangeText={setRenameTo}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, { borderColor: colors.line, color: colors.text }, fieldFont]}
              />
              <Pressable
                testID="rename-go"
                role="button"
                accessibilityLabel="Rename"
                onPress={() => {
                  if (files.editor.path !== null && renameTo.trim() !== "") files.rename(files.editor.path, renameTo.trim());
                }}
                style={[styles.button, { borderColor: colors.line }]}
              >
                <Text style={{ color: colors.text }}>Rename</Text>
              </Pressable>
            </View>
          ) : null}
          <Text style={[styles.folder, { color: colors.text }]}>{`/${info.folder}`}</Text>
          {notes.map((entry) => (
            <Pressable
              key={entry.path}
              testID={`note-row-${entry.path}`}
              role="button"
              accessibilityLabel={entry.path}
              onPress={() => open(entry.path)}
              style={[styles.row, selected === entry.path ? { backgroundColor: colors.line } : null]}
            >
              <Text style={{ color: colors.text }}>{entry.name}</Text>
            </Pressable>
          ))}
          {notes.length === 0 ? <Text style={styles.hint}>No notes in this folder yet.</Text> : null}
          <Pressable
            testID="absent-only-refuse"
            role="button"
            accessibilityLabel="Probe absent-only refusal"
            onPress={() => void probeAbsentOnly(false)}
            style={[styles.button, { borderColor: colors.line }]}
          >
            <Text style={{ color: colors.text }}>Probe absent-only refusal</Text>
          </Pressable>
          <Pressable
            testID="absent-only-allow"
            role="button"
            accessibilityLabel="Probe absent-only create"
            onPress={() => void probeAbsentOnly(true)}
            style={[styles.button, { borderColor: colors.line }]}
          >
            <Text style={{ color: colors.text }}>Probe absent-only create</Text>
          </Pressable>
          <View testID="absent-only-result">
            <Text style={styles.hint}>{absent ?? ""}</Text>
          </View>
        </ScrollView>
        <View style={styles.editorRegion}>
          {files.conflict !== null && files.conflict.path === selected ? (
            <ConflictResolver review={files.conflict} onKeepTheirs={files.useTheirs} onResolveWith={files.resolveWith} />
          ) : files.editor.path !== null ? (
            <NoteEditor
              state={files.editor}
              canEdit={files.canEdit}
              visibility={files.editor.readOnly ? undefined : "private"}
              say={files.say}
              commenter="ada"
              notePaths={files.linkPaths}
              onOpenNote={(path) => void files.select(path)}
              onLoadImage={files.loadImage}
              onStoreImage={files.storeImage}
              onImageProblem={files.say}
              onChange={files.setDraft}
              onSave={files.save}
              onDiscard={files.discard}
              onUseTheirs={files.useTheirs}
              onKeepMine={files.keepMine}
            />
          ) : (
            <View style={styles.empty} testID="workspace-empty">
              <Text style={{ color: colors.text }}>Choose a note or make a new one.</Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0 },
  problem: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  bar: { paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, gap: 6 },
  title: { fontWeight: "600" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  statusRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  status: { fontWeight: "600" },
  path: { opacity: 0.7 },
  notice: {},
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 },
  body: { flex: 1, minHeight: 0 },
  bodyWide: { flexDirection: "row" },
  bodyCompact: { flexDirection: "column" },
  side: { borderRightWidth: 1 },
  sideWide: { width: 280 },
  sideCompact: { maxHeight: 180, borderRightWidth: 0, borderBottomWidth: 1 },
  sideContent: { padding: 10, gap: 8 },
  field: { flexDirection: "row", gap: 6, alignItems: "center" },
  input: { flex: 1, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, fontSize: pointerType.ui },
  folder: { fontWeight: "600", marginTop: 6 },
  row: { paddingVertical: 4, paddingHorizontal: 4, borderRadius: 4 },
  hint: { opacity: 0.7, fontSize: pointerType.meta },
  editorRegion: { flex: 1, minHeight: 0 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
});
