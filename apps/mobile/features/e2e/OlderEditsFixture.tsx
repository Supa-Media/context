/** File waiting edits by account. */
import { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { ConvexError } from "convex/values";
import { ConsoleFrame } from "../console/ConsoleFrame";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import type { ConsoleRouter } from "../console/layout/types";
import { routeForPath } from "../console/nav";
import { BrowsePane } from "../console/panes/BrowsePane";
import type { OlderEditsIO } from "../console/files/olderEdits/actions";
import { useOlderEditsState } from "../console/files/olderEdits/useOlderEditsState";
import { requestSyncSheet } from "../console/files/syncSheetRequest";
import { setCurrentAccount } from "../offline/account";
import { filedKey } from "../offline/filed";
import { keyFor } from "../offline/keys";
import { emptyOutbox, enqueue, queueFolderRemoval, queueMove, queueRemoval, type Outbox } from "../offline/outbox";
import { openStore } from "../offline/store";

const WS = "older";
const LONG = "Harbor plan for the October weekend with the north gate and the south gate and every key we have to bring back.md";
const PARAGRAPH = "Meet at the north gate at 9. Bring the blue folder and the spare keys. The ferry leaves at 10 and the crew needs ten minutes to load.\n\n";

type Notes = Record<string, { text: string; etag: string }>;

function setUp(at: string): { box: Outbox; notes: Notes } {
  const now = "Meet at the north gate at 9.";
  const notes: Notes = {
    "Projects/Harbor plan.md": { text: at === "changed" ? "Meet at the south gate at 10." : now, etag: at === "changed" ? "v2" : "v1" },
    "Projects/plan.md": { text: "Boats, crew, keys.", etag: "v1" },
    "Projects/October trip.md": { text: "Two nights by the harbor.", etag: "v1" },
    "Projects/Budget.md": { text: "Ferry 40\nFood 60", etag: "v1" },
    [`Projects/${LONG}`]: { text: PARAGRAPH.repeat(14), etag: "v1" },
  };
  const none = emptyOutbox(WS);
  const edit = (box: Outbox) => enqueue(box, { path: "Projects/Harbor plan.md", text: `${now}\n\nBring the blue folder and the spare keys.`, baseEtag: "v1", now: 1 });
  const fresh = (box: Outbox) => enqueue(box, { path: "Home/Groceries.md", text: "Oat milk\nLemons\nCoffee", baseEtag: null, now: 2 });
  const move = (box: Outbox, to: string) => queueMove(box, { id: "m", path: "Projects/plan.md", to, etag: "v1", now: 3, coalesce: true })!;
  switch (at) {
    case "none":
      return { box: edit(none), notes: {} };
    case "new":
      return { box: fresh(none), notes };
    case "rename":
      return { box: move(none, "Projects/plan-2026.md"), notes };
    case "move":
      return { box: move(none, "Home/plan.md"), notes };
    case "delete":
      return { box: queueRemoval(none, { id: "t", kind: "trash", path: "Projects/Budget.md", etag: "v1", now: 4, coalesce: true })!.outbox, notes };
    case "folder":
      return { box: queueFolderRemoval(none, { id: "f", kind: "trash", path: "Trips", now: 5 })!, notes };
    case "long":
      return { box: enqueue(none, { path: `Projects/${LONG}`, text: PARAGRAPH.repeat(15), baseEtag: "v1", now: 1 }), notes };
    case "changed":
    case "fail":
    case "slow":
    case "gone":
      return { box: edit(none), notes };
    default:
      return { box: move(fresh(edit(none)), "Projects/plan-2026.md"), notes };
  }
}

function madeUpStorage(at: string): OlderEditsIO {
  const { box, notes } = setUp(at);
  setCurrentAccount("fixture");
  localStorage.setItem(filedKey(null, keyFor("outbox", WS)), JSON.stringify(box));
  let reads = 0;
  const slow = () => new Promise<void>((done) => setTimeout(done, at === "slow" ? 60_000 : 150));
  return {
    store: openStore(),
    workspaceId: WS,
    canEdit: () => true,
    readNote: async (path) => {
      reads += 1;
      const note = at === "gone" && reads > 1 ? undefined : notes[path];
      if (note === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That note is not there any more." });
      return { path, ...note, readOnly: false, encrypted: false };
    },
    listFolder: async (path) => ({ entries: path === "" ? ["Home", "Projects", "Trips"].map((name) => ({ kind: "folder", path: name, readOnly: false })) : [] }) as never,
    sendWrite: async (write) => {
      await slow();
      if (at === "fail") return { kind: "failed", message: "" };
      notes[write.path] = { text: write.text, etag: "sent" };
      return { kind: "written", etag: "sent", conflictCheck: "conditional" };
    },
    sendOp: async () => (await slow(), { kind: "done" }),
  };
}

export function OlderEditsFixture({ at = "all" }: { at?: string }) {
  const router = useRouter();
  const demo = useE2EFixtureConsoleData();
  const [io] = useState(() => madeUpStorage(at));
  const older = useOlderEditsState({ io, online: true, onSent: () => undefined, onLost: requestSyncSheet });
  const still = useMemo<ConsoleRouter>(() => ({ ...router, push: () => {}, replace: () => {}, setParams: () => {} }) as ConsoleRouter, [router]);
  const data = {
    ...demo,
    files: {
      ...demo.files,
      olderEdits: older,
      sync: { reachability: "online" as const, counts: { pending: 0, conflicted: 0, rejected: 0 }, durable: true, ready: true, older: older.rows.length },
    },
  };
  const params = { openSettingsSection: null, checkoutReturn: null, connectAgent: null };
  return (
    <ConsoleFrame data={data} route={routeForPath("/console/ada", { cleanUrls: true })} router={still} params={params}>
      <BrowsePane data={data} />
    </ConsoleFrame>
  );
}
