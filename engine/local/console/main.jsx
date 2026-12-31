import { localContexts, selectWorkspace } from "./catalog.mjs";
import { Device, DevicePage, Notes } from "./device";
import { untitledName } from "@app/console/files/untitled";
import { useWrites } from "./writes";
import { ensureMarkdown } from "@app/console/files/paths";
import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "@app/design/theme";
import { ConsoleFrame } from "@app/console/ConsoleFrame";
import { BrowsePane } from "@app/console/panes/BrowsePane";
import { useVisitorConsoleData } from "@app/home/useVisitorConsoleData";
import { useStaticFileBrowser } from "@app/console/files/useDemoFileBrowser";
import { setHomeView } from "@app/console/home/homeView";
import { editorReducer, emptyEditor } from "@app/console/files/editor";
import { knownNotePaths } from "@app/console/files/paths";
import { localFiles } from "../web/adapter.mjs";
import "./local.css";
const empty = {
  listings: {},
  notes: Object.create(null),
  defaultExpanded: [],
  defaultSelection: null,
  readOnlyReason: "This copy is read-only.",
};
const noop = () => {};
const router = {
  push: noop,
  replace: noop,
  setParams: noop,
  back: noop,
  canGoBack: () => false,
};
const params = {
  openSettingsSection: null,
  checkoutReturn: null,
  connectAgent: null,
};
setHomeView("folders");
function Workspace({ ws, request, guard, ctx }) {
  const api = useMemo(
    () =>
      localFiles(
        (command) => request("execute", { id: ws.id, command }),
        ws.id,
      ),
    [ws.id, request],
  );
  const base = useStaticFileBrowser(empty, ws.id);
  const [listings, setListings] = useState(Object.create(null));
  const [selected, setSelected] = useState({ path: null, editor: emptyEditor });
  const [expanded, setExpanded] = useState(new Set());
  const [notice, say] = useState("");
  const { attach, setDraft, save, send, versionFor } = useWrites(
    ws,
    request,
    setSelected,
    say,
    guard,
    api,
  );
  const generation = useRef(0);
  const [renamed, setRenamed] = useState(null);
  const pages = useMemo(() => new Map(), [api]);
  const list = useCallback(
    (path) => {
      if (!pages.has(path))
        pages.set(
          path,
          api
            .listFiles({ workspaceId: ws.id, path })
            .then((page) => {
              page.entries = page.entries.map((e) => ({
                ...e,
                readOnly: false,
              }));
              setListings((old) =>
                Object.assign(Object.create(null), old, { [path]: page }),
              );
              return page;
            })
            .catch((e) => {
              pages.delete(path);
              throw e;
            }),
        );
      return pages.get(path);
    },
    [api, pages, ws],
  );
  const ensureListing = useCallback(
    (path) => {
      list(path).catch(() => say("Couldn’t load this folder."));
    },
    [list],
  );
  useEffect(() => ensureListing(""), [ensureListing]);
  const deselect = useCallback(() => {
    if (guard.current) return false;
    attach(null);
    generation.current++;
    setSelected({ path: null, editor: emptyEditor });
    setHomeView("folders");
    return true;
  }, []);
  const select = useCallback(
    (path) => {
      if (!path) return deselect();
      const ticket = ++generation.current;
      (async () => {
        if (guard.current && !(await save())) return;
        if (ticket !== generation.current) return;
        say("Opening…");
        const dirs = path.split("/");
        dirs.pop();
        const ancestors = dirs.map((_, i) => dirs.slice(0, i + 1).join("/"));
        const page = await list(dirs.join("/"));
        const entry = page.entries.find((e) => e.path === path);
        if (!entry) throw Error();
        let editor = emptyEditor,
          opened = null;
        if (entry.kind === "folder") await list(path);
        else {
          const note = await api.readNote({ workspaceId: ws.id, path });
          if (!note) throw Error();
          opened = note;
          editor = editorReducer(emptyEditor, {
            type: "opened",
            note: { ...note, readOnly: !ws.editable },
          });
        }
        if (ticket !== generation.current || guard.current) return;
        attach(opened);
        ancestors.forEach(ensureListing);
        setExpanded((prev) => new Set([...prev, ...ancestors]));
        setSelected({ path, editor });
        say("");
      })().catch(() => {
        if (ticket === generation.current) say("Couldn’t open this item.");
      });
      return true;
    },
    [api, deselect, list, ws, ensureListing, guard, save, attach],
  );
  const toggleFolder = useCallback(
    (path) => {
      ensureListing(path);
      setExpanded((old) => {
        const n = new Set(old);
        if (n.has(path)) n.delete(path);
        else n.add(path);
        return n;
      });
    },
    [ensureListing],
  );
  const search = useCallback(
    async (text, prefix) => {
      const rows = text.trim()
        ? await api.search({ workspaceId: ws.id, text: text.trim(), prefix })
        : [];
      return {
        hits: rows.map((r) => ({ path: r.path, title: r.name, snippets: [] })),
        indexMissing: false,
        indexIncomplete: false,
        reducedRecall: false,
        reducedRecallNotes: [],
      };
    },
    [api, ws],
  );
  const links = useMemo(() => knownNotePaths(listings), [listings]);
  const make = async (folder, name, kind = "note") => {
    if (!ws.editable || (guard.current && !(await save()))) return;
    try {
      let parent;
      if (folder) {
        parent = (await api.resolve(folder))?.id;
        if (!parent) throw Error();
      }
      const node = await send({
        op: "create",
        parent,
        kind,
        name: kind === "note" ? ensureMarkdown(name) : name,
        private: !folder,
        markdown: kind === "note" ? "" : undefined,
      });
      pages.delete(folder);
      await list(folder);
      select(node.path);
    } catch {
      say("Couldn’t create this item. Check the name and try again.");
    }
  };
  const reshape = async (path, name, destination) => {
    if (!ws.editable || (guard.current && !(await save()))) return;
    try {
      const node = await api.resolve(path);
      if (!node) throw Error();
      const parent = destination ? (await api.resolve(destination))?.id : null;
      if (destination && !parent) throw Error();
      const expected = versionFor(node);
      const moved = await send({
        op: "move",
        id: node.id,
        expected,
        parent,
        name: node.kind === "note" ? ensureMarkdown(name) : name,
      });
      const target =
        selected.path === path || selected.path?.startsWith(path + "/")
          ? moved.path + selected.path.slice(path.length)
          : moved.path;
      setRenamed((last) => ({
        id: (last?.id ?? 0) + 1,
        from: selected.path?.startsWith(path + "/") ? selected.path : path,
        to: target,
      }));
      pages.clear();
      api.invalidate();
      setListings(Object.create(null));
      setExpanded(new Set());
      await list("");
      select(target);
    } catch {
      say("Couldn’t move this item. Check for a duplicate name or reload.");
    }
  };
  const unsupported = () =>
    say("This action is unavailable in the device prototype.");
  const files = {
    ...base,
    rename: (path, name) =>
      reshape(path, name, path.split("/").slice(0, -1).join("/")),
    move: (path, destination) =>
      reshape(path, path.split("/").pop(), destination),
    archive: unsupported,
    destroy: unsupported,
    archiveMany: unsupported,
    destroyMany: unsupported,
    createDrawing: unsupported,
    duplicate: unsupported,
    copy: unsupported,
    cut: unsupported,
    paste: unsupported,
    copyTo: unsupported,
    renamed,
    moveMany: (paths, destination) =>
      paths.length === 1
        ? reshape(paths[0], paths[0].split("/").pop(), destination)
        : say("Move one item at a time on this device."),
    moveToContext: unsupported,
    copyManyTo: unsupported,
    canEdit: ws.editable,
    readOnlyReason: ws.editable ? undefined : base.readOnlyReason,
    setDraft,
    save,
    flushAutosave: () => {
      if (guard.current) save();
      return guard.current;
    },
    createNote: (folder, name) => make(folder, name),
    createFolder: (folder, name) => make(folder, name, "folder"),
    createUntitled: (folder, kind) =>
      kind === "note" || kind === "folder"
        ? make(folder, untitledName(listings, folder, kind, new Date()), kind)
        : say("Only Markdown notes are available locally."),
    listings,
    expanded,
    select,
    deselect,
    selectedPath: selected.path,
    editor: selected.editor,
    loading: !listings[""],
    toggleFolder,
    collapseAll: () => setExpanded(new Set()),
    ensureListing,
    linkPaths: links,
    search,
    openSearchResult: noop,
    readRaw: async (path) => api.readNote({ workspaceId: ws.id, path }),
  };
  const data = useVisitorConsoleData(
    files,
    {
      signedIn: false,
      signIn: noop,
      openApp: noop,
      linkFor: () => null,
      copy: async () => false,
    },
    null,
    undefined,
    null,
    ctx,
  );
  data.visitor = {};
  data.viewer = { name: "Local", detail: "On this device", initial: "L" };
  data.endpoint = "";
  const route = useMemo(
    () => ({
      kind: "context",
      slug: ctx.slug,
      view: "browse",
    }),
    [ctx.slug],
  );
  return (
    <Notes.Provider value={{ send, select }}>
      <div
        id="note-status"
        role="status"
        className={
          ["Saving…", "Saved on this device", "Opening…"].includes(notice)
            ? "spoken"
            : ""
        }
      >
        {notice}
      </div>
      <ConsoleFrame data={data} route={route} router={router} params={params}>
        <BrowsePane data={data} />
      </ConsoleFrame>
    </Notes.Provider>
  );
}
const nativeDevice = window.location.href === "tauri://localhost/";
function App() {
  const guard = useRef(false);
  const [session, setSession] = useState(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState(null);
  const [code, setCode] = useState("");
  const request = useMemo(() => {
    if (!session) return null;
    return session.request;
  }, [session]);
  const refresh = async (request, id) => {
    const { owner, spaces, unavailable, selected } = await request("catalog", {});
    // A native request can arrive while the user types or a save is pending.
    if (guard.current && !(await window.flushLocalNote?.())) return;
    if (guard.current) return;
    const ws = selectWorkspace(spaces, selected, id);
    setSession({ owner, spaces, ws, request });
    if (page === "new" || (nativeDevice && !id)) setPage(null);
    setError(
      unavailable
        ? "Some workspaces are incomplete. Restore them from your backup."
        : "",
    );
  };
  const login = async (token) => {
    const call = async (op, args) => {
      if (nativeDevice) {
        try {
          return await window.__TAURI_INTERNALS__.invoke("device_request", {
            op,
            args,
          });
        } catch (status) {
          throw Object.assign(Error("Local request failed"), { status });
        }
      }
      const r = await fetch("/" + op, {
        method: "POST",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(args),
      });
      if (r.status === 401 && op !== "catalog" && !guard.current)
        location.reload();
      if (!r.ok)
        throw Object.assign(Error("Request unavailable"), { status: r.status });
      const data = await r.json();
      return op === "execute" ? data.result : data;
    };
    try {
      await refresh(call, nativeDevice ? undefined : "supa-local");
    } catch {
      setError("Check the access code and try again.");
    }
  };
  // The isolated desktop preload exposes only a boolean. The shell supplies
  // authorization for this window's local requests outside the renderer.
  const desktop = window.contextLocalDesktop === true;
  useEffect(() => {
    if (desktop) void login("desktop");
  }, [desktop]);
  useEffect(() => {
    if (!nativeDevice || !request) return;
    const hosted = () => {
      refresh(request).catch(() => setError("Couldn’t open the workspace."));
    };
    window.addEventListener("workspace-hosted", hosted);
    return () => window.removeEventListener("workspace-hosted", hosted);
  }, [request, page]);
  useEffect(() => {
    if (!session || session.owner) return;
    let live = true;
    const check = () =>
      request("catalog", {}).catch(() => {
        if (live) location.reload();
      });
    const timer = setInterval(check, 2000);
    window.addEventListener("focus", check);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [session]);
  if (!session && desktop)
    return (
      <section className="local login">
        {error ? (
          <>
            <p role="alert">Couldn’t connect to the local engine.</p>
            <button onClick={() => location.reload()}>Retry</button>
          </>
        ) : (
          <p role="status">Opening workspace…</p>
        )}
      </section>
    );
  if (!session)
    return (
      <section className="local login">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void login(e.target.elements.token.value.trim());
            e.target.reset();
          }}
        >
          <small>Context · On this device</small>
          <h1>Open a workspace</h1>
          <label>
            Local access code
            <input name="token" type="password" autoComplete="off" required />
          </label>
          <button>Open workspace</button>
          <p role="alert">{error}</p>
        </form>
      </section>
    );
  const { owner, spaces, ws } = session;
  const create = async (name, importing = false) => {
    if (guard.current) return;
    try {
      const { id } = await request(importing ? "import" : "create", {
        name,
      });
      setCode("");
      await refresh(request, id);
    } catch (e) {
      if (e.status === 499) return;
      setError(
        e.status === 409
          ? "Choose a unique workspace name."
          : importing
            ? "Couldn’t copy this workspace. Choose a valid Context workspace.sqlite file and check free disk space."
            : "Check the name and available disk space.",
      );
    }
  };
  const access = async () => {
    try {
      const { code } = await request("access", {
        id: ws.id,
        allow: !ws.online,
      });
      setCode(code || "");
      await refresh(request, ws.id);
    } catch {
      setError("Couldn’t change access. Check the device and try again.");
    }
  };

  if (!ws)
    return <DevicePage page="new" nativeDevice error={error} create={create} />;
  const contexts = localContexts(spaces);
  const open = (next) => {
    if (next && guard.current)
      return setError("Finish saving before continuing.");
    setPage(next);
    setError("");
    setCode("");
  };
  const switchTo = (slug) => {
    if (guard.current)
      return setError("Finish saving before switching workspaces.");
    const target = spaces[contexts.findIndex((c) => c.slug === slug)];
    if (!target) return;
    open(null);
    setSession({ ...session, ws: target });
  };
  return (
    <Device.Provider value={{ contexts, owner, switchTo, open }}>
      <div className="console" data-workspace={ws.id}>
        <Workspace
          key={ws.id}
          ws={ws}
          request={request}
          guard={guard}
          ctx={contexts.find((c) => c.id === ws.id)}
        />
      </div>
      {page ? (
        <DevicePage
          {...{
            page,
            ws,
            create,
            access,
            code,
            error,
            desktop,
            nativeDevice,
            request,
          }}
          close={() => open(null)}
          hide={() => setCode("")}
        />
      ) : (
        error && (
          <div role="alert" onClick={() => setError("")}>
            {error}
          </div>
        )
      )}
    </Device.Provider>
  );
}
createRoot(document.getElementById("root")).render(
  <SafeAreaProvider>
    <ThemeProvider scheme={nativeDevice ? undefined : "light"}>
      <App />
    </ThemeProvider>
  </SafeAreaProvider>,
);
