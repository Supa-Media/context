import { useRef, useCallback, useEffect } from "react";
import { editorReducer } from "@app/console/files/editor";

// Never switch documents while the current revision is pending or rejected.
export function useWrites(ws, request, setSelected, say, guard, api) {
  const current = useRef(null);
  const timer = useRef(null);
  const send = useCallback(
    (command) => request("execute", { id: ws.id, command }),
    [request, ws.id],
  );
  const dispatch = useCallback(
    (action) =>
      setSelected((s) => ({ ...s, editor: editorReducer(s.editor, action) })),
    [setSelected],
  );
  const attach = useCallback((note) => {
    current.current = note
      ? {
          id: note.noteId,
          expected: Number(note.etag.split("-").pop()),
          draft: note.text,
          saved: note.text,
          pending: null,
        }
      : null;
  }, []);
  const save = useCallback(() => {
    const note = current.current;
    if (!ws.editable || !note) return Promise.resolve(true);
    clearTimeout(timer.current);
    if (note.pending) return note.pending;
    if (note.saved === note.draft) return Promise.resolve(true);
    // Navigation and manual save join the same write, including edits typed
    // during the request. Each new revision uses the last acknowledged version.
    note.pending = (async () => {
      try {
        while (note.saved !== note.draft) {
          const text = note.draft;
          dispatch({ type: "saveStarted" });
          const result = await send({
            op: "save",
            id: note.id,
            expected: note.expected,
            markdown: text,
          });
          note.expected = result.version;
          note.saved = text;
          api.remember(result);
          dispatch({
            type: "saveSucceeded",
            text,
            etag: note.id + "-" + result.version,
            conflictCheck: "conditional",
          });
        }
        guard.current = false;
        say("Saved on this device");
        return true;
      } catch (e) {
        guard.current = note.draft !== note.saved;
        const message =
          e.status === 409
            ? "This note changed elsewhere. Copy your draft before reloading."
            : "Save failed. Check the note and try again.";
        say(message);
        dispatch({ type: "saveFailed", error: { code: "LOCAL", message } });
        return false;
      } finally {
        note.pending = null;
        clearTimeout(timer.current);
      }
    })();
    return note.pending;
  }, [ws.editable, send, say, guard, dispatch, api]);
  const setDraft = useCallback(
    (text) => {
      const note = current.current;
      if (!ws.editable || !note || text === note.draft) return;
      note.draft = text;
      guard.current = !!note.pending || text !== note.saved;
      dispatch({ type: "edited", text });
      clearTimeout(timer.current);
      say(guard.current ? "Saving…" : "");
      if (guard.current && !note.pending) {
        // A system logout may end a native window without beforeunload.
        if (window.location.protocol === "app:") void save();
        else timer.current = setTimeout(save, 300);
      }
    },
    [save, guard, dispatch, say, ws],
  );
  useEffect(() => {
    window.flushLocalNote = save;
    const check = (e) => {
      if (guard.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const flush = () => {
      if (guard.current) void save();
    };
    window.addEventListener("blur", flush);
    window.addEventListener("beforeunload", check);
    return () => {
      delete window.flushLocalNote;
      window.removeEventListener("blur", flush);
      window.removeEventListener("beforeunload", check);
      clearTimeout(timer.current);
    };
  }, [guard, save]);
  const versionFor = (node) =>
    current.current?.id === node.id ? current.current.expected : node.version;
  return { attach, setDraft, save, send, versionFor };
}
