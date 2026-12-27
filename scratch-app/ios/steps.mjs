// First pass: open each screen the item needs, picture it and dump what can be touched.
const U = "context:///e2e-fixture?screen=phone-shell";
const open = (q = "") => ({ op: "open", url: U + q });
const see = (name) => ({ op: "shot", name });
const tap = (q) => ({ op: "tap", ...q });
const swipe = (from, to) => ({ op: "swipe", from, to });
const right = swipe([0.15, 0.5], [0.9, 0.5]), left = swipe([0.85, 0.5], [0.1, 0.5]), edge = swipe([0.0, 0.5], [0.9, 0.5]);
const up = swipe([0.5, 0.75], [0.5, 0.3]), down = swipe([0.5, 0.35], [0.5, 0.82]);
export default [
  see("000-launch"), open(), see("101-home"), right, see("102-home-swipe-right"), left, see("103-home-swipe-back"), down, see("104-home-pull-down"),
  open("&note=refit"), see("110-note"), right, see("111-note-files"), left, left, see("113-note-panel"), right, see("115-note-closed"),
  { op: "relaunch" }, open("&at=mail"), see("201-mail-list"), tap({ label: "^Marlow, Shipwright lead.*" }), see("210-thread"), down, down, see("211-thread-top"), up, up, up, see("212-thread-bottom"),
  { op: "relaunch" }, open("&note=refit"), see("301-long-note-top"), up, up, up, up, up, up, see("303-long-note-bottom"),
  { op: "relaunch" }, open("&at=projects"), see("410-work"), { op: "relaunch" }, open("&note=projects"), see("401-projects-folder"),
];
