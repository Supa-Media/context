// Second pass: controls for Safari's own gestures, and the reply that the first pass could not send. Made-up data only.
const S = "/e2e-fixture?screen=phone-shell";
const go = (q) => ({ op: "go", url: S + q });
const tap = (q) => ({ op: "tap", q });
const see = (name) => ({ op: "see", name });
const mark = { op: "mark" }, marked = (name) => ({ op: "marked", name });
const plain = (n) => ({ op: "go", url: "/before.html?" + n });
const variants = [["slow", 0.0], ["default", 1.0], ["fast", 0.0]];
export const steps = [
  ...variants.flatMap(([speed, x], i) => [plain("first" + i), plain("second" + i), mark, { op: "edge", speed, x }, marked(`5${i}0-control-edge-${speed}`), see(`5${i}0-control-edge-${speed}`)]),
  plain("pull"), mark, { op: "pull" }, marked("600-control-pull"), see("600-control-pull"),
  go(""), mark, { op: "pull" }, marked("610-home-pull"), see("610-home-pull"),
  go("&note=refit"), mark, { op: "pull" }, marked("620-note-pull"), see("620-note-pull"),
  go("&at=mail"), tap({ label: "^Marlow, Shipwright lead" }), tap({ label: "^Answer Marlow$" }), { op: "dismiss" }, see("700-reply-keyboard"), { op: "type", text: "Yes, order the larch with the oak edge." }, see("701-reply-typed"), { op: "press", label: "Send" }, see("702-reply-sent"),
];
