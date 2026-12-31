import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { AsidePanel } from "../aside/AsidePanel";
import type { ComputersTarget } from "../computers/ComputersTab";
import { ownPersonalContext } from "../identity";
import { ConsoleBottomBar } from "../ConsoleBottomBar";
import { Explorer, type Dialog } from "../files/Explorer";
import type { TreePick } from "../files/selection";
import { saveChip } from "../files/status";
import { SyncPill } from "../files/SyncSheet";
import type { useTabs } from "../files/useTabs";
import { PhoneBack } from "../home/PhoneBack";
import { VaultTopLeft } from "../vault/VaultPage";
import { goToLevel, phoneBackLevels } from "../home/phoneBack";
import type { HomeView } from "../home/homeView";
import type { MapRoute } from "../map/live/route";
import { SwitcherMenu } from "../SwitcherMenu";
import { selectedContext, type ConsoleData } from "../types";
import { NEW_WORKSPACE_ROUTE } from "../../workspace/create";
import { dataSourceOffered } from "../files/dataSource";
import type { FileEntry } from "../files/types";
import { layoutWriting } from "../setup";
import { PhoneNoteSay } from "./PhoneNoteBar";
import type { ConsoleRouter } from "./types";
import type { ConsoleAside } from "./useConsoleAside";
import type { SeenBody } from "../../tex/chat/appChatSeen";

/*
  The console's pieces of `AppFrame`'s slots: the phone's sync pill,
  the right panel, the file tree, and the phone's toolbar. Each
  is a function returning the element rather than a component, so the tree the
  layout renders is exactly the one it rendered when these were inline.
*/

export function consoleSyncSlot({
  phone,
  browsing,
  data,
  setSyncOpen,
  note = null,
}: {
  /** The note under the phone's bar: its word is drawn on the bar's own paper, as words (`PhoneNoteSay`). */
  note?: FileEntry | null;
  phone: boolean;
  browsing: boolean;
  data: ConsoleData;
  setSyncOpen: Dispatch<SetStateAction<boolean>>;
}) {
  /*
    The phone's half of the status strip — Offline, the queue, and the
    open note's own `Queued` / `Cached copy` — as a pill in the header
    that opens a sheet naming the notes. `SyncPill` renders nothing when
    there is nothing to say, which is almost always.

    `browsing`, because the sheet's rows open notes, and
    Browse is where a note is opened. `AppFrame` refuses the slot at a
    pointer density on its own, where the strip and `SaveMark` say it.
  */
  if (note !== null) return <PhoneNoteSay data={data} entry={note} onOpenSync={() => setSyncOpen(true)} />;
  return (
    phone && browsing ? (
      <SyncPill
        sync={data.files.sync}
        save={saveChip({ editor: data.files.editor, now: Date.now(), trashed: data.files.trashed != null })}
        onPress={() => setSyncOpen(true)}
      />
    ) : undefined
  );
}

/**
 * The phone's top-left: the workspace's own button on Home, and ‹ back on
 * every page below it (owner, 2026-10-01), which opens the levels above the
 * page (owner, 2026-10-13). See `home/phoneBack.ts`.
 *
 * A signed-out visitor keeps Sign in beside the back button: it is the one call
 * to action the top bar carries, and the homepage opens on a page, not on Home.
 */
export function consoleAccountSlot({
  phone,
  browsing,
  data,
  switcherProps,
  map,
  view = "inbox",
  previous = null,
  overCover = false,
}: {
  /** The bar lies over a page's cover or the map, not on paper: ‹ is a round key there. */
  overCover?: boolean;
  phone: boolean;
  browsing: boolean;
  data: ConsoleData;
  switcherProps: ComponentProps<typeof SwitcherMenu>;
  /** The live map's route, when the console has one: ‹ Home closes it. */
  map?: MapRoute;
  /** Inbox or Folders, when nothing is open (`useHomeView`). */
  view?: HomeView;
  /** The page shown before this one (`usePreviousPage`): where ‹ goes. */
  previous?: string | null;
}) {
  const account = <SwitcherMenu {...switcherProps} trigger="phone" />;
  const named = <SwitcherMenu {...switcherProps} trigger="phone" phoneNamed={data.visitor === undefined} />;
  const mapOpen = map?.open === true;
  const levels = phone && browsing && data.visitor?.oneNote !== true ? phoneBackLevels(data.files.selectedPath, mapOpen, view, data.visitor !== undefined, previous) : [];
  // Inbox and Folders: the mark with its @name and ⌄ (board 1).
  // The phone's Vault page puts "‹ Notes" here instead (`vault/VaultPage.tsx`).
  if (levels.length === 0) return <VaultTopLeft>{phone && browsing && (data.files.selectedPath ?? "") === "" ? named : account}</VaultTopLeft>;
  return (
    <PhoneBack
      levels={levels}
      onGo={(target) => {
        if (mapOpen) map?.closeMap();
        goToLevel(target, data.files);
      }}
      after={switcherProps.onSignIn !== undefined ? account : undefined}
      over={overCover}
    />
  );
}

/** The phone's bars as they are on Home, for the Home under a page being swiped away (`AppFrame`'s `homeBar`). */
export function homeBars({
  switcherProps,
  setSyncOpen,
  ...bottom
}: Omit<Parameters<typeof consoleBottomBar>[0], "browsing" | "noteOpen" | "mapOpen"> & {
  switcherProps: ComponentProps<typeof SwitcherMenu>;
  setSyncOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const { data } = bottom;
  // On Home the search is of everything, whatever folder the page over it is.
  const onHome = { ...data, files: { ...data.files, selectedPath: null } };
  return {
    accountSlot: <SwitcherMenu {...switcherProps} trigger="phone" phoneNamed={data.visitor === undefined} />,
    syncSlot: consoleSyncSlot({ phone: true, browsing: true, data, setSyncOpen }),
    bottomBar: consoleBottomBar({ ...bottom, data: onHome, browsing: true, noteOpen: false }),
  };
}

export function consoleAsidePanel({
  data,
  meetingsAt,
  router,
  approvals,
  joinMeeting = null,
  onSearch = null,
  texSeen = null,
  warmTex = true,
  vaultAt = null,
  texAt = null,
  vaultIn = null,
  onNewMeeting = null,
  resume = null,
  meetingsOn = true,
}: {
  /** Meetings is on here; off, the panel has no Meetings tab. */
  meetingsOn?: boolean;
  data: ConsoleData;
  meetingsAt: number | null;
  /** Whether the Tex chat may load before it is opened (`AsidePanel`). */
  warmTex?: boolean;
  /** When `?vault=1` last asked for the Vault tab. */
  vaultAt?: number | null;
  /** When `?tex=1` last asked for the Tex tab. */
  texAt?: number | null;
  /** The workspace whose vault the Vault tab shows; `null` hides the tab (the demo, a visitor, outside a workspace). */
  vaultIn?: string | null;
  router: ConsoleRouter;
  approvals: ConsoleAside["approvals"];
  /** Join and take notes, for a meeting on the calendar; `null` where there is no calendar. */
  joinMeeting?: ConsoleAside["joinMeeting"];
  /** Open the search palette, from the rail's magnifier; `null` outside a context. */
  onSearch?: (() => void) | null;
  /** What the person has open in the console, sent with each text to Tex. */
  texSeen?: (() => SeenBody | null) | null;
  /** Start a meeting, at the top of the Meetings list; `null` where there is no recorder. */
  onNewMeeting?: (() => void) | null;
  /** The meeting that can be carried on, at the top of the Meetings list (`resumeRowFor`); `null` for none. */
  resume?: ConsoleAside["resumeRow"];
}) {
  /*
    The right panel's contents. Supplied here rather than by the pane for
    `explorer`'s reason: it is a region of the frame, so the frame owns
    whether it is a column or an overlay, and this owns what is in it.

    **No `browsing` guard, deliberately**, where `explorer` has one. The
    tree is about a route — Map and Connections have none — and the panel
    is about the context, so a meeting recorded from the Map is a meeting
    in the same workspace. `regionsFor` says the same thing by taking no
    `hasExplorer` term for it.
  */
  /*
    Tex's chat is the person's own, not the open workspace's, so the tab is
    there in every workspace they open, always on their personal workspace's
    chat (Dev2, 2026-11-19: it was missing from a shared workspace). Not on
    the demo, and not for someone without a personal workspace.
  */
  const tex = texChatTarget(data);
  /*
    Past meetings come from the person's own workspace, where meetings are
    filed by default, and from the one open, when that is another: a
    meeting filed into a shared workspace is listed while you are in it.
  */
  const own = ownPersonalContext(data.contexts);
  const open = data.contexts.find((c) => c.id === data.selectedContextId) ?? null;
  const pastFrom = data.demo
    ? null
    : [own, open]
        .filter((c): c is NonNullable<typeof c> => c !== null)
        .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i)
        .map((c) => ({ id: c.id, slug: c.slug }));
  return (
    data.demo && data.visitor?.meetings === undefined ? undefined : (
      <AsidePanel
        started={meetingsAt}
        meetings={meetingsOn}
        tex={tex}
        warmTex={warmTex}
        vault={vaultIn === null || data.demo ? null : { workspaceId: vaultIn }}
        vaultAt={vaultAt}
        computers={computersTarget(data, (href) => router.push(href))}
        texAt={texAt}
        /*
          The homepage's visitor and the demo get the Meetings tab alone:
          their demo meeting runs here, and no AI client acts for them.
          Approvals feeds the Tex chat's inline approval cards, and its count
          rides on the Tex tab; there is no Approvals tab.
        */
        approvals={data.demo ? undefined : approvals}
        onJoin={joinMeeting}
        onSearch={onSearch}
        texSeen={texSeen}
        pastFrom={pastFrom}
        onNewMeeting={onNewMeeting}
        resume={resume}
        /*
          A finished meeting's note, opened in the editor behind the
          panel. `noteEditorHref` builds a console address out of the
          record's own two halves, so this is the ordinary "open a note"
          the console already does rather than a route of this feature's.
        */
        onOpenNote={
          data.visitor?.meetings !== undefined
            ? (_href, path) => data.visitor?.meetings?.openNote(path)
            : data.demo
              ? null
              : (href) => router.push(href)
        }
      />
    )
  );
}

export function consoleExplorer({
  browsing,
  data,
  contextLabel,
  treePick,
  setTreePick,
  tabs,
  setTreeOverlay,
  switcherProps,
  router,
  setBarDialog,
}: {
  browsing: boolean;
  data: ConsoleData;
  contextLabel: string;
  treePick: TreePick;
  setTreePick: Dispatch<SetStateAction<TreePick>>;
  tabs: ReturnType<typeof useTabs>;
  setTreeOverlay: Dispatch<SetStateAction<boolean>>;
  switcherProps: ComponentProps<typeof SwitcherMenu>;
  router: ConsoleRouter;
  /** The console's dialogs, where right-click Share goes: one share sheet for the tree, the toolbar and the keys. */
  setBarDialog: Dispatch<SetStateAction<Dialog>>;
}) {
  return (
    browsing ? (
      <Explorer
        files={data.files}
        contextLabel={contextLabel}
        settingUp={layoutWriting(data.storage, Date.now())}
        pick={treePick}
        onPickChange={setTreePick}
        /*
          The foot line and the tree's dots. Absent on the demo console,
          which has no control plane — the column then ends at the counts
          line, exactly as it did before this existed.
        */
        activity={data.activity}
        // The tree's agent squares and the foot's "N agents active".
        agents={data.agents}
        personal={selectedContext(data)?.kind === "personal"}
        dataSource={dataSourceOffered(selectedContext(data)?.kind, data.files.canEdit)}
        onStartBusiness={() => router.push(NEW_WORKSPACE_ROUTE)}
        /*
          **No `vault` and no `vaultDetail` any more, and the line they
          composed has not been deleted — it has moved.**

          They were the phone's: the context's name with a chevron and a
          gear, and under it `binding · index · counts`. The line existed
          on a phone because **the status bar does not** — at `compact` the
          frame draws a bottom toolbar and no status strip
          (`features/app/frame.ts`), so without it the only way to learn
          how far a backfill had got was to open settings, which is the
          state that made a stuck backfill and a working one look the same
          for hours.

          A phone has no file tree now, so that footer has no supplier and
          the three facts needed a surface that still exists. They are the
          foot of the context's own page — `features/console/files/contextFoot.ts`
          composes them and `FolderView` draws them — and this component
          is a pointer-layout column, where the top bar's chips and the
          status strip already say all three.
        */
        onOpenPinned={(path) => {
          data.files.select(path);
          tabs.pin(path);
        }}
        onOverlayChange={setTreeOverlay}
        onShare={(path) => setBarDialog({ kind: "share", path })}
        /*
          You, at the foot of the column: the account button, and behind it
          the workspaces, Settings and Sign out. Discord's shape, which the
          owner asked for on 2026-09-26 in place of the title bar's chip and
          the row of recent-workspace marks that used to sit here — see
          `SwitcherMenu`'s header. When the tree is folded away, `AppFrame`
          draws the same menu behind an avatar in the status bar instead.

          `phone` is not a condition here. A phone has no file tree at all
          (`features/app/frame.ts`), so this slot has no supplier at that
          density and the account sheet in its top-left slot (this same
          component, `trigger="phone"`) is its answer.
        */
        workspaces={<SwitcherMenu {...switcherProps} />
        }
      />
    ) : undefined
  );
}

export function consoleBottomBar({
  browsing,
  data,
  setPaletteOpen,
  setSearchScope,
  canCreate,
  setBarDialog,
  noteOpen,
  mapOpen = false,
}: {
  browsing: boolean;
  /** The live map is open: it has its own sheet at the bottom, and no bar goes under it. */
  mapOpen?: boolean;
  data: ConsoleData;
  setPaletteOpen: Dispatch<SetStateAction<boolean>>;
  setSearchScope: (scope: string | null) => void;
  canCreate: boolean;
  setBarDialog: Dispatch<SetStateAction<Dialog>>;
  /**
   * A note is on screen, which on a phone has no bar under it (Quiet, approved by the owner on 2026-12-22): the words
   * run to the bottom of the glass. Share is in the bar over the note, and New note and Move are rows behind its •••.
   */
  noteOpen: boolean;
}) {
  return (
    browsing && !mapOpen && !noteOpen ? (
      <ConsoleBottomBar
        data={data}
        onSearch={(scope) => {
          setSearchScope(scope);
          setPaletteOpen(true);
        }}
        onCreate={
          canCreate ? (folder) => setBarDialog({ kind: "create", folder }) : null
        }
        onAskWhere={() => setBarDialog({ kind: "newNoteWhere" })}
      />
    ) : undefined
  );
}

/** What the phone shell's drawer beside a note needs to hold that chat; `null` where there is none. */
export function texBeside({
  data,
  approvals,
  router,
  texSeen,
}: {
  data: ConsoleData;
  approvals: ConsoleAside["approvals"];
  router: ConsoleRouter;
  texSeen: () => SeenBody | null;
}) {
  const target = texChatTarget(data);
  return target === null ? null : { ...target, approvals, seen: texSeen, onOpenNote: (href: string) => router.push(href) };
}

/**
 * Whose computers the rail's Computers panel lists and adds to, offered exactly where the person's Tex chat is
 * (`texChatTarget`): the shared workspace that is open, where its role may add one (`mayOwnTexMachine` in the control
 * plane), because a computer works only for the workspace it was added to; anywhere else, their own personal one.
 * `handle` is always their own, which their computers' full pages are addressed by.
 */
export function computersTarget(data: Pick<ConsoleData, "demo" | "contexts" | "endpoint" | "selectedContextId">, open: (href: string) => void): ComputersTarget | null {
  const tex = texChatTarget(data);
  const own = ownPersonalContext(data.contexts);
  if (tex === null || own === null) return null;
  const here = data.contexts.find((c) => c.id === data.selectedContextId);
  if (here?.kind !== "shared" || (here.role !== "owner" && here.role !== "editor")) return { ...tex, handle: own.slug, open };
  return { ...tex, workspaceId: here.id, handle: own.slug, sharedName: here.displayName, open };
}

/** The person's own Tex chat, whichever workspace is open; null on the demo or with no personal workspace. */
export function texChatTarget(
  data: Pick<ConsoleData, "demo" | "contexts" | "endpoint">,
): { workspaceId: string; endpoint: string } | null {
  const own = ownPersonalContext(data.contexts);
  return !data.demo && own !== null ? { workspaceId: own.id, endpoint: data.endpoint } : null;
}
