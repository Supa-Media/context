/** Live access only. No cloud file paths, persistent drafts or sync queue. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import type { Id } from "@context/convex/_generated/dataModel";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { EmptyState } from "../../design/components/EmptyState";
import { ListGroup, ListRow } from "../../design/components/ListRow";
import { Text } from "../../design/components/Text";
import { FlowButton, FlowField, FlowFoot, FlowNote, FlowPage } from "../../flow/Flow";
import { DeviceEditor, type Draft } from "./DeviceEditor";
import { deviceSource, type DeviceAnswer, type DeviceCommand } from "./deviceSource";

interface Workspace {
  id: string;
  displayName: string;
  slug: string;
}
interface Props {
  endpoint: string;
  workspaces: readonly Workspace[];
  onBack: () => void;
}

export function DeviceNotes({ endpoint, workspaces, onBack }: Props) {
  const [selected, select] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  // A hidden editor keeps only its in-memory draft. Pause reads and refresh
  // the authorization before showing it again.
  useFocusEffect(
    useCallback(() => {
      const update = () => setVisible(typeof document === "undefined" ? AppState.currentState === "active" : document.visibilityState !== "hidden");
      update();
      const sub = AppState.addEventListener("change", update);
      if (typeof document !== "undefined") document.addEventListener("visibilitychange", update);
      return () => {
        sub.remove();
        if (typeof document !== "undefined") document.removeEventListener("visibilitychange", update);
        setVisible(false);
      };
    }, []),
  );
  const workspace = workspaces.find((item) => item.id === selected);
  if (workspace) {
    return <Connected visible={visible} key={workspace.id} workspace={workspace} endpoint={endpoint} onBack={() => select(null)} />;
  }
  return (
    <FlowPage title="Notes from computers" bar={{ back: { label: "Shared with me", onPress: onBack } }}>
      <ListGroup title="Workspaces">
        {workspaces.map((item) => (
          <ListRow key={item.id} title={isolateForDisplay(item.displayName)} sub={`@${item.slug}`} onPress={() => select(item.id)} testID="device-workspace" />
        ))}
      </ListGroup>
      {workspaces.length === 0 ? <FlowNote>No shared workspaces available.</FlowNote> : null}
    </FlowPage>
  );
}

function Connected({ workspace, endpoint, onBack, visible }: { visible: boolean; workspace: Workspace; endpoint: string; onBack: () => void }) {
  const mint = useConsoleGrant();
  const current = useRef(mint);
  current.current = mint;
  const scope = mint.socketScope;
  const [initialScope] = useState(scope);
  const source = useMemo(
    () =>
      deviceSource(endpoint, workspace.id, async (refresh) => {
        if (!scope || scope !== current.current.socketScope) throw new Error("Account changed");
        return (await current.current({ workspaceId: workspace.id as Id<"workspaces"> }, refresh)).accessToken;
      }),
    [endpoint, workspace.id, scope],
  );
  if (scope !== initialScope) {
    return (
      <FlowPage title="Access ended" bar={{ back: { label: "Workspaces", onPress: onBack } }}>
        <FlowNote>Your account changed. Choose a workspace again.</FlowNote>
      </FlowPage>
    );
  }
  return <Reader visible={visible} source={source} workspace={workspace} onBack={onBack} />;
}

type Source = ReturnType<typeof deviceSource>;
type Page = { editable: boolean; shareId: string; command: DeviceCommand };
const REFRESH_MS = 10000;
const TIMEOUT_MS = 8000;

function Reader({ source, workspace, onBack, visible }: { visible: boolean; source: Source; workspace: Workspace; onBack: () => void }) {
  const [ended, setEnded] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [notice, setNotice] = useState("");
  const [trail, setTrail] = useState<Page[]>([]);
  const page = trail[trail.length - 1];
  const [attempt, retry] = useState(0);
  const [loaded, setLoaded] = useState<{
    source: Source;
    page: Page | undefined;
    answer: DeviceAnswer;
    attempt: number;
  }>();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const shown = loaded?.source === source && loaded.page === page && loaded.attempt === attempt ? loaded.answer : undefined;

  useEffect(() => {
    if (!visible) {
      setEnded(false);
      setLoaded(undefined);
      return;
    }
    if (ended) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let stop: ReturnType<typeof setTimeout>;
    let flight: AbortController;
    const refresh = async () => {
      const request = new AbortController();
      flight = request;
      stop = setTimeout(() => {
        request.abort();
        if (live) setLoaded({ source, page, attempt, answer: { kind: "offline" } });
      }, TIMEOUT_MS);
      const answer = page ? await source.read(page.shareId, page.command, request.signal) : await source.list(request.signal);
      clearTimeout(stop);
      if (!live || request.signal.aborted) return;
      if (answer.kind === "denied" || answer.kind === "missing") setDraft(undefined);
      setLoaded({ source, page, answer, attempt });
      // Re-check authorization and read fresh contents with one flight at a time.
      if (answer.kind === "entries" || answer.kind === "note" || answer.kind === "shares") timer = setTimeout(refresh, REFRESH_MS);
    };
    void refresh();
    return () => {
      live = false;
      flight.abort();
      clearTimeout(timer);
      clearTimeout(stop);
    };
  }, [source, page, attempt, visible, ended]);

  const move = (next?: Page) => {
    setEnded(false);
    setNotice("");
    setLimit(50);
    setQuery("");
    setLoaded(undefined);
    setTrail((prev) => (next ? [...prev, next] : prev.slice(0, -1)));
  };
  const search = () => {
    if (page && query.trim()) move({ ...page, command: { op: "query", text: query.trim() } });
  };
  if (draft && page?.editable) {
    return (
      <DeviceEditor
        base={draft}
        latest={shown}
        source={source}
        shareId={page.shareId}
        visible={visible}
        recheck={() => retry((n) => n + 1)}
        finish={(answer) => {
          setDraft(undefined);
          if (answer?.kind === "denied" || answer?.kind === "missing") {
            setEnded(true);
            setLoaded({ source, page, answer, attempt });
            return;
          }
          if (answer?.kind === "written") {
            if (draft.op === "delete") move();
            setNotice(draft.op === "delete" ? "Deleted" : "Saved");
            retry((n) => n + 1);
          }
        }}
      />
    );
  }
  if (!visible) return null;
  const back = page
    ? {
        label: trail.length === 1 ? "Computers" : "Back",
        onPress: () => move(),
      }
    : { label: "Workspaces", onPress: onBack };
  const title = shown?.kind === "note" ? shown.entry.name : page?.command.op === "query" ? "Search results" : workspace.displayName;
  return (
    <FlowPage title={isolateForDisplay(title)} bar={{ back }}>
      {notice && (shown?.kind === "entries" || shown?.kind === "note") ? <FlowNote>{notice}</FlowNote> : null}
      {!shown ? <FlowNote>Connecting…</FlowNote> : null}
      {shown?.kind === "shares" ? (
        shown.shares.length === 0 ? (
          <EmptyState
            icon="laptop"
            headline="No shared computers online"
            detail="The owner needs to share with you and keep their computer awake, online, and running Context."
            action={{
              label: "Check again",
              onPress: () => retry((n) => n + 1),
            }}
          />
        ) : (
          <ListGroup>
            {shown.shares.map((shareId, index) => (
              <ListRow
                key={shareId}
                title={shown.shares.length === 1 ? "Shared notes" : `Shared notes ${index + 1}`}
                icon="laptop"
                sub={shown.editable?.includes(shareId) ? "Can edit" : "Read only"}
                onPress={() =>
                  move({
                    shareId,
                    editable: shown.editable?.includes(shareId) === true,
                    command: { op: "list" },
                  })
                }
                testID="device-share"
              />
            ))}
          </ListGroup>
        )
      ) : null}
      {shown?.kind === "entries" && page ? (
        <>
          {page.command.op === "list" && !page.command.parent ? (
            <FlowField
              label="Search shared notes"
              value={query}
              autoComplete="off"
              autoCorrect={false}
              onChangeText={setQuery}
              returnKeyType="search"
              onSubmitEditing={search}
              maxLength={256}
              trailing={<FlowButton label="Search" disabled={!query.trim()} onPress={search} />}
            />
          ) : null}
          {page.editable && page.command.op === "list" && page.command.parent ? (
            <ListGroup>
              {(["note", "folder"] as const).map((kind) => (
                <ListRow
                  key={kind}
                  title={kind === "note" ? "New note" : "New folder"}
                  testID={"device-new-" + kind}
                  onPress={() => {
                    if (page.command.op === "list" && page.command.parent)
                      setDraft({
                        op: "create",
                        parent: page.command.parent,
                        kind,
                      });
                  }}
                />
              ))}
            </ListGroup>
          ) : null}
          <ListGroup title={page.editable ? undefined : "Read only"}>
            {shown.entries.slice(0, limit).map((item) => (
              <ListRow
                key={item.id}
                title={isolateForDisplay(item.name)}
                sub={page.command.op === "query" ? isolateForDisplay(item.path) : undefined}
                icon={item.kind === "folder" ? "folder" : "file"}
                testID="device-item"
                onPress={() =>
                  move({
                    ...page,
                    command: item.kind === "folder" ? { op: "list", parent: item.id } : { op: "read", id: item.id },
                  })
                }
              />
            ))}
          </ListGroup>
          {!shown.entries.length ? <FlowNote>{page.command.op === "query" ? "No matches." : "Nothing shared here yet."}</FlowNote> : null}
          {shown.entries.length > limit ? <FlowFoot><FlowButton label="Show more" onPress={() => setLimit((n) => n + 50)} /></FlowFoot> : null}
        </>
      ) : null}
      {shown?.kind === "note" ? (
        <>
          <FlowNote>
            {page?.editable && shown.entry.version ? "" : "Read only · "}
            {isolateForDisplay(shown.entry.path)}
          </FlowNote>
          {page?.editable && shown.entry.version ? (
            <ListGroup>
              <ListRow title="Edit note" testID="device-edit" onPress={() => setDraft({ ...shown, op: "save" })} />
              {shown.entry.parent ? (
                <>
                  <ListRow title="Move or rename" testID="device-move" onPress={() => setDraft({ ...shown, op: "move" })} />
                  <ListRow title="Delete note" testID="device-delete" onPress={() => setDraft({ ...shown, op: "delete" })} />
                </>
              ) : null}
            </ListGroup>
          ) : null}
          {/* Plain text never fetches external images or follows untrusted markup. */}
          <Text selectable>{shown.markdown}</Text>
        </>
      ) : null}
      {shown && (shown.kind === "denied" || shown.kind === "missing" || shown.kind === "offline" || shown.kind === "failed") ? (
        <EmptyState
          icon="laptop"
          headline={
            shown.kind === "denied"
              ? "Access ended"
              : shown.kind === "missing"
                ? "Item unavailable"
                : shown.kind === "offline"
                  ? "Can’t reach the computer"
                  : "Couldn’t load shared notes"
          }
          detail={shown.kind === "offline" ? "Check your connection. The other computer must be awake and online with Context open." : undefined}
          action={{
            label: "Try again",
            onPress: () => { setEnded(false); retry((n) => n + 1); },
            testID: "device-retry",
          }}
        />
      ) : null}
    </FlowPage>
  );
}
