import { useRef, useCallback, useEffect } from "react";
import { editorReducer } from "@app/console/files/editor";

// Never switch documents while the current revision is pending or rejected.
export function useWrites(ws, request, setSelected, say, guard) {
  const current = useRef(null);
  const timer = useRef(null);
  const send = useCallback(
    (command) => request("execute", { id: ws.id, command }),
    [request, ws],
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
          saving: false,
        }
      : null;
  }, []);
  const save = useCallback(
    async function persist() {
      const note = current.current;
      if (!ws.editable || !note || note.saving) return;
      clearTimeout(timer.current);
      if (note.saved === note.draft) {
        guard.current = false;
        return;
      }
      note.saving = true;
      const text = note.draft;
      dispatch({ type: "saveStarted" });
      try {
        const result = await send({
          op: "save",
          id: note.id,
          expected: note.expected,
          markdown: text,
        });
        note.expected = result.version;
        note.saved = text;
        note.saving = false;
        dispatch({
          type: "saveSucceeded",
          text,
          etag: note.id + "-" + result.version,
          conflictCheck: "conditional",
        });
        guard.current = note.draft !== text;
        if (guard.current) await persist();
        else say("Saved on this device");
      } catch (e) {
        note.saving = false;
        const message =
          e.status === 409
            ? "Another tab saved first. Copy your draft before reloading."
            : "Save failed. Check the note and try again.";
        say(message);
        dispatch({ type: "saveFailed", error: { code: "LOCAL", message } });
      }
    },
    [ws, send, say, guard, dispatch],
  );
  const setDraft = useCallback(
    (text) => {
      const note = current.current;
      if (!ws.editable || !note || text === note.draft) return;
      note.draft = text;
      guard.current = note.saving || text !== note.saved;
      dispatch({ type: "edited", text });
      clearTimeout(timer.current);
      say(guard.current ? "Saving…" : "");
      if (guard.current) timer.current = setTimeout(save, 300);
    },
    [save, guard, dispatch, say, ws],
  );
  useEffect(() => {
    const check = (e) => {
      if (guard.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", check);
    return () => {
      window.removeEventListener("beforeunload", check);
      clearTimeout(timer.current);
    };
  }, [guard]);
  return { attach, setDraft, save, send };
}
