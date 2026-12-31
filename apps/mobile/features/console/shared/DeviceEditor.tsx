import { useEffect, useRef, useState } from "react";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { ListGroup, ListRow } from "../../design/components/ListRow";
import { Text } from "../../design/components/Text";
import { FlowButton, FlowField, FlowFoot, FlowNote, FlowPage } from "../../flow/Flow";
import { ensureMarkdown } from "../files/paths";
import { useKeepDraft } from "../orgApp/useKeepDraft";
import type { DeviceAnswer, DeviceChange, Entry, deviceSource } from "./deviceSource";

type Source = ReturnType<typeof deviceSource>;
export type Draft = { op: "create"; parent: string; kind: "note" | "folder" } | { op: "save" | "move" | "delete"; entry: Entry; markdown: string };

interface Props {
  source: Source;
  shareId: string;
  base: Draft;
  latest?: DeviceAnswer;
  visible: boolean;
  recheck: () => void;
  finish: (answer?: DeviceAnswer) => void;
}

// The original version stays pinned while authorization and live content refresh.
// Only an explicit press can write. A failed or interrupted request never queues.
export function DeviceEditor({ source, shareId, base, latest, visible, recheck, finish }: Props) {
  const original = base.op === "create" ? undefined : base.entry;
  const [name, setName] = useState(original?.name ?? "");
  const [markdown, setMarkdown] = useState(base.op === "create" ? "" : base.markdown);
  const [destination, setDestination] = useState<Entry>();
  const [choosing, choose] = useState(false);
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [problem, setProblem] = useState<DeviceAnswer["kind"]>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  const dirty = base.op === "create" ? !!(name || markdown) : name !== base.entry.name || markdown !== base.markdown || !!destination;
  useKeepDraft(dirty || busy);

  const live = latest?.kind === "note" ? latest : undefined;
  const changed = !!live && original?.version !== live.entry.version;
  const online = base.op === "create" ? latest?.kind === "entries" : !!live;
  const writing = base.op === "save" || (base.op === "create" && base.kind === "note");
  const filename = base.op === "create" && base.kind === "folder" ? name.trim() : ensureMarkdown(name);
  const title = base.op === "create" ? (writing ? "New note" : "New folder") : isolateForDisplay(base.entry.name);

  function command(): DeviceChange | undefined {
    if (base.op === "create") {
      if (!name.trim()) return;
      const fields = { op: base.op, parent: base.parent, name: filename };
      return base.kind === "note" ? { ...fields, kind: "note", markdown } : { ...fields, kind: "folder" };
    }
    const { id, version: expected } = base.entry;
    if (!expected) return;
    switch (base.op) {
      case "save":
        return { op: "save", id, expected, markdown };
      case "move": {
        const parent = destination?.id ?? base.entry.parent;
        if (parent && name.trim()) return { op: "move", id, expected, parent, name: filename };
        return;
      }
      case "delete":
        return { op: "delete", id, expected };
    }
  }
  const payload = command();
  const blocked = !payload || !online || busy || changed || (base.op !== "delete" && !dirty);
  const submit = async () => {
    if (pending.current || blocked || !payload) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setProblem(undefined);
    const timer = setTimeout(() => {
      controller.abort();
      if (pending.current !== controller) return;
      pending.current = null;
      setBusy(false);
      setProblem("uncertain");
      recheck();
    }, 22000);
    const answer = await source.write(shareId, payload, controller.signal);
    clearTimeout(timer);
    if (pending.current !== controller) return;
    pending.current = null;
    setBusy(false);
    if (answer.kind === "written" || answer.kind === "denied" || answer.kind === "missing") return finish(answer);
    setProblem(answer.kind);
    if (answer.kind === "reauth" || answer.kind === "uncertain" || answer.kind === "conflict" || answer.kind === "offline") recheck();
  };
  if (!visible) return null;
  if (!latest) return <FlowPage title="Checking access…"><FlowNote>Connecting to the computer…</FlowNote></FlowPage>;
  // A sleeping host and a withdrawn share can both return 503. Keep the
  // unsent draft in memory but expose no content until access is proven.
  if (!online) {
    return (
      <FlowPage title="Can’t verify access">
        <FlowNote>Check your connection and make sure the computer is still sharing. Keep this page open to keep your draft.</FlowNote>
        <FlowFoot>
          {discard ? (
            <>
              <FlowButton label="Keep draft" onPress={() => setDiscard(false)} />
              <FlowButton label="Discard changes" tone="danger" onPress={() => finish()} />
            </>
          ) : (
            <>
              <FlowButton label="Back" disabled={busy} onPress={() => dirty ? setDiscard(true) : finish()} />
              <FlowButton label="Check again" testID="device-recheck" onPress={recheck} disabled={busy} />
            </>
          )}
        </FlowFoot>
      </FlowPage>
    );
  }
  if (choosing) {
    return (
      <Destination
        source={source}
        shareId={shareId}
        done={(item) => {
          if (item) setDestination(item);
          choose(false);
        }}
      />
    );
  }
  const cancel = () => (dirty ? setDiscard(true) : finish());
  const label = base.op === "delete" ? "Delete note" : base.op === "create" ? (writing ? "Create note" : "Create folder") : "Save";
  return (
    <FlowPage title={title} bar={{ back: { label: "Back", onPress: cancel, disabled: busy } }}>
      {base.op === "delete" ? (
        <FlowNote tone="warn">Delete “{isolateForDisplay(base.entry.path)}” from the shared computer? This can’t be undone.</FlowNote>
      ) : null}
      {base.op === "create" || base.op === "move" ? (
        <FlowField label="Name" testID="device-name" value={name} onChangeText={setName} autoCorrect={false} editable={!busy} />
      ) : null}
      {base.op === "move" ? (
        <ListRow
          title="Move to"
          sub={isolateForDisplay(destination?.path ?? base.entry.path.split("/").slice(0, -1).join("/"))}
          onPress={online && !busy ? () => choose(true) : undefined}
        />
      ) : null}
      {writing ? (
        <FlowField
          label="Markdown"
          multiline
          numberOfLines={12}
          testID="device-markdown"
          value={markdown}
          onChangeText={setMarkdown}
          autoCorrect={false}
          autoCapitalize="none"
          editable={!busy}
        />
      ) : null}
      {problem === "uncertain" ? <FlowNote tone="warn">The computer didn’t confirm the change. Check what’s saved before trying again.</FlowNote> : null}
      {problem === "reauth" && !changed ? <FlowNote>Access renewed. Review your changes and save again.</FlowNote> : null}
      {problem === "failed" ? <FlowNote tone="warn">Couldn’t save. Check the name and size, then try again.</FlowNote> : null}
      {problem === "conflict" && !changed && online ? <FlowNote tone="warn">Couldn’t save. Check the name and the latest version.</FlowNote> : null}
      {changed && live ? (
        <>
          <FlowNote tone="warn">This note changed. Copy any edits you want to keep before going back.</FlowNote>
          <FlowNote>Latest version</FlowNote>
          <Text selectable>{live.markdown}</Text>
        </>
      ) : null}
      {discard ? (
        <>
          <FlowNote tone="warn">Discard your unsaved changes?</FlowNote>
          <FlowFoot>
            <FlowButton label="Keep editing" onPress={() => setDiscard(false)} />
            <FlowButton label="Discard changes" tone="danger" onPress={() => finish()} />
          </FlowFoot>
        </>
      ) : (
        <FlowFoot>
          <FlowButton label="Cancel" disabled={busy} onPress={cancel} />
          <FlowButton
            testID="device-submit"
            label={busy ? "Saving…" : label}
            disabled={blocked}
            onPress={() => void submit()}
            {...(base.op === "delete" ? ({ tone: "danger" } as const) : ({ kind: "primary" } as const))}
          />
        </FlowFoot>
      )}
    </FlowPage>
  );
}

function Destination({ source, shareId, done }: { source: Source; shareId: string; done: (entry?: Entry) => void }) {
  const [trail, setTrail] = useState<Entry[]>([]);
  const [folders, setFolders] = useState<Entry[] | null>();
  const current = trail[trail.length - 1];
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let active = true;
    setFolders(undefined);
    void source.read(shareId, { op: "list", parent: current?.id }, controller.signal).then((result) => {
      clearTimeout(timer);
      if (active) setFolders(result.kind === "entries" ? result.entries.filter((entry) => entry.kind === "folder") : null);
    });
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, shareId, current]);
  return (
    <FlowPage
      title={current ? isolateForDisplay(current.name) : "Choose a folder"}
      bar={{
        back: {
          label: "Back",
          onPress: () => (current ? setTrail(trail.slice(0, -1)) : done()),
        },
      }}
    >
      {folders ? (
        <>
          <ListGroup>
            {folders.map((entry) => (
              <ListRow key={entry.id} title={isolateForDisplay(entry.name)} icon="folder" onPress={() => setTrail([...trail, entry])} />
            ))}
          </ListGroup>
          {current ? <FlowFoot><FlowButton label="Choose this folder" onPress={() => done(current)} /></FlowFoot> : null}
        </>
      ) : (
        <FlowNote>{folders === null ? "Couldn’t open this folder. Go back and try again." : "Connecting…"}</FlowNote>
      )}
    </FlowPage>
  );
}
