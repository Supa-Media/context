# App and console — a live mock that looks like the app

The worked example for [live mocks](./live-mocks.md): the Projects folder page
drawn with the look kit (`window.ContextUI`, served by `context-embed` at
`/kit/context-ui.js` and written into every mock). Copy the fence below into a
note to see it run: Desktop opens on a 1440 by 900 window with the explorer,
the rail, the status bar and the + button; Mobile shows the phone's page.
List and Board switch views; in List, a column's name sorts by it (again to
reverse); a row or a card opens its detail beside the list (a sheet on a
phone), and its close button shuts it. The page follows the viewer's theme.

Everything on it is a kit component fed plain data, so a mock of another page
starts from the same pieces: `App`, `Sidebar`, `Page`, `NoteHeader` (with its
List/Board `tabs`), `StatStrip`, `List` (with a sortable `head`), `Board`,
`Detail`, `Beside`, and the glyphs (`StatusDot`, `StatusPill`, `Priority`,
`Face`, `Meter`). `mount` keeps the state and draws again on `set`.

```html-preview desktop
<div id="app"></div>
<script>
const { h, mount, App, Sidebar, Page, NoteHeader, StatStrip, List, Board, Detail, Beside, StatusPill, StatusDot, Priority, Face, Meter, statusGroup } = ContextUI;

const COLUMNS = ["Planned", "In progress", "Review", "Done"];
const PROJECTS = [
  { id: "p1", name: "Live mocks at device sizes", status: "In progress", owner: "Sam", area: "App", percent: 60, priority: 1, tag: "Design", due: "Dec 12", estimate: "M",
    subtasks: [{ name: "Desktop and Mobile switch", status: "Done", owner: "Sam" }, { name: "Full screen above the app", status: "In progress", owner: "Dev" }, { name: "Pins per device", status: "Planned" }],
    body: ["Mocks render in a real 1440 by 900 desktop or a 390 by 844 phone, and full screen covers the whole window.", "The kit makes every mock look like the app."] },
  { id: "p2", name: "Calendar in the side panel", status: "Review", owner: "Dev", area: "App", percent: 90, priority: 2, tag: "Calendar", due: "Dec 8", estimate: "S",
    subtasks: [{ name: "Week view", status: "Done", owner: "Dev" }, { name: "Invite a guest", status: "Review", owner: "Dev" }], body: ["Calendar opens below the rail's divider, as a side panel."] },
  { id: "p3", name: "Download as folders, faster", status: "Planned", owner: "Ada", area: "Storage", percent: 0, priority: 2, tag: "Export", due: "Jan 9", estimate: "L",
    subtasks: [{ name: "Stream the zip", status: "Planned" }], body: ["Export streams from the workspace object instead of building the zip in memory."] },
  { id: "p4", name: "Tex group chat homes", status: "Done", owner: "Sam", area: "Tex", percent: 100, priority: 3, tag: "Tex", due: "Nov 30", estimate: "M",
    subtasks: [{ name: "Sealed home", status: "Done", owner: "Sam" }], body: ["Each group chat keeps its memory sealed under tex/groups/."] },
  { id: "p5", name: "Search ranking across workspaces", status: "Planned", owner: "Lin", area: "Search", percent: 10, priority: 1, tag: "Search", due: "Jan 20", estimate: "L",
    subtasks: [], body: ["Rank results from every workspace a person can reach."] },
  { id: "p6", name: "Website custom domains", status: "In progress", owner: "Ada", area: "Websites", percent: 35, priority: 0, tag: "Web", due: "Dec 15", estimate: "M",
    subtasks: [{ name: "Verify the domain", status: "Done", owner: "Ada" }, { name: "Issue certificates", status: "In progress", owner: "Ada" }], body: ["A workspace's website on its own domain."] },
  { id: "p7", name: "Meeting summaries with charts", status: "Review", owner: "Lin", area: "Meetings", percent: 80, priority: 2, tag: "Meetings", due: "Dec 10", estimate: "S",
    subtasks: [{ name: "Chart fences", status: "Done", owner: "Lin" }], body: ["Summaries draw their numbers as charts."] },
  { id: "p8", name: "Agent Mail threads", status: "Done", owner: "Dev", area: "Mail", percent: 100, priority: 3, tag: "Mail", due: "Nov 21", estimate: "S",
    subtasks: [], body: ["Agent Mail groups a conversation into one thread."] },
];
const HEAD = [{ key: "name", label: "Name" }, { key: "status", label: "Status", width: 96 }, { key: "percent", label: "Done", width: 92 }, { key: "owner", label: "Owner", width: 84 }];
const ORDER = { name: (p) => p.name.toLowerCase(), status: (p) => COLUMNS.indexOf(p.status), percent: (p) => p.percent, owner: (p) => p.owner };

function sorted(rows, sort) {
  const key = ORDER[sort.key] || ORDER.name;
  const dir = sort.dir === "desc" ? -1 : 1;
  return rows.slice().sort((a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : 0));
}

const cell = (width, child) => h("span", { style: { width: width + "px", display: "inline-flex", justifyContent: "flex-end" } }, child);

function detail(project, close) {
  return Detail({
    crumb: "Projects",
    title: project.name,
    onClose: close,
    fields: [
      ["Status", h("span", { style: { display: "inline-flex", gap: "8px", alignItems: "center" } }, StatusDot(project.status), project.status)],
      ["Priority", h("span", { style: { display: "inline-flex", gap: "8px", alignItems: "center" } }, Priority({ level: project.priority }), ["Urgent", "High", "Medium", "Low"][project.priority])],
      ["Done", Meter({ percent: project.percent })],
      ["Owner", h("span", { style: { display: "inline-flex", gap: "8px", alignItems: "center" } }, Face({ name: project.owner, size: "small" }), project.owner)],
      ["Area", project.area],
      ["Due", project.due],
    ],
    subtasks: project.subtasks,
    body: project.body,
  });
}

function view(state, set) {
  const open = PROJECTS.find((p) => p.id === state.open) || null;
  const choose = (item) => set({ open: state.open === item.id ? null : item.id });
  const counts = COLUMNS.map((name) => ({ value: PROJECTS.filter((p) => p.status === name).length, label: name, status: name }));
  const content =
    state.view === "List"
      ? List({
          head: HEAD,
          sort: state.sort,
          onSort: (key) => set({ sort: { key, dir: state.sort.key === key && state.sort.dir === "asc" ? "desc" : "asc" } }),
          rows: sorted(PROJECTS, state.sort),
          selected: state.open,
          onOpen: choose,
          columns: [(p) => cell(96, StatusPill(p.status)), (p) => cell(92, Meter({ percent: p.percent })), (p) => cell(84, h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center" } }, Face({ name: p.owner, size: "small" }), h("span", { class: "cx-meta" }, p.owner)))],
        })
      : Board({
          columns: COLUMNS.map((name) => ({ name, cards: PROJECTS.filter((p) => p.status === name).map((p) => ({ ...p, area: undefined, estimate: undefined })) })),
          selected: state.open,
          onOpen: choose,
          ownerName: true,
        });
  const page = Page({
    wide: open !== null,
    width: state.view === "Board" ? 1040 : undefined,
    children: [
      NoteHeader({
        title: "Projects",
        tabs: { items: ["List", "Board"], value: state.view, onChange: (value) => set({ view: value }) },
        lede: "Short initiatives with an end state. One folder per project; the board is their status.",
      }),
      StatStrip(counts),
      open ? Beside({ main: content, panel: detail(open, () => set({ open: null })) }) : content,
    ],
  });
  return App({
    title: "Sam's workspace",
    path: "/ projects",
    sidebar: Sidebar({
      items: [
        { label: "inbox", folder: true },
        { label: "projects", folder: true, open: true, selected: true },
        ...PROJECTS.slice(0, 5).map((p) => ({ label: p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), icon: "file", depth: 1 })),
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
