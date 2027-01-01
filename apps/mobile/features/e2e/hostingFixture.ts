import type { HostingMovePlan, HostingMoveState } from "../console/storage/hostingMove";
import type { KnownServer } from "../console/storage/serverDoor";
import type { HostingAnswers } from "../console/storage/hosting/HostingSection";
import type { HostingConnection } from "../console/storage/useHostingConnection";
import type { ConsoleData } from "../console/types";

/**
 * A workspace's hosting in one state, on made-up data (SUPA-544): `screen=settings&at=storage&state=<one of these>`.
 * `hosting-connect` and `hosting-wrong-account` open on their page once "Move here" is pressed.
 */
const nothing = () => {};
const TO_MAC: HostingMovePlan = { from: "cloud", to: "mac", notes: 214, files: 31, bytes: 1_288_490_189, people: 2 };
const TO_CLOUD: HostingMovePlan = { from: "mac", to: "cloud", notes: 218, files: 31, bytes: 1_288_490_189, people: 2 };
const SERVER: KnownServer = { id: "mch_1", name: "studio-server", workspaceId: "ws", online: true };
const NOT_CONNECTED: HostingConnection = { state: "connect", label: "Connect this computer", connect: nothing };

interface Made {
  place: "cloud" | "mac" | "away";
  move?: HostingMoveState;
  connection?: HostingConnection;
  /** A browser or a phone: nothing can be moved from it. */
  browser?: boolean;
  /** A Mac app from before moving. */
  old?: boolean;
  asleep?: boolean;
  member?: boolean;
  /** The owner's servers, and the one a move is to. */
  servers?: readonly KnownServer[];
  on?: string;
  /** The computer it is on, when that is on now. */
  awake?: string;
  /** The bucket it had in the cloud is still on the record, as after a move. */
  bucket?: boolean;
}

const STATES: Record<string, Made> = {
  "hosting-cloud": { place: "cloud" },
  "hosting-cloud-browser": { place: "cloud", browser: true },
  "hosting-cloud-old-app": { place: "cloud", old: true },
  "hosting-mac": { place: "mac" },
  "hosting-mac-unconnected": { place: "mac", connection: NOT_CONNECTED },
  "hosting-connect": { place: "cloud", connection: NOT_CONNECTED },
  "hosting-wrong-account": { place: "cloud", connection: { ...NOT_CONNECTED, state: "reconnect" } },
  "hosting-planning": { place: "cloud", move: { kind: "planning", to: "mac" } },
  "hosting-review-mac": { place: "cloud", move: { kind: "review", plan: TO_MAC } },
  "hosting-review-cloud": { place: "mac", move: { kind: "review", plan: TO_CLOUD } },
  "hosting-blocked": { place: "cloud", move: { kind: "review", plan: { ...TO_MAC, blocked: "This computer doesn’t have room for it. Free 2 GB, then try again." } } },
  "hosting-moving": { place: "cloud", move: { kind: "moving", to: "mac", step: "checking", done: 146, total: 245 } },
  "hosting-failed": { place: "cloud", move: { kind: "failed", to: "mac", at: { step: "checking", done: 146, total: 245 }, message: "Lost the connection while checking the notes. Nothing changed." } },
  "hosting-failed-items": { place: "cloud", move: { kind: "failed", to: "mac", at: { step: "copying", done: 211, total: 245 }, message: "Some things could not be moved, so nothing was.", items: ["Packing list", "Winter reading", "Soup for six"] } },
  "hosting-done": { place: "mac", move: { kind: "done", to: "mac" } },
  "hosting-away": { place: "away", browser: true },
  "hosting-away-asleep": { place: "away", browser: true, asleep: true, bucket: true },
  "hosting-away-old-app": { place: "away", old: true },
  "hosting-cloud-server": { place: "cloud", browser: true, servers: [SERVER, { ...SERVER, id: "mch_2", name: "old-box", online: false }] },
  "hosting-review-server": { place: "cloud", browser: true, on: SERVER.name, move: { kind: "review", plan: TO_MAC } },
  "hosting-moving-server": { place: "cloud", browser: true, on: SERVER.name, move: { kind: "moving", to: "mac", step: "checking", done: 146, total: 245 } },
  "hosting-server": { place: "away", browser: true, awake: SERVER.name, servers: [{ ...SERVER, here: true, pending: null }] },
  "hosting-away-member": { place: "away", browser: true, member: true },
};

export function hostingFixture(state: string | undefined, data: ConsoleData): { data: ConsoleData; answers: HostingAnswers } | null {
  const made = state === undefined ? undefined : STATES[state];
  if (made === undefined) return null;
  const local = made.place !== "cloud";
  const { selectedContextId } = data;
  return {
    data: {
      ...data,
      contexts: data.contexts.map((context) =>
        context.id === selectedContextId
          ? { ...context, slug: "field-notes", displayName: "Field notes", kind: "shared" as const, role: made.member ? ("member" as const) : ("owner" as const), ...(local ? { hosting: "local" as const } : {}) }
          : context),
      storageActions: data.storageActions && { ...data.storageActions, workspaceId: selectedContextId! },
      storage: local && made.bucket !== true ? null : data.storage && { ...data.storage, managed: true, versioningOn: undefined },
      members: { ...data.members, members: data.members.members.map((member) => (member.isMe ? { ...member, email: "dana@example.com" } : member)) },
      files: { ...data.files, onThisMac: made.place === "mac" },
      ...(made.place === "away" && made.asleep ? { macHost: { state: "asleep", name: "Dana’s MacBook Pro", lastSeenAt: Date.now() - 3_600_000, retry: nothing } } : {}),
      ...(made.awake ? { macHost: { state: "awake", name: made.awake } } : {}),
      ...(made.place === "mac"
        ? {
            macHosting: {
              reach: [
                { id: "devices", on: true, set: nothing },
                { id: "people", on: true, detail: "Sam can edit, Priya can view", set: nothing },
                { id: "apps", on: true, detail: "Claude, Tex", set: nothing },
              ],
              stayAwake: { on: true, set: nothing },
              backup: { at: Date.now() - 7_200_000, now: nothing },
            },
          }
        : {}),
    },
    answers: {
      mac: made.browser !== true,
      connection: made.connection ?? null,
      move: { state: made.move ?? { kind: "idle" }, ...(made.browser || made.old ? {} : { plan: nothing }), ...(made.servers ? { servers: made.servers, planOn: nothing } : {}), ...(made.on ? { on: made.on } : {}), start: nothing, cancel: nothing, retry: nothing, close: nothing },
    },
  };
}
