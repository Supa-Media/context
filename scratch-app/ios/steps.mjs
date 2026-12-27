// Third pass: every screen, pictured and dumped.
const U = "context:///e2e-fixture?screen=phone-shell";
const open = (q = "") => ({ op: "open", url: U + q });
const see = (name) => ({ op: "shot", name });
const swipe = (from, to) => ({ op: "swipe", from, to });
const up = swipe([0.5, 0.75], [0.5, 0.3]);
const fresh = { op: "relaunch" };
export default [
  { op: "wait", s: 5 }, open(), { op: "wait", s: 8 }, see("101-home"),
  fresh, open("&note=refit"), { op: "wait", s: 8 }, see("110-note"),
  fresh, open("&at=mail"), { op: "wait", s: 5 }, see("201-mail-list"),
  fresh, open("&at=projects"), { op: "wait", s: 5 }, see("410-work"),
  fresh, open("&note=projects"), { op: "wait", s: 5 }, see("401-projects-folder"),
];
