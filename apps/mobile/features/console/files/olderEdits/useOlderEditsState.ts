/** File waiting edits by account. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { raceTimeout } from "../../storage/timeout";
import { OPERATION_TIMEOUT_MS } from "../fileBrowser/timing";
import { checkOlderEditsWithStatus, discardOlderEdit, lookAt, sendOlderEdit, type CheckedEdit, type OlderEditsIO } from "./actions";
import { discardQuestion, sendQuestion } from "./words";

const LOOK_AGAIN_MS = 30_000;
/** How soon a check that could not finish is asked again while the device is online. */
const CHECK_AGAIN_MS = 5_000;
const NONE: readonly CheckedEdit[] = [];

export type OlderBusy = "sending" | "discarding" | null;

export interface OlderEditsView {
  rows: readonly CheckedEdit[];
  open: CheckedEdit | null;
  busy: OlderBusy;
  failed: "send" | "discard" | null;
  asking: "send" | "discard" | null;
  lost: boolean;
  /** Some edits waiting on this device could not be checked; `rows` is not known to be the whole list. */
  unchecked: boolean;
  openEdit: (id: string) => void;
  close: () => void;
  pressSend: () => void;
  pressDiscard: () => void;
  confirm: () => void;
  cancel: () => void;
  forgetLost: () => void;
  retry: () => void;
}

export interface OlderEditsHost {
  io: OlderEditsIO | null;
  online: boolean;
  onSent: (path: string | null, touched: readonly string[]) => void;
  onLost: () => void;
  /** How long one wait may take. Tests shorten it; the app uses the file browser's operation wait. */
  timeoutMs?: number;
}

export function useOlderEditsState({ io, online, onSent, onLost, timeoutMs = OPERATION_TIMEOUT_MS }: OlderEditsHost): OlderEditsView {
  const [rows, setRows] = useState<readonly CheckedEdit[]>(NONE);
  const [open, setOpen] = useState<CheckedEdit | null>(null);
  const [busy, setBusy] = useState<OlderBusy>(null);
  const [failed, setFailed] = useState<OlderEditsView["failed"]>(null);
  const [asking, setAsking] = useState<OlderEditsView["asking"]>(null);
  const [lost, setLost] = useState(false);
  const [unchecked, setUnchecked] = useState(false);
  const [checkFailures, setCheckFailures] = useState(0);
  const working = useRef(false);
  const attempt = useRef(0);
  const now = useRef({ io, online, open, asking, onSent, onLost, timeoutMs });
  now.current = { io, online, open, asking, onSent, onLost, timeoutMs };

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
    if (asked === null || !now.current.online) {
      setRows(NONE);
      setUnchecked(false);
      return;
    }
    let check;
    try {
      check = await raceTimeout(checkOlderEditsWithStatus(asked), {
        ms: now.current.timeoutMs,
        schedule: (fn, ms) => setTimeout(fn, ms),
        cancel: (handle) => clearTimeout(handle),
      });
    } catch {
      if (mine === pass.current && now.current.io === asked) {
        setUnchecked(true);
        setCheckFailures((count) => count + 1);
      }
      return;
    }
    if (mine !== pass.current || now.current.io !== asked) return;
    if (check.kind !== "value") {
      setUnchecked(true);
      setCheckFailures((count) => count + 1);
      return;
    }
    setUnchecked(check.value.incomplete);
    if (check.value.incomplete) setCheckFailures((count) => count + 1);
    setRows(check.value.rows);
  }, []);

  useEffect(() => {
    setRows(NONE);
    show(null);
    setLost(false);
    setUnchecked(false);
  }, [io, show]);
  useEffect(() => void recheck(), [io, online, recheck]);
  useEffect(() => {
    if (!unchecked || !online || io === null) return;
    const timer = setTimeout(() => void recheck(), CHECK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [unchecked, online, io, checkFailures, recheck]);

  const lose = useCallback(() => {
    show(null);
    setLost(true);
    now.current.onLost();
    void recheck();
  }, [recheck, show]);

  const lookAgain = useCallback(async () => {
    const { io: asked, open: at } = now.current;
    if (asked === null || at === null || working.current) return;
    let look: Awaited<ReturnType<typeof lookAt>>;
    try {
      const settled = await raceTimeout(lookAt(asked, at.edit), {
        ms: now.current.timeoutMs,
        schedule: (fn, ms) => setTimeout(fn, ms),
        cancel: (handle) => clearTimeout(handle),
      });
      look = settled.kind === "value" ? settled.value : "unknown";
    } catch {
      look = "unknown";
    }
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

  const run = useCallback(async (
    kind: Exclude<OlderBusy, null>,
    work: (asked: OlderEditsIO, seen: CheckedEdit, alive: () => boolean) => Promise<void>,
  ) => {
    const { io: asked, open: seen } = now.current;
    if (working.current || asked === null || seen === null) return;
    working.current = true;
    const mine = (attempt.current += 1);
    const alive = () => attempt.current === mine && now.current.io === asked;
    setAsking(null);
    setFailed(null);
    setBusy(kind);
    const running = work(asked, seen, alive);
    const settled = await raceTimeout(running, {
      ms: now.current.timeoutMs,
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: (handle) => clearTimeout(handle),
    });
    if (settled.kind === "value") {
      if (attempt.current === mine) {
        working.current = false;
        setBusy(null);
      }
      return;
    }
    if (attempt.current !== mine) return;
    // Stop the late answer from touching the page, and let the person out of the wait: the row stays on the device
    // and the page says it couldn't be sent or discarded. If the request does finish later, check the device again so
    // the list agrees with what is actually stored.
    attempt.current = mine + 1;
    working.current = false;
    setBusy(null);
    setFailed(kind === "sending" ? "send" : "discard");
    void running.then(
      () => { if (now.current.io === asked) void recheck(); },
      () => { if (now.current.io === asked) void recheck(); },
    );
  }, [recheck]);

  const drop = useCallback((seen: CheckedEdit) => {
    setRows((shown) => shown.filter((one) => one.edit.id !== seen.edit.id));
    if (now.current.open?.edit.id === seen.edit.id) show(null);
    void recheck();
  }, [recheck, show]);

  const send = useCallback(() => run("sending", async (asked, seen, alive) => {
    let result = await sendOlderEdit(asked, seen);
    if (!alive()) return;
    if (result.kind === "changed" && sendQuestion(result.look) === null) result = await sendOlderEdit(asked, result.look);
    if (!alive()) return;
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

  const discard = useCallback(() => run("discarding", async (asked, seen, alive) => {
    const result = await discardOlderEdit(asked, seen);
    if (!alive()) return;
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
    rows, open, busy, failed, asking, lost, unchecked, openEdit,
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
    retry: () => void recheck(),
  }), [asking, busy, discard, failed, lost, open, openEdit, press, recheck, rows, send, show, unchecked]);
}
