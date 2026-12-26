/** File waiting edits by account. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { checkOlderEdits, discardOlderEdit, lookAt, sendOlderEdit, type CheckedEdit, type OlderEditsIO } from "./actions";
import { discardQuestion, sendQuestion } from "./words";

const LOOK_AGAIN_MS = 30_000;
const NONE: readonly CheckedEdit[] = [];

export type OlderBusy = "sending" | "discarding" | null;

export interface OlderEditsView {
  rows: readonly CheckedEdit[];
  open: CheckedEdit | null;
  busy: OlderBusy;
  failed: "send" | "discard" | null;
  asking: "send" | "discard" | null;
  lost: boolean;
  openEdit: (id: string) => void;
  close: () => void;
  pressSend: () => void;
  pressDiscard: () => void;
  confirm: () => void;
  cancel: () => void;
  forgetLost: () => void;
}

export interface OlderEditsHost {
  io: OlderEditsIO | null;
  online: boolean;
  onSent: (path: string | null, touched: readonly string[]) => void;
  onLost: () => void;
}

export function useOlderEditsState({ io, online, onSent, onLost }: OlderEditsHost): OlderEditsView {
  const [rows, setRows] = useState<readonly CheckedEdit[]>(NONE);
  const [open, setOpen] = useState<CheckedEdit | null>(null);
  const [busy, setBusy] = useState<OlderBusy>(null);
  const [failed, setFailed] = useState<OlderEditsView["failed"]>(null);
  const [asking, setAsking] = useState<OlderEditsView["asking"]>(null);
  const [lost, setLost] = useState(false);
  const working = useRef(false);
  const now = useRef({ io, online, open, asking, onSent, onLost });
  now.current = { io, online, open, asking, onSent, onLost };

  const show = useCallback((look: CheckedEdit | null) => {
    now.current.open = look;
    setOpen(look);
    setAsking(null);
    setFailed(null);
  }, []);

  const pass = useRef(0);
  const recheck = useCallback(async () => {
    const asked = now.current.io;
    const mine = (pass.current += 1);
    if (asked === null || !now.current.online) return setRows(NONE);
    const found = await checkOlderEdits(asked).catch(() => null);
    if (mine === pass.current && now.current.io === asked && found !== null) setRows(found);
  }, []);

  useEffect(() => {
    setRows(NONE);
    show(null);
    setLost(false);
  }, [io, show]);
  useEffect(() => void recheck(), [io, online, recheck]);

  const lose = useCallback(() => {
    show(null);
    setLost(true);
    now.current.onLost();
    void recheck();
  }, [recheck, show]);

  const lookAgain = useCallback(async () => {
    const { io: asked, open: at } = now.current;
    if (asked === null || at === null || working.current) return;
    const look = await lookAt(asked, at.edit).catch(() => "unknown" as const);
    if (now.current.io !== asked || now.current.open !== at || working.current || now.current.asking !== null) return;
    if (look === "gone") lose();
    else if (look !== "unknown" && look.now?.etag !== at.now?.etag) {
      now.current.open = look;
      setOpen(look);
    }
  }, [lose]);

  const openId = open?.edit.id ?? null;
  useEffect(() => {
    if (openId === null) return;
    void lookAgain();
    const timer = setInterval(() => void lookAgain(), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [lookAgain, openId]);

  const openEdit = useCallback((id: string) => {
    const row = rows.find((one) => one.edit.id === id);
    if (row === undefined || working.current) return;
    setLost(false);
    show(row);
  }, [rows, show]);

  const run = useCallback(async (kind: Exclude<OlderBusy, null>, work: (asked: OlderEditsIO, seen: CheckedEdit) => Promise<void>) => {
    const { io: asked, open: seen } = now.current;
    if (working.current || asked === null || seen === null) return;
    working.current = true;
    setAsking(null);
    setFailed(null);
    setBusy(kind);
    try {
      await work(asked, seen);
    } finally {
      working.current = false;
      setBusy(null);
    }
  }, []);

  const drop = useCallback((seen: CheckedEdit) => {
    setRows((shown) => shown.filter((one) => one.edit.id !== seen.edit.id));
    if (now.current.open?.edit.id === seen.edit.id) show(null);
    void recheck();
  }, [recheck, show]);

  const send = useCallback(() => run("sending", async (asked, seen) => {
    let result = await sendOlderEdit(asked, seen);
    if (result.kind === "changed" && sendQuestion(result.look) === null) result = await sendOlderEdit(asked, result.look);
    if (now.current.io !== asked) return;
    if (result.kind === "sent") {
      const { edit } = seen;
      drop(seen);
      const to = edit.kind === "change" ? edit.op.to : undefined;
      now.current.onSent(result.path, to === undefined ? [edit.path] : [edit.path, to]);
    } else if (result.kind === "gone") lose();
    else if (result.kind === "changed") {
      show(result.look);
      if (sendQuestion(result.look) !== null) setAsking("send");
    } else setFailed("send");
  }), [drop, lose, run, show]);

  const discard = useCallback(() => run("discarding", async (asked, seen) => {
    const result = await discardOlderEdit(asked, seen);
    if (now.current.io !== asked) return;
    if (result === "discarded") drop(seen);
    else if (result === "gone") lose();
    else setFailed("discard");
  }), [drop, lose, run]);

  const press = useCallback((which: "send" | "discard") => {
    const seen = now.current.open;
    if (seen === null || working.current) return;
    if ((which === "send" ? sendQuestion : discardQuestion)(seen) !== null) return setAsking(which);
    void (which === "send" ? send() : discard());
  }, [discard, send]);

  return useMemo(() => ({
    rows, open, busy, failed, asking, lost, openEdit,
    close: () => {
      if (!working.current) show(null);
    },
    pressSend: () => press("send"),
    pressDiscard: () => press("discard"),
    confirm: () => {
      const which = now.current.asking;
      if (which !== null) void (which === "send" ? send() : discard());
    },
    cancel: () => setAsking(null),
    forgetLost: () => setLost(false),
  }), [asking, busy, discard, failed, lost, open, openEdit, press, rows, send, show]);
}
