# App and console — a live mock that looks like the app

The worked example for [live mocks](./live-mocks.md): the Projects folder page
drawn with the look kit (`window.ContextUI`, served by `context-embed` at
`/kit/context-ui.js` and written into every mock). Copy the fence below into a
note to see it run.

By default it draws only the page, as a note's own area shows it: the folder's
head with its List/Board switch, the Backlog box and the board (or the list).
A mock sits inside a note that already has the app's chrome round it, so the
kit leaves the chrome out unless a mock asks for it: set `SHELL` to `true` and
`App({ shell: true, ... })` draws the whole window, with the top bar, the
explorer, the right rail, the status bar and the + button (on Mobile, the top
bar and the page). `COUNTS` turns on the stat strip a projects folder shows
behind the Projects redesign.

Desktop opens on a 1440 by 900 window; Mobile shows the phone's page, with the
large title, the switch on its own line and the columns scrolling sideways.
List and Board switch views; in List, a column's name sorts by it (again to
reverse); a row or a card opens its detail beside the list (a sheet on a
phone), and its close button shuts it. The page follows the viewer's theme.

The data is the e2e fixture's projects folder (`apps/mobile/features/e2e/projects/projectsStore.ts`),
so the mock can be laid beside the real page and compared. Owners are faces by
handle: `Face({ handle: "@seyi" })` draws a bundled picture when the kit
carries one for that handle (`infra/embed-sandbox/kit/avatars/`), and
otherwise falls back as the app does: a person is a brush drawing on the ground
their handle picks, a bot (`bot: true`) its initial on a tile.

Everything on it is a kit component fed plain data, so a mock of another page
starts from the same pieces: `App`, `Page`, `NoteHeader` (with its List/Board
`tabs`), `StatStrip`, `List` (with a sortable `head`), `Board`, `Detail`,
`Beside`, and the glyphs (`StatusDot`, `StatusPill`, `Priority`, `Face`,
`Meter`); with the shell, `Sidebar`, `Rail`, `StatusBar` and `Fab`. `mount`
keeps the state and draws again on `set`.

```html-preview desktop
<div id="app"></div>
<script>
const { h, mount, App, Sidebar, Page, NoteHeader, StatStrip, List, Board, Detail, Beside, StatusPill, StatusDot, Priority, Face, Meter } = ContextUI;

// The page alone, as a note shows it. true: the whole window (explorer, rail, status bar, +).
const SHELL = false;
// The stat strip over a projects folder (the app draws it behind the Projects redesign).
const COUNTS = false;

const COLUMNS = ["To do", "In progress", "Finished"];
const PROJECTS = [
  { id: "cafe", name: "Café opening", status: "to do", owner: "@sayo", tag: "cafe", priority: null, due: "Nov 14",
    subtasks: [], body: ["Open a café on the corner by spring."] },
  { id: "portal", name: "Portal: the member portal redesign and the payments migration", status: "in progress", owner: "@shyoh", tag: "portal", priority: 0, due: "Oct 2",
    subtasks: [], body: ["One place for members to pay, book and read."] },
  { id: "togather", name: "Togather: first 1,000 active members", status: "in progress", owner: "@seyi", tag: "togather", priority: 1, done: 0, total: 1,
    subtasks: [{ name: "Togather early-adopter launch plan", status: "to do" }], body: ["Grow the community app to a thousand people who come back every week."] },
  { id: "search", name: "Context search that answers in one second on a phone", status: "in progress", owner: "@seyi", tag: "context", priority: 2, done: 0, total: 4,
    subtasks: [1, 2, 3, 4].map((n) => ({ name: `Search part ${n}`, status: "to do" })), body: ["Search every note on the device before the bucket answers."] },
  { id: "sharing", name: "Context sharing links for one folder", status: "in progress", owner: "@seyi", tag: "context", priority: 3, done: 1, total: 3,
    subtasks: [1, 2, 3].map((n) => ({ name: `Sharing part ${n}`, status: n === 1 ? "finished" : "to do" })), body: ["A link an owner mints and can revoke."] },
  { id: "retention", name: "Personal communication retention migration", status: "in progress",
    subtasks: [], body: ["Keep raw texts, emails and chat messages from the last three months in the inbox, and archive older ones by month."] },
  { id: "software", name: "Software rebuild of the booking engine", status: "in progress", owner: "@seyi", done: 3, total: 10,
    subtasks: Array.from({ length: 10 }, (_, n) => ({ name: `Booking engine step ${n + 1}`, status: n < 3 ? "finished" : "to do" })), body: ["Rewrite the booking engine so a week of bookings loads in a second."] },
  { id: "retreat", name: "Winter retreat", status: "finished", owner: "@sayo", subtasks: [], body: ["Done in January."] },
];
const BACKLOG = 2;
const word = (status) => COLUMNS.find((name) => name.toLowerCase() === status) || status;
const HEAD = [{ key: "name", label: "Name" }, { key: "status", label: "Status", width: 96 }, { key: "progress", label: "Done", width: 92 }, { key: "owner", label: "Owner", width: 84 }];
const ORDER = { name: (p) => p.name.toLowerCase(), status: (p) => COLUMNS.indexOf(word(p.status)), progress: (p) => (p.total ? p.done / p.total : -1), owner: (p) => p.owner || "~" };

function sorted(rows, sort) {
  const key = ORDER[sort.key] || ORDER.name;
  const dir = sort.dir === "desc" ? -1 : 1;
  return rows.slice().sort((a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : 0));
}

const cell = (width, child) => h("span", { style: { width: width + "px", display: "inline-flex", justifyContent: "flex-end" } }, child);
const inline = (...children) => h("span", { style: { display: "inline-flex", gap: "8px", alignItems: "center" } }, ...children);

function detail(project, close) {
  return Detail({
    crumb: "projects",
    title: project.name,
    onClose: close,
    fields: [
      ["Status", inline(StatusDot(word(project.status)), project.status)],
      ["Priority", inline(Priority({ level: project.priority }), project.priority === null || project.priority === undefined ? "None" : ["Urgent", "High", "Medium", "Low"][project.priority])],
      ["Done", project.total ? Meter({ done: project.done, total: project.total }) : "—"],
      ["Owner", project.owner ? inline(Face({ handle: project.owner, size: "small" }), project.owner) : "Nobody"],
      ["Due", project.due || "—"],
    ],
    subtasks: project.subtasks,
    body: project.body,
  });
}

function view(state, set) {
  const open = PROJECTS.find((p) => p.id === state.open) || null;
  const choose = (item) => set({ open: state.open === item.id ? null : item.id });
  const counts = COLUMNS.map((name) => ({ value: PROJECTS.filter((p) => word(p.status) === name).length, label: name, status: name }));
  const content =
    state.view === "List"
      ? List({
          head: HEAD,
          sort: state.sort,
          onSort: (key) => set({ sort: { key, dir: state.sort.key === key && state.sort.dir === "asc" ? "desc" : "asc" } }),
          rows: sorted(PROJECTS, state.sort),
          selected: state.open,
          onOpen: choose,
          columns: [
            (p) => cell(96, StatusPill(word(p.status))),
            (p) => cell(92, p.total ? Meter({ done: p.done, total: p.total }) : null),
            (p) => cell(84, Face({ handle: p.owner, size: "small" })),
          ],
        })
      : Board({
          backlog: { count: BACKLOG },
          columns: COLUMNS.map((name) => ({ name, cards: PROJECTS.filter((p) => word(p.status) === name) })),
          selected: state.open,
          onOpen: choose,
        });
  const page = Page({
    wide: open !== null,
    children: [
      NoteHeader({
        title: "projects",
        tabs: { items: ["List", "Board"], value: state.view, onChange: (value) => set({ view: value }) },
        lede: "Short initiatives with an end state. One folder per project; the board is their status.",
      }),
      COUNTS ? StatStrip(counts) : null,
      open ? Beside({ main: content, panel: detail(open, () => set({ open: null })) }) : content,
    ],
  });
  if (!SHELL) return App({ main: page });
  return App({
    shell: true,
    title: "Seyi's workspace",
    path: "/ projects",
    sidebar: Sidebar({
      items: [
        { label: "inbox", folder: true },
        { label: "projects", folder: true, open: true, selected: true },
        ...PROJECTS.slice(0, 5).map((p) => ({ label: p.id, folder: true, depth: 1 })),
        { label: "areas", folder: true },
        { label: "resources", folder: true },
        { label: "archive", folder: true },
        { label: "todo.md", icon: "file" },
      ],
    }),
    main: page,
  });
}

mount("#app", view, { view: "Board", sort: { key: "name", dir: "asc" }, open: null });
</script>
```
