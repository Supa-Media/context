/** Local-only verification: real hooks and editor; fake identity/Convex transport. */
import { EditorView } from "@codemirror/view";
import { useEffect, useMemo } from "react";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { useFileBrowser } from "../../console/files/useFileBrowser";
import { followOrMake, useLinkedNote } from "../../console/files/useLinkedNote";
import { legacyDraftFor } from "../../console/collaboration/legacyDraft";
import { useNoteRoom } from "../../console/presence/useNoteRoom";
import { isUnsaved } from "../../console/files/editor";
import { useUnsavedGuard } from "../../console/files/useUnsavedGuard";
import { useNoteUx } from "../../console/files/useNoteUx";
import { NoteEditor } from "../../console/files/NoteEditor";
import { PresencePile } from "../../console/presence/PresencePile";
import { ConsoleGrantSessionContext } from "../../agent/useConsoleGrant";

type FixtureWindow = Window & {
  fixture?: { noteUx?: boolean; linkUsable?: boolean; files: unknown; presence: unknown; editorText: () => string | null };
};

export function CollaborationFixture({ user = "ana", note = "1-projects/verify.md" }: { user?: string; note?: string }) {
  const client = useMemo(() => ({
    action: async (ref: FunctionReference<"action">, args: unknown) => {
      const name = getFunctionName(ref).split(":").at(-1);
      const response = await fetch("http://127.0.0.1:8699/__fixture/action", {
        method: "POST", headers: { "content-type": "application/json", "x-fixture-user": user },
        body: JSON.stringify({ name, args: name === "moveEntry" ? { ...(args as object), renameOk: new URLSearchParams(window.location.search).get("rename") === "ok" } : args }),
      });
      const value = await response.json();
      if (!response.ok) throw new ConvexError(value);
      return value;
    },
    // The switch under test, read from the address so one build serves both arms.
    watchQuery: (ref: FunctionReference<"query">) => ({ onUpdate: () => () => {}, localQueryResult: () =>
      getFunctionName(ref).endsWith("featureFlags:myFlags")
        ? (new URLSearchParams(window.location.search).get("web") === "on" ? ["notes.editor-ux-web"] : [])
        : undefined }),
    mutation: () => { throw new Error("Unexpected fixture mutation"); },
  }) as unknown as ConvexReactClient, [user]);
  return <ConvexProvider client={client}>
    <ConsoleGrantSessionContext.Provider value={`fixture-${user}`}>
      <Session user={user} note={note} />
    </ConsoleGrantSessionContext.Provider>
  </ConvexProvider>;
}

function Session({ user, note }: { user: string; note: string }) {
  const files = useFileBrowser({ workspaceId: "ws_local_verify", canEdit: user !== "reader", tier: "team", conditionalWrite: true });
  const { presence } = useNoteRoom({
    workspaceId: "ws_local_verify", endpoint: "http://127.0.0.1:8699/mcp",
    notePath: files.editor.path, conflicted: files.editor.status === "conflict",
    unsaved: isUnsaved(files.editor),
    textForSeed: () => files.editor.draft,
    // As `BrowseScreen` passes them.
    etagForSeed: () => files.editor.etag,
    renamed: files.renamed,
    legacyDraft: () => legacyDraftFor(files.editor),
    onExternalWrite: files.onExternalWrite, onSaved: files.onSaved,
    durable:
      files.editor.path?.endsWith(".md") === true &&
      !files.editor.path.endsWith(".excalidraw.md") &&
      files.editor.encrypted !== true &&
      files.editor.etag?.startsWith("c2.") === true,
    canEdit: user !== "reader",
    scope: "team",
    onCollaborationOwned: files.setCollaborationOwned,
    onCollaborationText: files.setCollaborationDraft,
    onCollaborationState: files.setCollaborationState,
  });
  useEffect(() => { files.select(note); }, []);
  // As `ConsoleFrame` has it: closing the tab sends what autosave is holding.
  useUnsavedGuard({ editor: files.editor, flush: files.flushAutosave });
  const noteUx = useNoteUx();
  const linked = useLinkedNote({ files, from: files.editor.path, allowed: files.canEdit && !files.editor.readOnly });
  const follow = (path: string) => { files.select(path); };
  useEffect(() => {
    (window as FixtureWindow).fixture = {
      files,
      presence,
      linkUsable: linked.press !== undefined,
      noteUx,
      editorText: () => {
        const dom = document.querySelector(".cm-editor");
        return dom ? EditorView.findFromDOM(dom as HTMLElement)?.state.doc.toString() ?? null : null;
      },
    };
  });
  return <div style={{padding:24,height:"100vh",background:"var(--lp-bg)",color:"var(--lp-content)"}}>
    <h2>Local collaboration verification: {user}</h2>
    <p data-testid="state">{JSON.stringify({path:files.editor.path,status:files.editor.status,collaboration:presence.collaboration?.status,pending:presence.collaboration?.pending,phase:presence.phase,settled:presence.settled,saver:presence.canWrite,members:presence.members.map(m=>m.name)})}</p>
    <button onClick={()=>files.select("1-projects/verify.md")}>Existing note</button>
    <button onClick={()=>files.select("1-projects/empty.md")}>Empty note</button>
    <button onClick={()=>files.select("1-projects/second.md")}>Second note</button>
    <button data-testid="new-note" onClick={()=>files.createUntitled(new URLSearchParams(window.location.search).get("folder") ?? "1-projects", "note")}>New note</button>
    <button onClick={()=>files.save()}>Save</button>
    <p>{files.notice}</p>
    {/* The console draws this on the breadcrumb row, which this page has none of. */}
    <PresencePile presence={presence} compact={false} />
    {files.editor.path !== null && <NoteEditor
      state={files.editor}
      canEdit={user !== "reader"}
      presence={presence}
      onChange={files.setDraft}
      onSave={files.save}
      onDiscard={files.discard}
      onUseTheirs={files.useTheirs}
      onKeepMine={files.keepMine}
      onTitleCaret={files.setTitleCaret}
      titleNote={files.titleEdit?.path === files.editor.path ? files.titleEdit.note : null}
      titleFocus={files.titleFocus}
      onOpenLink={followOrMake(follow, linked.press, files)}
      onMissingNote={linked.press === undefined ? undefined : (target, at) => linked.press?.(target, undefined, at)}
      notePathsWhole={files.notePathsIndexed === true}
      onOpenNote={(path) => { void files.select(path); }}
      onLoadImage={files.loadImage}
      onStoreImage={files.storeImage}
      onImageProblem={files.say}
      onReadFormResponses={files.readFormResponses}
      onSubmitForm={files.submitForm}
      onVoteForm={files.voteForm}
      onUpdateFormResponse={files.updateFormResponse}
      onRetractFormResponse={files.retractFormResponse}
      notePaths={files.linkPaths}
    />}
  </div>;
}
