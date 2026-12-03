/**
 * What the Data page's two buttons make, shared with the Areas page's metric
 * picker so "New metric…" and "Connect a source" there do exactly what they
 * do on the Data page: New metric opens the metric builder (`MetricBuilder.tsx`,
 * boards 04 and 04b), which writes one metric note in the data folder's
 * `metrics/` and opens it; Connect a source offers
 * Send from your code, which writes the source's `about.md` and its first
 * sheet, then opens the key dialog, and Fetch from a URL, which writes them,
 * opens the source's page and arms its sync (`ConnectSource.tsx`,
 * `useSourceSync.ts`).
 *
 * Writes go through the console's own create (`TaskHost.io`), so they are
 * the writer's notes like any other; each is absent for someone who may not
 * make it, and its button is not drawn.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useOptionalConsoleData } from "../../ConsoleDataContext";
import { selectedContext } from "../../types";
import { dataFolderNow } from "../jobIcons/jobFoldersNow";
import type { FolderPageHost } from "../folderPage/useFolderPage";
import { SheetSourcesDialog } from "../sheet/SheetSources";
import { ConnectSourceDialog } from "./ConnectSource";
import { APP_NAMES, appFolderFiles, githubSourceFiles, slugOf, startingFormula, type AppSourceFiles, type ConnectApp, type PushSourceFiles, type UrlSourceFiles } from "./dataWrites";
import type { GithubFlow } from "./GithubConnect";
import { openGithubInstall } from "./githubSync";
import { forgetShopify, goToShopify, NO_SHOPIFY_APP, recalledShopifyInstall, rememberShopifyConnect, SHOPIFY_INSTALL_KEY, type ShopifyFlow } from "./shopifySync";
import { MetricBuilderDialog } from "./MetricBuilder";
import { builtInSheets, metricsFolderOf, textOf, type DataSource } from "./sources";
import { useSourceSyncs } from "./useSourceSync";
import type { SyncState } from "./words";
import type { DataWorkspace, Listings } from "./useDataWorkspace";
import { dataFolderAbsent } from "./absentDataFolder";

export interface DataMaking {
  readonly newMetric?: () => void;
  readonly connect?: () => void;
  /** Whether this reader may make a key, the source page's New key. */
  readonly mayKey: boolean;
  readonly workspaceId: string | null;
  readonly openKey: (path: string, columns: readonly string[]) => void;
  /** A url source's sync state, by its folder (`useSourceSync.ts`). */
  readonly syncOf: (folder: string) => SyncState | undefined;
  /** Sync now on a url source's page: arms it and runs it at once. Absent for who may not. */
  readonly syncNow?: (source: DataSource) => void;
  /** Connect again on an app source's page: its form, over the page. Absent for anyone but an owner. */
  readonly reconnect?: (app: ConnectApp | "github") => void;
  /** Disconnect on an app source's page: its key forgotten, its sync stopped. Absent for anyone but an owner. */
  readonly disconnect?: (app: ConnectApp | "github") => void;
  /** Repositories… on GitHub's page: the picker (board 02c). Absent for anyone but an owner on the web. */
  readonly githubRepos?: () => void;
  /** The Connect a source and key dialogs, when open. */
  readonly dialogs: ReactNode;
}

type Dialog = null | { kind: "connect"; start?: ConnectApp | "github" | "github-repos" } | { kind: "metric"; at: number } | { kind: "key"; path: string; columns: readonly string[] };

export function useDataMaking({
  host,
  listings,
  ws,
  compact,
  open,
  stay = false,
}: {
  host: FolderPageHost | undefined;
  listings: Listings | undefined;
  ws: Pick<DataWorkspace, "sources" | "sheets">;
  compact: boolean;
  open: (path: string) => void;
  /**
   * Stay on this page once a source is made, its key dialog over it: the
   * Areas page, which opening the source's folder would leave, and the key
   * dialog with it. The Data page opens the new source's page under it.
   */
  stay?: boolean;
}): DataMaking {
  const dataFolder = dataFolderNow();
  const metricsFolder = metricsFolderOf(dataFolder);
  const data = useOptionalConsoleData();
  const current = data === null ? null : selectedContext(data);
  const mayKey = current !== null && data?.demo !== true && (current.role === "owner" || current.role === "editor");
  const io = host?.tasks?.io;
  const [dialog, setDialog] = useState<Dialog>(null);
  /*
    The data folder and its `metrics/`, made first when there is none yet:
    what the sidebar's Data source… makes (`startDataSource`), through the
    same server call. Without it a brand-new workspace's first source was
    written into a folder that was not there.
  */
  const absent = listings !== undefined && dataFolderAbsent(listings.listingOf, dataFolder);
  const madeData = useRef(false);
  const ensureDataFolder = async (): Promise<string | null> => {
    if (!absent || madeData.current || io?.makeFolder === undefined) return null;
    try {
      await io.makeFolder(dataFolder);
      await io.makeFolder(metricsFolder);
    } catch {
      return "The data folder could not be made. Try again.";
    }
    madeData.current = true;
    host?.tasks?.refresh(["", dataFolder, metricsFolder]);
    return null;
  };
  const taken = useMemo(() => {
    const out = new Set<string>();
    for (const path of [dataFolder, metricsFolder, ...ws.sources.map((s) => s.folder)]) {
      for (const entry of listings?.listingOf(path)?.entries ?? []) out.add(entry.path);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.sources, listings, dataFolder, metricsFolder]);

  const newMetric = io === undefined || dataFolder === "" ? undefined : () => setDialog({ kind: "metric", at: Date.now() });

  /** The builder's Save: the note as the person's own, then its page. */
  const saveMetric = async (path: string, text: string): Promise<string | null> => {
    if (io === undefined) return "You can't add to this workspace.";
    const unmade = await ensureDataFolder();
    if (unmade !== null) return unmade;
    try {
      await io.create(path, text);
    } catch {
      return "The metric could not be saved. Try again.";
    }
    host?.tasks?.refresh([metricsFolder]);
    setDialog(null);
    open(path);
    return null;
  };

  const syncs = useSourceSyncs(ws.sources);
  const armSync = syncs.arm;
  /** Fetch from a URL: its about.md and empty sheet as the person's own notes, then armed, which runs it at once. */
  const makeUrlSource =
    armSync === undefined
      ? undefined
      : async (files: UrlSourceFiles): Promise<string | null> => {
          if (io === undefined) return "You can't add to this workspace.";
          const unmade = await ensureDataFolder();
          if (unmade !== null) return unmade;
          try {
            await io.create(files.about.path, files.about.text);
            await io.create(files.sheet.path, files.sheet.text);
          } catch {
            return "The source could not be made. Try again.";
          }
          host?.tasks?.refresh([dataFolder, files.folder]);
          setDialog(null);
          if (!stay) open(files.folder);
          // Its page says how the first run went, or why it could not be armed; nothing is undone either way.
          const why = await armSync(files.about.path);
          if (why !== null) host?.tasks?.say(why);
          return null;
        };

  const connectApp = syncs.connect;
  /** An app's Connect: its folder and sheet when they aren't there yet, then the key to the gateway, which runs it at once. */
  const makeAppSource =
    connectApp === undefined
      ? undefined
      : async (files: AppSourceFiles): Promise<string | null> => {
          if (io === undefined) return "You can't add to this workspace.";
          const unmade = await ensureDataFolder();
          if (unmade !== null) return unmade;
          try {
            if (files.about !== null) await io.create(files.about.path, files.about.text);
            if (files.sheet !== null) await io.create(files.sheet.path, files.sheet.text);
            for (const more of files.moreSheets) await io.create(more.path, more.text);
          } catch {
            return "The source could not be made. Try again.";
          }
          if (files.about !== null || files.sheet !== null || files.moreSheets.length > 0) host?.tasks?.refresh([dataFolder, files.folder]);
          const why = await connectApp(`${files.folder}/about.md`, files.key, files.account, files.client);
          if (why !== null) return why;
          setDialog(null);
          if (!stay) open(files.folder);
          return null;
        };

  const calls = syncs.github;
  // The values GitHub's flow reads at the moment it is run. Kept in a ref, so the flow below keeps its identity and
  // the picker's effect does not ask GitHub again on every redraw of this page.
  const latest = useRef({ ws, taken, host, stay, open, refresh: syncs.refresh, ensure: ensureDataFolder });
  latest.current = { ws, taken, host, stay, open, refresh: syncs.refresh, ensure: ensureDataFolder };
  /** GitHub's install: its folder and sheets when missing, GitHub's own page in a window, then the gateway finishes it. */
  const github: GithubFlow | undefined = useMemo(
    () =>
      calls === undefined || io === undefined || dataFolder === ""
        ? undefined
        : {
            begin: async (onStep) => {
              const { ws: now, taken: names, host: page, stay: staying, open: openSource, refresh, ensure } = latest.current;
              const unmade = await ensure();
              if (unmade !== null) return unmade;
              const made = githubSourceFiles(dataFolder, now.sources.find((source) => source.kind === "github") ?? null, names);
              try {
                for (const file of made.files) await io.create(file.path, file.text);
              } catch {
                return "The source could not be made. Try again.";
              }
              if (made.files.length > 0) page?.tasks?.refresh([dataFolder, made.folder]);
              const started = await calls.start(made.aboutPath);
              if (typeof started === "string") return started;
              const back = await openGithubInstall(started.url);
              if (back === "blocked") return "Your browser blocked GitHub's window. Allow pop-ups for Context, then try again.";
              if (back === "closed") return "GitHub's window closed before it was finished. Try again.";
              onStep?.("connecting");
              const why = await calls.finish(back);
              if (why !== null) return why;
              refresh();
              if (!staying) openSource(made.folder);
              return null;
            },
            repos: calls.repos,
            pick: async (names) => {
              const why = await calls.pick(names);
              if (why === null) latest.current.refresh();
              return why;
            },
          },
    [calls, io, dataFolder],
  );

  const shopifyCalls = syncs.shopify;
  const workspaceId = current?.id ?? null;
  const slug = current?.slug ?? null;
  // An install approved on Shopify and picked for this workspace on the callback page: its form opens by itself.
  const [pendingInstall] = useState(() => {
    const held = recalledShopifyInstall();
    return held?.pending !== undefined && held.store !== undefined && held.workspaceId !== undefined ? { pending: held.pending, store: held.store, workspaceId: held.workspaceId } : null;
  });
  const pendingHere = useMemo(() => (pendingInstall !== null && pendingInstall.workspaceId === workspaceId ? pendingInstall : null), [pendingInstall, workspaceId]);
  /**
   * Shopify's one-click: its folder and sheets when missing, then Shopify's approve page in this same tab (the
   * callback finishes it), or, for an install already approved on Shopify, the claim into that folder.
   */
  const shopify: ShopifyFlow | undefined = useMemo(
    () =>
      shopifyCalls === undefined || io === undefined || dataFolder === "" || workspaceId === null || slug === null
        ? undefined
        : {
            ...(pendingHere === null ? {} : { pendingStore: pendingHere.store }),
            begin: async (store, onStep) => {
              const { ws: now, taken: names, host: page, stay: staying, open: openSource, refresh, ensure } = latest.current;
              const unmade = await ensure();
              if (unmade !== null) return unmade;
              const made = appFolderFiles(dataFolder, "shopify", now.sources.find((source) => source.kind === "shopify") ?? null, names);
              try {
                for (const file of [made.about, made.sheet, ...made.moreSheets]) if (file !== null) await io.create(file.path, file.text);
              } catch {
                return "The source could not be made. Try again.";
              }
              if (made.about !== null || made.sheet !== null || made.moreSheets.length > 0) page?.tasks?.refresh([dataFolder, made.folder]);
              if (pendingHere !== null && store === pendingHere.store) {
                onStep?.("connecting");
                const why = await shopifyCalls.claim(`${made.folder}/about.md`, pendingHere.pending);
                if (why !== null) return why;
                forgetShopify(SHOPIFY_INSTALL_KEY);
                refresh();
                if (!staying) openSource(made.folder);
                return null;
              }
              const started = await shopifyCalls.start(`${made.folder}/about.md`, store);
              if (started === NO_SHOPIFY_APP) return { noApp: made.folder };
              if (typeof started === "string") return started;
              rememberShopifyConnect({ workspaceId, slug, folder: made.folder });
              goToShopify(started.url);
              return { redirected: true };
            },
          },
    [shopifyCalls, io, dataFolder, workspaceId, slug, pendingHere],
  );
  // Only on the Data page itself (the Areas page stays where it is).
  const opensPending = shopify?.pendingStore !== undefined && !stay;
  useEffect(() => {
    if (opensPending) setDialog({ kind: "connect", start: "shopify" });
  }, [opensPending]);

  const makeSource = async (files: PushSourceFiles): Promise<string | null> => {
    if (io === undefined) return "You can't add to this workspace.";
    const unmade = await ensureDataFolder();
    if (unmade !== null) return unmade;
    try {
      await io.create(files.about.path, files.about.text);
      await io.create(files.sheet.path, files.sheet.text);
    } catch {
      return "The source could not be made. Try again.";
    }
    host?.tasks?.refresh([dataFolder, files.folder]);
    const columns = files.sheet.text.trim().split(",").map((cell) => cell.split(":")[0] ?? cell);
    setDialog({ kind: "key", path: files.sheet.path, columns });
    if (!stay) open(files.folder);
    return null;
  };

  const dialogs = (
    <>
      {dialog?.kind === "connect" ? (
        <ConnectSourceDialog
          dataFolder={dataFolder}
          taken={taken}
          sheet={compact}
          onMake={makeSource}
          {...(makeUrlSource === undefined ? {} : { onMakeUrl: makeUrlSource })}
          {...(makeAppSource === undefined ? {} : { onConnectApp: makeAppSource })}
          {...(dialog.start === undefined ? {} : { start: dialog.start })}
          {...(github === undefined ? {} : { github })}
          {...(shopify === undefined ? {} : { shopify })}
          sources={ws.sources}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "metric" ? (
        <MetricBuilderDialog
          metricsFolder={metricsFolder}
          taken={taken}
          sources={ws.sources}
          sheets={ws.sheets}
          startFormula={startingFormula(ws.sources, ws.sheets)}
          sheet={compact}
          now={dialog.at}
          onSave={saveMetric}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "key" && current !== null ? (
        <SheetSourcesDialog workspaceId={current.id as Id<"workspaces">} path={dialog.path} columns={dialog.columns} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
  return {
    ...(newMetric === undefined ? {} : { newMetric }),
    ...(io === undefined || !mayKey || dataFolder === "" ? {} : { connect: () => setDialog({ kind: "connect" }) }),
    mayKey,
    workspaceId: current?.id ?? null,
    openKey: (path, columns) => setDialog({ kind: "key", path, columns }),
    syncOf: syncs.syncOf,
    ...(makeAppSource === undefined || dataFolder === "" ? {} : { reconnect: (app: ConnectApp | "github") => setDialog({ kind: "connect", start: app }) }),
    ...(github === undefined ? {} : { githubRepos: () => setDialog({ kind: "connect", start: "github-repos" }) }),
    ...(syncs.disconnect === undefined
      ? {}
      : {
          disconnect: (app: ConnectApp | "github") => {
            const forget = syncs.disconnect!;
            const name = app === "github" ? "GitHub" : APP_NAMES[app];
            void forget(app).then((why) => host?.tasks?.say(why ?? `${name} is disconnected. Its sheets stay as they are.`));
          },
        }),
    ...(armSync === undefined
      ? {}
      : {
          syncNow: (source: DataSource) => {
            void (async () => {
              // A sheet deleted by hand is made again, empty, before the sync is asked to fill it.
              const dataset = textOf(source.about?.properties.dataset);
              const sheets = builtInSheets(source.kind);
              const wanted = sheets !== null ? sheets.map((name) => `${source.folder}/${name}.csv`) : slugOf(dataset) === "" ? [] : [`${source.folder}/${slugOf(dataset)}.csv`];
              const missing = wanted.filter((sheetPath) => !source.datasets.some((each) => each.path === sheetPath));
              if (io !== undefined && missing.length > 0) {
                for (const sheetPath of missing) await io.create(sheetPath, "").catch(() => undefined);
                host?.tasks?.refresh([source.folder]);
              }
              const why = await armSync(source.aboutPath);
              if (why !== null) host?.tasks?.say(why);
            })();
          },
        }),
    dialogs,
  };
}
