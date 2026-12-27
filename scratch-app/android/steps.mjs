// What is done in Chrome on the emulator, in order. Made-up data only.
const S = "/e2e-fixture?screen=phone-shell";
const go = (q = "") => ({ op: "go", url: S + q });
const tap = (q) => ({ op: "tap", q });
const see = (name) => ({ op: "see", name });
const swipe = (from, to, ms) => ({ op: "swipe", from, to, ms });
const right = swipe([0.15, 0.5], [0.9, 0.5]), left = swipe([0.85, 0.5], [0.1, 0.5]);
const up = swipe([0.5, 0.75], [0.5, 0.3], 400), down = swipe([0.5, 0.35], [0.5, 0.82], 500);
const edgeL = swipe([0.002, 0.5], [0.8, 0.5], 200), edgeR = swipe([0.998, 0.5], [0.2, 0.5], 200);
const back = { op: "key", key: "KEYCODE_BACK" };
const mark = { op: "mark" }, marked = (name) => ({ op: "marked", name });
const marlow = tap({ label: "^Marlow, Shipwright lead" }), juniper = tap({ label: "^Juniper, Harbor assistant" });
/** Plain page, then a real tap on its link, so Chrome keeps the history entry for its own back. */
const via = (n, q = "") => [{ op: "go", url: "/before.html?n=" + n + "&to=" + encodeURIComponent(S + q) }, { op: "wait", s: 2 }, tap({ text: "open" }), { op: "wait", s: 4 }];
const plain = (n, to) => ({ op: "go", url: "/before.html?n=" + n + (to ? "&to=" + encodeURIComponent(to) : "") });
export default [
  // Control: does a system edge swipe go back on a plain page at all
  plain("control", "/before.html?n=second"), { op: "wait", s: 2 }, tap({ text: "open" }), see("800-control-before"), edgeL, see("801-control-after"),
  ...via("edgenote", "&note=refit"), see("810-app-note-before"), edgeL, see("811-app-note-after"),
  ...via("edgechat", "&at=mail"), marlow, see("820-app-chat-before"), edgeL, see("821-app-chat-after"),
  // The keyboard
  go("&at=mail"), marlow, tap({ label: "^Answer Marlow$" }), { op: "wait", s: 3 }, see("830-reply-keyboard"), { op: "type", text: "Yes, order the larch with the oak edge." }, see("831-reply-typed"), tap({ label: "^Send$" }), see("832-reply-sent"),
  go("&at=mail"), juniper, tap({ label: "^Answer Juniper$" }), { op: "wait", s: 3 }, see("840-second-reply-keyboard"),
  go("&at=mail"), tap({ label: "^Tex, Ask anything" }), see("850-tex-chat"), right, see("851-tex-chat-swipe-right"),
  // The long note again, to repeat the result
  go("&note=refit"), { op: "until", q: { text: "Paint order", last: true }, dir: "up" }, up, up, see("860-before-link"), tap({ text: "Paint order", last: true }), see("861-linked"), tap({ testid: "phone-back" }), { op: "wait", s: 4 }, see("862-back"),
];
