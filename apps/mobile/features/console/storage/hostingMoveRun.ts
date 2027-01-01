import type { MoveWorkspace, MoveWorkspaceReply } from "@context/desktop-bridge";
import { forgetWhichMac } from "../files/device/localNotesDoor";
import type { HostingMovePlan, HostingMoveState, HostingPlace } from "./hostingMove";

/**
 * One workspace's move, driven a step at a time through the Mac app (`moveWorkspace`). The app keeps what it copied and
 * decides nothing by itself, so leaving the page, a reload or a quit only pauses a move: nothing has switched until
 * the owner's approval has gone through the last step.
 */
export interface MoveDoors {
  mac: MoveWorkspace;
  /**
   * Gives a server its access to this workspace, or answers why not. Only ever for what the owner just pressed: a
   * review, a start, a retry. Hearing again about an old switch gives nobody anything.
   */
  connect?: (workspaceId: string) => Promise<MoveWorkspaceReply | null>;
  /** Its name, when it isn't the one this window is on: a server of the owner's (`serverDoor.ts`). */
  on?: string;
  /** The owner's approval of one switch, given to Context Cloud first. Refusals carry words for the person. */
  approve: (to: HostingPlace) => Promise<string>;
  /** "@studio" */
  name: string;
}

export interface HostingMoveRun {
  get: () => HostingMoveState;
  onChange: (listener: () => void) => () => void;
  /** An ask is under way: its computer can't be changed for another. */
  busy: () => boolean;
  /** The doors of the page showing it now. */
  through: (doors: MoveDoors) => void;
  plan: (to: HostingPlace) => void;
  start: () => void;
  cancel: () => void;
  retry: () => void;
  close: () => void;
  /** Hears again about a switch whose answer was lost before this page opened. Never starts or approves one. Once for each computer. */
  resume: () => void;
}

const IDLE: HostingMoveState = { kind: "idle" };
const count = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0);
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function planOf(value: unknown, to: HostingPlace): HostingMovePlan | null {
  if (!record(value) || value.to !== to) return null;
  const counts = { notes: count(value.notes), files: count(value.files), bytes: count(value.bytes), people: count(value.people) };
  return { from: to === "mac" ? "cloud" : "mac", to, ...counts, ...(typeof value.blocked === "string" ? { blocked: value.blocked } : {}) };
}

/** What went wrong, and that nothing moved. The gateway's own words come first where it had some. */
function words(reply: MoveWorkspaceReply & { ok: false }, on: string | undefined): string {
  if (reply.message) return reply.message;
  if (reply.items?.length) return "Some things could not be moved, so nothing was.";
  if (reply.status === 401 || reply.status === 403) return `Context Cloud did not accept ${on ?? "this computer"}. ${on === undefined ? "Reconnect it in Settings, then try" : "Go back and try"} again.`;
  if (reply.status === 409) return `Something else was changing it. Try again to carry on.`;
  return `Context Cloud could not be reached. Try again to carry on.`;
}

export function hostingMoveRun(workspaceId: string, first: MoveDoors): HostingMoveRun {
  let doors = first;
  let state: HostingMoveState = IDLE;
  let running = false;
  let stopping = false;
  const asked = new Set<string | undefined>();
  /** Whether trying again means the move, or only its review. */
  let begun = false;
  const listeners = new Set<() => void>();
  const say = (next: HostingMoveState) => {
    // What this Mac said it holds was said before the move.
    if (next.kind === "done") forgetWhichMac(workspaceId);
    state = next;
    for (const listener of listeners) listener();
  };
  const mac = async (...[request]: [Parameters<MoveWorkspace>[1]]): Promise<MoveWorkspaceReply> => {
    try {
      const reply: unknown = await doors.mac(workspaceId, request);
      if (record(reply) && typeof reply.ok === "boolean") return reply as MoveWorkspaceReply;
    } catch {
      // The app refused or went away. The same as not being heard.
    }
    return { ok: false, status: 503 };
  };
  /** A refusal of the connection itself, or `null`: go on. */
  const connect = async (): Promise<(MoveWorkspaceReply & { ok: false }) | null> => {
    if (doors.connect === undefined) return null;
    const refused = await doors.connect(workspaceId).catch((): MoveWorkspaceReply => ({ ok: false, status: 503 }));
    return refused === null || refused.ok ? null : refused;
  };
  const pending = async (): Promise<HostingPlace | null> => {
    const reply = await mac({ action: "status" });
    const found = reply.ok && record(reply.value) ? reply.value.pending : null;
    return found === "mac" || found === "cloud" ? found : null;
  };

  const failed = async (reply: MoveWorkspaceReply & { ok: false }, to: HostingPlace) => {
    const at = state.kind === "moving" ? { at: { step: state.step, done: state.done, total: state.total } } : {};
    const items = reply.items?.length ? { items: reply.items } : {};
    const unanswered = (await pending()) === to;
    const message = unanswered
      ? `Nothing is lost, but ${doors.name} can't be changed until Context Cloud confirms the switch.`
      : words(reply, doors.on);
    say({ kind: "failed", to, message, ...at, ...items, ...(unanswered ? { unsure: true as const } : {}) });
  };

  /** Stops between two steps. A switch that already went through is not undone by a late cancel. */
  const stop = async (to: HostingPlace) => {
    const reply = await mac({ action: "cancel" });
    if (reply.ok) say(IDLE);
    else await failed(reply, to);
  };

  const run = async (to: HostingPlace) => {
    if (running) return;
    running = true;
    stopping = false;
    begun = true;
    let approvals = 0;
    let approval: string | undefined;
    // A server that lost its access, or gave it back, is given it again once.
    let connects = doors.connect !== undefined;
    say({ kind: "moving", to, step: "copying", done: 0, total: 0 });
    try {
      for (;;) {
        const reply = await mac({ action: "step", to, ...(approval === undefined ? {} : { approval }) });
        approval = undefined;
        if (!reply.ok && reply.status === 401 && connects) {
          connects = false;
          const refused = await connect();
          if (refused === null) continue;
          return await failed(refused, to);
        }
        if (!reply.ok) return await (stopping && reply.status !== 409 ? stop(to) : failed(reply, to));
        const at = record(reply.value) ? reply.value : {};
        if (at.step === "done") return say({ kind: "done", to });
        if (stopping) return await stop(to);
        if (at.step !== "copying" && at.step !== "checking" && at.step !== "switching") return await failed({ ok: false, status: 503 }, to);
        say({ kind: "moving", to, step: at.step, done: count(at.done), total: count(at.total), ...(at.preparing === true ? { preparing: true as const } : {}), ...(stopping ? { stopping: true as const } : {}) });
        if (at.step !== "switching") continue;
        approvals += 1;
        if (approvals > 3) return await failed({ ok: false, status: 409 }, to);
        try {
          approval = await doors.approve(to);
        } catch (error) {
          const message = record(error) && typeof error.refusal === "string" ? { message: error.refusal } : {};
          return await failed({ ok: false, status: 503, ...message }, to);
        }
        if (stopping) return await stop(to);
      }
    } finally {
      running = false;
      stopping = false;
    }
  };

  const plan = async (to: HostingPlace) => {
    if (running) return;
    running = true;
    begun = false;
    say({ kind: "planning", to });
    try {
      const reply = (await connect()) ?? (await mac({ action: "plan", to }));
      const found = reply.ok ? planOf(reply.value, to) : null;
      if (stopping) say(IDLE);
      else if (found) say({ kind: "review", plan: found });
      else await failed(reply.ok ? { ok: false, status: 503 } : reply, to);
    } finally {
      running = false;
      stopping = false;
    }
  };

  return {
    get: () => state,
    busy: () => running,
    onChange: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    through: (next) => { doors = next; },
    plan: (to) => void plan(to),
    start: () => {
      if (state.kind === "review" && state.plan.blocked === undefined) void run(state.plan.to);
    },
    cancel: () => {
      if (running) {
        stopping = true;
        if (state.kind === "moving") say({ ...state, stopping: true });
      }
      else if (state.kind === "failed" && begun) void stop(state.to);
      else say(IDLE);
    },
    retry: () => {
      if (state.kind === "failed") void (begun ? run(state.to) : plan(state.to));
    },
    close: () => {
      if (!running) say(IDLE);
    },
    resume: () => {
      if (asked.has(doors.on)) return;
      asked.add(doors.on);
      void pending().then(async (to) => {
        if (to === null || running) return;
        running = begun = true;
        say({ kind: "moving", to, step: "switching", done: 0, total: 0 });
        const reply = await mac({ action: "step", to });
        running = false;
        if (!reply.ok) return await failed(reply, to);
        // Never switched: the workspace is where it was, and starting again is the person's to ask.
        say(record(reply.value) && reply.value.step === "done" ? { kind: "done", to } : IDLE);
      });
    },
  };
}
