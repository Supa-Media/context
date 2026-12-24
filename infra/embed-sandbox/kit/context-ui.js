/*
  window.ContextUI: Context's own pieces for a live mock, as DOM, drawn with
  the `.cx-*` classes of components.css (docs/decisions/app-and-console/live-mocks.md,
  "The look kit"). The sandbox writes it into every mock ahead of the mock's
  own markup, so a mock's scripts can use it at once.

    const { h, render, mount, NoteHeader, Board, List } = ContextUI;
    render("#app", NoteHeader({ title: "Projects", tabs: { items: ["List", "Board"], value: "Board" } }));

  Every component is a function from plain options to an element; `h` makes
  anything else; `mount` keeps a little state and draws again when it changes.
  No dependency, no network: it runs in the sandbox's frame and nowhere else.
*/
(function () {
  "use strict";
  var SVG = "http://www.w3.org/2000/svg";

  function append(parent, child) {
    if (child === null || child === undefined || child === false || child === true) return;
    if (Array.isArray(child)) {
      for (var i = 0; i < child.length; i += 1) append(parent, child[i]);
      return;
    }
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  /** h(tag, props, ...children): an element. props: class, style (object or text), on<Event>, any attribute. */
  function h(tag, props) {
    var node = tag instanceof Node ? tag : document.createElement(tag);
    var p = props || {};
    for (var key in p) {
      if (!Object.prototype.hasOwnProperty.call(p, key)) continue;
      var value = p[key];
      if (value === undefined || value === null || value === false) continue;
      if (key === "class" || key === "className") node.className = Array.isArray(value) ? value.filter(Boolean).join(" ") : value;
      else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
      else if (key.slice(0, 2) === "on" && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "text") node.textContent = value;
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    for (var i = 2; i < arguments.length; i += 1) append(node, arguments[i]);
    return node;
  }

  function target(where) {
    var node = typeof where === "string" ? document.querySelector(where) : where;
    if (!node) throw new Error("ContextUI: nothing at " + where);
    return node;
  }

  /** render(target, node): replace what `target` (an element or a selector) holds with `node` (or an array of them). */
  function render(where, node) {
    var into = target(where);
    while (into.firstChild) into.removeChild(into.firstChild);
    append(into, typeof node === "function" ? node() : node);
    return into;
  }

  /**
   * mount(target, view, state): draw `view(state, set)` into `target`, and again whenever `set(patch)` is called.
   * Returns { get, set }. Scroll positions inside the target are kept across redraws.
   */
  function mount(where, view, initial) {
    var state = Object.assign({}, initial || {});
    var into = target(where);
    var draw = function () {
      var scrolled = [];
      into.querySelectorAll("[data-cx-keep-scroll]").forEach(function (node) {
        scrolled.push([node.getAttribute("data-cx-keep-scroll"), node.scrollLeft, node.scrollTop]);
      });
      render(into, view(state, set));
      scrolled.forEach(function (entry) {
        var node = into.querySelector('[data-cx-keep-scroll="' + entry[0] + '"]');
        if (node) {
          node.scrollLeft = entry[1];
          node.scrollTop = entry[2];
        }
      });
    };
    var set = function (patch) {
      Object.assign(state, typeof patch === "function" ? patch(state) : patch);
      draw();
    };
    draw();
    return { get: function () { return state; }, set: set };
  }

  // ── Icons: the app's 24-unit strokes (design/components/Icon.tsx) ──
  var ICONS = {
    folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
    file: ["M6 3h8l4 4v14H6z", "M14 3v4h4"],
    page: ["M5 4h14v16H5z", "M8 9h8", "M8 13h8", "M8 17h5"],
    chevronRight: ["M9 6l6 6-6 6"],
    chevronDown: ["M6 9l6 6 6-6"],
    plus: ["M12 5v14", "M5 12h14"],
    close: ["M18 6L6 18", "M6 6l12 12"],
    search: ["M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z", "M15.5 15.5L20 20"],
    map: ["M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z", "M9 4v14", "M15 6v14"],
    mail: ["M3 6h18v12H3z", "M3 7l9 6 9-6"],
    calendar: ["M4 6h16v14H4z", "M4 10h16", "M8 3v5", "M16 3v5"],
    chat: ["M4 5h16v11H9l-5 4z"],
    lock: ["M6 11h12v9H6z", "M8 11V8a4 4 0 0 1 8 0v3"],
    bot: ["M5 9h14v10H5z", "M12 5v4", "M9 14h.01", "M15 14h.01"],
    list: ["M8 6h12", "M8 12h12", "M8 18h12", "M4 6h.01", "M4 12h.01", "M4 18h.01"],
    board: ["M4 4h5v16H4z", "M10 4h5v10h-5z", "M16 4h4v13h-4z"],
    expand: ["M15 3h6v6", "M9 21H3v-6", "M21 3L3 21"],
    newTab: ["M14 4h6v6", "M20 4l-9 9", "M18 14v6H4V6h6"],
    home: ["M4 11l8-7 8 7", "M6 9v11h12V9"],
    inbox: ["M4 13l3-8h10l3 8v6H4z", "M4 13h5l1 2h4l1-2h5"],
    settings: ["M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M12 2v3", "M12 19v3", "M2 12h3", "M19 12h3", "M4.9 4.9l2.1 2.1", "M17 17l2.1 2.1", "M4.9 19.1L7 17", "M17 7l2.1-2.1"],
    bell: ["M6 16V11a6 6 0 0 1 12 0v5l2 2H4z", "M10 20a2 2 0 0 0 4 0"],
    user: ["M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M4 20a8 8 0 0 1 16 0"],
    check: ["M5 12l5 5 9-10"],
    more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
    sidebar: ["M4 5h16v14H4z", "M9 5v14"],
  };

  /** icon(name, size): an SVG from the set above, in currentColor. */
  function icon(name, size) {
    var s = size || 15;
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(s));
    svg.setAttribute("height", String(s));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", String(Math.max(1.5, Math.round(s * 0.18) / 2 + 1)));
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "cx-icon");
    svg.setAttribute("aria-hidden", "true");
    (ICONS[name] || ICONS.file).forEach(function (d) {
      var path = document.createElementNS(SVG, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }

  // ── Statuses (apps/mcp/src/lists/statuses.js): the three groups and their tones ──
  var GROUPS = {
    backlog: "not-started", "to do": "not-started", todo: "not-started", "not started": "not-started", planned: "not-started", "not-started": "not-started",
    "in progress": "in-progress", "in-progress": "in-progress", doing: "in-progress", review: "in-progress", "in review": "in-progress", blocked: "in-progress",
    done: "done", finished: "done", shipped: "done", complete: "done",
  };
  /** statusGroup("In review") is "in-progress": the group a status name falls in, or "unplaced". */
  function statusGroup(name) {
    if (name === null || name === undefined || name === "") return "none";
    var key = String(name).toLowerCase();
    return GROUPS[key] || "unplaced";
  }
  var cap = function (text) {
    var t = String(text || "");
    return t.charAt(0).toUpperCase() + t.slice(1);
  };

  function StatusDot(o) {
    var opts = typeof o === "string" ? { status: o } : o || {};
    return h("span", { class: "cx-dot", "data-status": opts.group || statusGroup(opts.status), role: "img", "aria-label": opts.status || "No status" });
  }

  function StatusPill(o) {
    var opts = typeof o === "string" ? { status: o } : o || {};
    var group = opts.group || statusGroup(opts.status);
    return h("span", { class: ["cx-status", group === "none" && "is-none"], "data-status": group }, group === "none" ? "No status" : opts.text || cap(opts.status));
  }

  /** Priority({ level }): 0 urgent (!), 1 to 3 bars, null a dash. */
  function Priority(o) {
    var level = o && typeof o === "object" ? o.level : o;
    if (level === 0) return h("span", { class: "cx-priority is-urgent", "aria-label": "Urgent" }, "!");
    if (level === null || level === undefined) return h("span", { class: "cx-priority is-none", "aria-label": "No priority" }, h("i"));
    var lit = 4 - level;
    return h("span", { class: "cx-priority", "aria-label": "Priority " + level }, h("i", { class: lit >= 1 && "is-lit" }), h("i", { class: lit >= 2 && "is-lit" }), h("i", { class: lit >= 3 && "is-lit" }));
  }

  /*
    Faces, as the app draws them (folderPage/Glyphs.tsx OwnerFace; faces/PersonFace.tsx, defaultFace.ts, BotAvatar.tsx).
    The kit carries pictures as static files on its own origin (/kit/faces/), so a mock reads nothing from anywhere:
    the bundled avatars by handle (`ContextUI.avatars`, built from infra/embed-sandbox/kit/avatars/), and the drawings
    a person has before they choose a picture (`tokens.faceMarks`). A handle with no bundled picture falls back exactly as the app does:
    a person is the drawing and ground their handle picks, a bot its initial on a tile, nobody a dashed "?".
  */
  var FACES = "/kit/faces/";
  function handleKey(text) {
    return String(text || "").split("·")[0].trim().replace(/^@+/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  /** defaultFace.ts faceIndex: FNV-1a over the lowercase handle without its @, then Murmur3's finaliser. */
  function faceIndex(name, count) {
    var key = String(name || "").trim().replace(/^@/, "").toLowerCase();
    var hash = 0x811c9dc5;
    for (var i = 0; i < key.length; i += 1) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x85ebca6b) >>> 0;
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
    hash ^= hash >>> 16;
    return (hash >>> 0) % count;
  }
  function picture(src) {
    return h("img", { src: src, alt: "", draggable: "false" });
  }
  /**
   * Face({ handle, name, size, bot }): a face. `handle` ("grok-bot", "@seyi") picks a bundled picture when the kit
   * carries one (`ContextUI.avatars` lists them); a bundled picture is a bot's, drawn as its tile. `bot: true` draws a
   * handle with no picture as a bot (its initial on a tile); otherwise it is a person (their drawing on their ground).
   * No handle and no name is nobody. `size` is pixels (24 by default; "small" is 20).
   */
  function Face(o) {
    var opts = typeof o === "string" ? { handle: o } : o || {};
    var size = opts.size === "small" ? 20 : typeof opts.size === "number" ? opts.size : 24;
    var box = { width: size + "px", height: size + "px" };
    var who = opts.handle || opts.name || "";
    var label = String(opts.name || who).replace(/^@/, "");
    if (!who) return h("span", { class: "cx-face is-nobody", style: Object.assign({ fontSize: Math.max(9, Math.round(size * 0.46)) + "px" }, box), title: "Nobody", "aria-hidden": "true" }, "?");
    if (opts.agent) return h("span", { class: "cx-face is-agent", style: box, title: label, "aria-hidden": "true" }, icon("bot", Math.round(size * 0.62)));
    var key = handleKey(who);
    var bundled = (window.ContextUI && window.ContextUI.avatars) || [];
    var radius = Math.min(7, Math.round(size / 4)) + "px";
    if (key && bundled.indexOf(key) >= 0) {
      return h("span", { class: "cx-face is-bot", style: Object.assign({ borderRadius: radius }, box), title: label, "data-handle": key, "aria-hidden": "true" }, picture(FACES + "avatars/" + key + ".webp"));
    }
    if (opts.bot) {
      return h(
        "span",
        { class: "cx-face is-bot is-initial", style: Object.assign({ borderRadius: radius, fontSize: Math.max(9, Math.round(size * 0.46)) + "px" }, box), title: label, "data-handle": key, "aria-hidden": "true" },
        (label.charAt(0) || "?").toUpperCase(),
      );
    }
    var tokens = window.ContextUI.tokens;
    var at = faceIndex(who, tokens.faceGrounds.length * tokens.faceMarks.length);
    return h("span", { class: "cx-face", style: Object.assign({ background: tokens.faceGrounds[at % tokens.faceGrounds.length] }, box), title: label, "data-handle": key, "aria-hidden": "true" }, picture(tokens.faceMarks[Math.floor(at / tokens.faceGrounds.length)]));
  }
  function Faces(o) {
    var names = Array.isArray(o) ? o : (o && o.names) || [];
    var max = (o && o.max) || 2;
    var size = (o && o.size) || "small";
    if (names.length === 0) return Face({ size: size });
    var shown = names.slice(0, max).map(function (name) { return Face(typeof name === "object" ? Object.assign({ size: size }, name) : { handle: name, size: size }); });
    return h("span", { class: "cx-faces" }, shown, names.length > max ? h("span", { class: "cx-fraction", style: { marginLeft: "4px" } }, "+" + (names.length - max)) : null);
  }

  function percentOf(o) {
    if (typeof o.percent === "number") return Math.max(0, Math.min(100, o.percent));
    if (typeof o.done === "number" && typeof o.total === "number" && o.total > 0) return Math.round((o.done / o.total) * 100);
    return null;
  }
  /** Meter({ percent } or { done, total }): the 40 by 4 track and its number. */
  function Meter(o) {
    var pct = percentOf(o || {});
    var word = typeof o.done === "number" && typeof o.total === "number" ? o.done + "/" + o.total : pct + "%";
    return h("span", { class: "cx-meter" }, h("span", { class: "cx-track" }, h("i", { style: { width: (pct || 0) + "%" } })), h("span", { class: "cx-percent" }, word));
  }

  function Pill(o) {
    var opts = typeof o === "string" ? { text: o } : o || {};
    return h("span", { class: "cx-pill", "data-tone": opts.tone }, opts.dot ? h("span", { class: "cx-pill-dot" }) : null, opts.text);
  }

  function Button(o) {
    var opts = o || {};
    return h("button", { type: "button", class: ["cx-button", opts.variant === "accent" && "is-accent", opts.variant === "ghost" && "is-ghost"], onClick: opts.onClick, disabled: opts.disabled }, opts.icon ? icon(opts.icon, 13) : null, opts.text);
  }

  /** Card({ children }): the design system's Card (surface2, line hairline, 10 corners). */
  function Card(o) {
    var opts = o || {};
    return h("div", { class: "cx-box" }, opts.title ? h("div", { class: "cx-eyebrow" }, opts.title) : null, opts.children);
  }

  /** Tabs({ items, value, onChange }): the List / Board switch, the app's segmented control. */
  function Tabs(o) {
    var opts = o || {};
    return h(
      "div",
      { class: "cx-switch", role: "tablist" },
      (opts.items || []).map(function (item) {
        var label = typeof item === "string" ? item : item.label;
        var selected = label === opts.value;
        return h("button", { type: "button", role: "tab", class: ["cx-switch-seg", selected && "is-selected"], "aria-selected": String(selected), onClick: function () { if (opts.onChange) opts.onChange(label); } }, label);
      }),
    );
  }

  /** NoteHeader({ title, emoji, lede, props, tabs }): a folder page's head (folderPage/Head.tsx). */
  function NoteHeader(o) {
    var opts = o || {};
    var props = (opts.props || []).filter(Boolean);
    return h(
      "div",
      { class: "cx-head" },
      h("div", { class: "cx-head-row" }, h("div", { class: "cx-head-title" }, opts.emoji ? h("span", { class: "cx-head-emoji" }, opts.emoji) : null, h("span", { class: "cx-note-title" }, opts.title)), opts.tabs ? Tabs(opts.tabs) : null, opts.actions || null),
      props.length
        ? h("div", { class: "cx-propline" }, props.map(function (part, i) { return [i > 0 ? h("span", { class: "cx-propline-sep" }, "·") : null, h("span", null, part)]; }))
        : null,
      opts.lede ? h("div", { class: "cx-lede" }, opts.lede) : null,
    );
  }

  /** StatStrip({ items: [{ value, label, status }] }): the counts over a projects folder. */
  function StatStrip(o) {
    var items = Array.isArray(o) ? o : (o && o.items) || [];
    return h(
      "div",
      { class: "cx-stats" },
      items.map(function (item) {
        var group = item.status ? statusGroup(item.status) : null;
        return h("div", { class: "cx-stat", "data-status": group }, h("div", { class: "cx-stat-value" }, item.value), h("div", { class: "cx-stat-label" }, group ? StatusDot({ group: group }) : null, item.label));
      }),
    );
  }

  /** ListRow(row, { selected, onOpen }): one row of the List (FolderRow.tsx with a project's extras). */
  function ListRow(row, o) {
    var opts = o || {};
    var group = row.group || statusGroup(row.status);
    var fraction = typeof row.done === "number" && typeof row.total === "number" ? row.done + "/" + row.total : null;
    return h(
      "div",
      {
        class: ["cx-row is-roomy", group === "done" && "is-done", opts.selected && "is-selected"],
        role: "button",
        tabindex: "0",
        "data-id": row.id,
        style: row.depth ? { paddingLeft: row.depth * 18 + "px" } : null,
        onClick: function () { if (opts.onOpen) opts.onOpen(row); },
        onKeydown: function (event) { if ((event.key === "Enter" || event.key === " ") && opts.onOpen) { event.preventDefault(); opts.onOpen(row); } },
      },
      h("span", { class: "cx-row-chev" }, row.children ? icon(row.open ? "chevronDown" : "chevronRight", 15) : null),
      h("span", { class: "cx-row-glyph" }, row.icon ? icon(row.icon, 15) : StatusDot({ group: group, status: row.status })),
      h("span", { class: "cx-row-name" }, row.name || row.title),
      h(
        "span",
        { class: "cx-row-trail" },
        (opts.columns || ["area", "progress", "owners"]).map(function (column) {
          if (column === "area") return row.area === undefined ? null : h("span", { class: ["cx-area-tag", !row.area && "cx-quiet"] }, row.area || "no area");
          if (column === "progress") return fraction ? h("span", { class: "cx-fraction" }, fraction) : typeof row.percent === "number" ? Meter({ percent: row.percent }) : null;
          if (column === "status") return StatusPill({ status: row.status, group: group });
          if (column === "owners") return Faces(row.owners || (row.owner ? [row.owner] : []));
          if (column === "due") return row.due ? h("span", { class: "cx-fraction" }, row.due) : null;
          return typeof column === "function" ? column(row) : null;
        }),
        row.pip ? h("span", { class: "cx-pip", "data-tone": row.pip }) : null,
      ),
    );
  }

  /**
   * List({ rows, columns, sort, onSort, onOpen, selected, head }): the List view. With `head` (an array of
   * { key, label }), a header row whose labels sort: `onSort(key)` is called with the column pressed.
   */
  function List(o) {
    var opts = o || {};
    var sort = opts.sort || {};
    var head = opts.head
      ? h(
          "div",
          { class: "cx-list-head", role: "row" },
          opts.head.map(function (column, i) {
            var sorted = sort.key === column.key;
            return h(
              "button",
              {
                type: "button",
                role: "columnheader",
                class: ["cx-list-col", i === 0 && "is-name", sorted && "is-sorted"],
                "aria-sort": sorted ? (sort.dir === "desc" ? "descending" : "ascending") : "none",
                "data-key": column.key,
                style: column.width ? { width: column.width + "px", justifyContent: "flex-end" } : null,
                onClick: function () { if (opts.onSort) opts.onSort(column.key); },
              },
              column.label,
            );
          }),
        )
      : null;
    return h(
      "div",
      { class: "cx-list", role: "list" },
      head,
      (opts.rows || []).map(function (row) {
        return ListRow(row, { selected: opts.selected === row.id, onOpen: opts.onOpen, columns: opts.columns });
      }),
    );
  }

  /** BoardCard(card, { selected, onOpen }): one card (BoardCard.tsx). */
  function BoardCard(card, o) {
    var opts = o || {};
    var group = card.group || statusGroup(card.status);
    var pct = percentOf(card);
    var fraction = typeof card.done === "number" && typeof card.total === "number" ? card.done + "/" + card.total : pct === null ? null : pct + "%";
    var hasTop = card.priority !== undefined || card.tag;
    var owners = card.owners || (card.owner ? [card.owner] : []);
    var ownerFace = function (owner) {
      if (owner === undefined) return {};
      return typeof owner === "object" ? owner : { handle: owner, bot: card.ownerBot === true };
    };
    return h(
      "div",
      {
        class: ["cx-card", (opts.done !== undefined ? opts.done : group === "done") && "is-done", opts.selected && "is-selected"],
        role: "link",
        tabindex: "0",
        "data-id": card.id,
        onClick: function () { if (opts.onOpen) opts.onOpen(card); },
        onKeydown: function (event) { if (event.key === "Enter" && opts.onOpen) opts.onOpen(card); },
      },
      hasTop ? h("div", { class: "cx-card-top" }, card.priority !== undefined ? Priority({ level: card.priority }) : null, h("span", { class: "cx-spacer" }), card.tag ? h("span", { class: "cx-tag" }, card.tag) : null) : null,
      h("div", { class: "cx-card-name" }, card.name || card.title),
      pct !== null ? h("div", { class: "cx-track is-full" }, h("i", { style: { width: pct + "%" } })) : null,
      h(
        "div",
        { class: "cx-card-foot" },
        fraction ? h("span", { class: "cx-num" }, fraction) : null,
        card.area ? h("span", { class: "cx-card-area" }, card.area) : null,
        card.due ? h("span", null, "Due " + card.due) : null,
        card.estimate ? h("span", { class: "cx-estimate" }, card.estimate) : null,
        h("span", { class: "cx-spacer" }),
        // The status as the card's word for it (a PropertyValue in the app), not a pill: the column already says it.
        card.status && opts.status !== false ? h("span", null, card.status) : null,
        // The first owner's face at the card's size (24), and "+N" for the rest, as BoardCard.tsx draws them.
        Face(ownerFace(owners[0])),
        owners.length > 1 ? h("span", null, "+" + (owners.length - 1)) : null,
        opts.ownerName && card.owner ? h("span", { class: "cx-card-owner" }, String(card.owner).replace(/^@/, "")) : null,
      ),
    );
  }

  /**
   * Board({ columns: [{ name, status, cards }], backlog, onOpen, selected, ownerName, statusWord }): the Board view
   * (Board.tsx), with the Backlog box above the columns when `backlog` ({ count, onClick }) is given. Each card says its
   * status at its foot, as a writer's card does (`statusWord: false` leaves it off, as a reader's does), and with
   * `ownerName` names its owner beside their face (the redesign's card).
   *
   * Desktop, the board is wider than the page's 800 column, as the app's is (pageMeasures.ts boardWidth): its columns'
   * width (240 each, 16 between, 24 between status groups), never narrower than the column and never wider than the
   * window less 48 a side, centred under the head. A phone's columns are 264 wide and scroll sideways.
   */
  function Board(o) {
    var opts = o || {};
    var columns = opts.columns || [];
    var groups = {};
    columns.forEach(function (column) { groups[column.group || statusGroup(column.status || column.name)] = true; });
    if (opts.backlog) groups["not-started"] = true;
    var count = columns.length + (opts.backlog ? 1 : 0);
    var bands = Math.max(1, Object.keys(groups).length);
    var wanted = count * 240 + Math.max(0, count - bands) * 16 + Math.max(0, bands - 1) * 24;
    var width = "min(calc(100vw - 96px), max(" + wanted + "px, min(800px, calc(100vw - 96px))))";
    return h(
      "div",
      { class: "cx-board is-wide", style: "--cx-board-w: " + width },
      opts.backlog ? h("div", { class: "cx-backlog-row" }, h("div", { class: "cx-backlog", role: "button", onClick: opts.backlog.onClick }, h("span", null, "Backlog"), h("span", { class: "cx-quiet" }, String(opts.backlog.count || 0)))) : null,
      h(
        "div",
        { class: "cx-columns", "data-cx-keep-scroll": "board" },
        columns.map(function (column) {
          var group = column.group || statusGroup(column.status || column.name);
          var cards = column.cards || [];
          return h(
            "div",
            { class: "cx-column", "data-status": group },
            h("div", { class: "cx-column-head", "data-status": group }, h("span", { class: "cx-column-name" }, column.name), h("span", { class: "cx-column-count" }, String(cards.length))),
            h(
              "div",
              { class: "cx-cards" },
              cards.length === 0
                ? h("div", { class: "cx-cards-empty" }, "Nothing here")
                : cards.map(function (card) {
                    return BoardCard(Object.assign({ status: column.name.toLowerCase() }, card), { selected: opts.selected === card.id, onOpen: opts.onOpen, ownerName: opts.ownerName, status: opts.statusWord !== false, done: group === "done" });
                  }),
            ),
          );
        }),
      ),
    );
  }

  /**
   * Detail({ crumb, title, fields, subtasks, body, onClose, over }): what opens beside the list when a row or
   * card is pressed (folderPage/panel/TaskPanel.tsx). `fields` is [[key, value]], a value text or an element.
   */
  function Detail(o) {
    var opts = o || {};
    var body = opts.body;
    return h(
      "aside",
      { class: ["cx-panel", opts.over && "is-over"], "aria-label": opts.title },
      h(
        "div",
        { class: "cx-task" },
        h(
          "div",
          { class: "cx-crumb" },
          h("span", null, opts.crumb || ""),
          h("span", { class: "cx-spacer" }),
          h("button", { type: "button", class: "cx-crumb-btn" }, icon("expand", 13), "Expand"),
          h("button", { type: "button", class: "cx-crumb-btn" }, icon("newTab", 13), "New tab"),
          h("button", { type: "button", class: "cx-crumb-btn", "aria-label": "Close", onClick: opts.onClose }, icon("close", 13)),
        ),
        h("h2", { class: "cx-pane-title" }, opts.title),
        opts.fields
          ? h("div", { class: "cx-fields" }, opts.fields.map(function (field) { return h("div", { class: "cx-field" }, h("span", { class: "cx-field-key" }, field[0]), h("span", { class: "cx-field-value" }, field[1])); }))
          : null,
        opts.subtasks && opts.subtasks.length
          ? h(
              "div",
              { class: "cx-section" },
              h("div", { class: "cx-section-head" }, "Subtasks"),
              opts.subtasks.map(function (task) {
                var group = statusGroup(task.status);
                return h("div", { class: ["cx-subtask", group === "done" && "is-done"] }, StatusDot({ group: group }), h("span", { class: "cx-subtask-name" }, task.name), task.owner ? Face({ handle: task.owner, size: "small" }) : null);
              }),
            )
          : null,
        body ? h("div", { class: "cx-panel-body" }, Array.isArray(body) ? body.map(function (p) { return typeof p === "string" ? h("p", null, p) : p; }) : typeof body === "string" ? h("p", null, body) : body) : null,
      ),
    );
  }

  /** Beside({ main, panel }): a list or board with its detail panel to the right (PanelBeside.tsx). */
  function Beside(o) {
    var opts = o || {};
    return h("div", { class: "cx-beside" }, h("div", { class: "cx-beside-main" }, opts.main), opts.panel || null);
  }

  /** Sidebar({ title, items: [{ label, icon, depth, selected, open, onClick }] }): the explorer. */
  function Sidebar(o) {
    var opts = o || {};
    return h(
      "nav",
      { class: "cx-sidebar", "aria-label": "Files" },
      opts.title ? h("div", { class: "cx-sidebar-head cx-eyebrow" }, opts.title) : null,
      (opts.items || []).map(function (item) {
        var folder = item.icon === "folder" || item.folder;
        return h(
          "button",
          { type: "button", class: ["cx-tree-row", item.selected && "is-selected"], style: { paddingLeft: 8 + 12 * (item.depth || 0) + "px" }, onClick: item.onClick },
          h("span", { class: "cx-tree-chev" }, folder ? icon(item.open ? "chevronDown" : "chevronRight", 10) : null),
          h("span", { class: "cx-tree-glyph" }, icon(item.icon || (folder ? "folder" : "file"), 14)),
          h("span", { class: "cx-tree-label" }, item.label),
        );
      }),
    );
  }

  /** Rail({ items: [{ icon, title, current, onClick }] }): the right icon rail; a `"rule"` item is its divider. */
  function Rail(o) {
    var items = (o && o.items) || [{ icon: "search", title: "Search" }, { icon: "map", title: "Map" }, { icon: "mail", title: "Agent Mail" }, "rule", { icon: "calendar", title: "Calendar" }, { icon: "chat", title: "Tex" }, { icon: "lock", title: "Vault" }];
    return h(
      "aside",
      { class: "cx-rail" },
      items.map(function (item) {
        if (item === "rule") return h("span", { class: "cx-rail-rule" });
        return h("button", { type: "button", class: ["cx-rail-btn", item.current && "is-current"], title: item.title, "aria-label": item.title, onClick: item.onClick }, icon(item.icon, 18));
      }),
    );
  }

  /** StatusBar({ left, right }): the bottom bar; each item { text, tone: ok | warn | crit }. */
  function StatusBar(o) {
    var opts = o || {};
    var seg = function (item) {
      var it = typeof item === "string" ? { text: item } : item;
      return h("span", { class: "cx-status-seg", "data-tone": it.tone }, it.tone ? h("span", { class: "cx-status-pip" }) : null, it.text);
    };
    return h("footer", { class: "cx-statusbar" }, h("span", { class: "cx-statusbar-group" }, (opts.left || []).map(seg)), h("span", { class: "cx-statusbar-spacer" }), h("span", { class: "cx-statusbar-group" }, (opts.right || []).map(seg)));
  }

  function Fab(o) {
    return h("button", { type: "button", class: "cx-fab", "aria-label": "New", onClick: o && o.onClick }, icon("plus", 23));
  }

  /**
   * App({ main, shell, sidebar, rail, status, fab, title, path }): a mock's window. By default it is the page alone
   * (what a note's own area shows: the page's ground, scrolling), because a mock sits inside a note that already has
   * the app's chrome around it. `shell: true` draws the whole window round it: the top bar, the explorer (`sidebar`),
   * the right rail, the status bar and the + (each `false` to leave it out, or an element to replace it). On a phone
   * (Mobile) the shell is only the top bar and the page.
   */
  function App(o) {
    var opts = o || {};
    if (opts.shell !== true) return h("div", { class: "cx-app is-page" }, h("main", { class: "cx-main", "data-cx-keep-scroll": "main" }, opts.main));
    return h(
      "div",
      { class: "cx-app" },
      h("header", { class: "cx-topbar" }, icon("sidebar", 16), h("span", { class: "cx-topbar-title" }, opts.title || "Context"), opts.path ? h("span", { class: "cx-topbar-path" }, opts.path) : null),
      h(
        "div",
        { class: "cx-app-body" },
        opts.sidebar === false ? null : opts.sidebar || null,
        h("main", { class: "cx-main", "data-cx-keep-scroll": "main" }, opts.main, opts.fab === false ? null : opts.fab || Fab({ onClick: opts.onNew })),
        opts.rail === false ? null : opts.rail || Rail(),
      ),
      opts.status === false ? null : opts.status || StatusBar({ left: [{ text: "Saved", tone: "ok" }], right: ["Synced"] }),
    );
  }

  /**
   * Page({ children, wide, width }): a page's column, the note's 800 of content at most and centred (FolderView.tsx).
   * A Board widens itself past it, as the app's does; `wide` drops the maximum (a detail panel beside the list) and
   * `width` sets another.
   */
  function Page(o) {
    var opts = o || {};
    return h("div", { class: ["cx-page", opts.wide && "is-wide"], style: opts.width ? { maxWidth: opts.width + "px" } : null }, opts.children);
  }

  // The viewer's app theme, if the app tells the page it changed (frame.js sets the first one on <html>).
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (event.source !== window.parent || data === null || typeof data !== "object" || data.type !== "context-embed:theme") return;
    if (data.theme === "dark" || data.theme === "light") document.documentElement.setAttribute("data-theme", data.theme);
  });

  window.ContextUI = {
    version: 1,
    h: h,
    render: render,
    mount: mount,
    icon: icon,
    statusGroup: statusGroup,
    theme: function () { return document.documentElement.getAttribute("data-theme") || "dark"; },
    App: App,
    Page: Page,
    Sidebar: Sidebar,
    Rail: Rail,
    StatusBar: StatusBar,
    Fab: Fab,
    NoteHeader: NoteHeader,
    Tabs: Tabs,
    Segmented: Tabs,
    StatStrip: StatStrip,
    List: List,
    ListRow: ListRow,
    Board: Board,
    BoardCard: BoardCard,
    Detail: Detail,
    Beside: Beside,
    StatusDot: StatusDot,
    StatusPill: StatusPill,
    Priority: Priority,
    Face: Face,
    Faces: Faces,
    faceIndex: function (name) { var t = window.ContextUI.tokens; return faceIndex(name, t.faceGrounds.length * t.faceMarks.length); },
    Meter: Meter,
    Pill: Pill,
    Button: Button,
    Card: Card,
  };
})();
