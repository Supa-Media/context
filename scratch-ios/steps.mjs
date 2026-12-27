// Third pass: Safari's own back swipe and pull to refresh, with history made by real taps and page loads counted by the server.
const S = "/e2e-fixture?screen=phone-shell";
const plain = (q) => ({ op: "go", url: "/before.html?" + q });
const tap = (q) => ({ op: "tap", q });
const see = (name) => ({ op: "see", name });
const log = (m) => ({ op: "log", m });
const open = tap({ text: "open" });
/** A page with a link to \`url\`, then a real tap on it: Safari keeps that history entry. */
const via = (n, url) => [plain("n=" + n + "&to=" + encodeURIComponent(url)), { op: "wait", s: 3 }, open, { op: "wait", s: 4 }];
const edge = (name, speed) => [see(name + "-before"), log("BEGIN edge " + name), { op: "edge", speed, x: 1 }, see(name + "-after"), log("END edge " + name)];
const pull = (name) => [see(name + "-before"), log("BEGIN pull " + name), { op: "pull" }, see(name + "-after"), log("END pull " + name)];
export const steps = [
  ...["default", "slow", "fast"].flatMap((speed, i) => [...via("control-" + speed, "/before.html?n=second-" + speed), ...edge(`80${i}-control-${speed}`, speed)]),
  plain("n=pull"), { op: "wait", s: 5 }, ...pull("810-control-pull"),
  ...via("home", S), ...edge("820-app-home", "default"),
  ...via("note", S + "&note=refit"), ...edge("830-app-note", "default"),
  ...via("mail", S + "&at=mail"), tap({ label: "^Marlow, Shipwright lead" }), ...edge("840-app-chat", "default"),
  ...via("settings", S), tap({ testid: "phone-tab-you" }), tap({ label: "^Settings$" }), ...edge("850-app-settings", "default"),
  ...via("pullhome", S), ...pull("860-app-home"),
  ...via("pullnote", S + "&note=refit"), ...pull("870-app-note"),
];
