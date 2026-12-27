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
export default [
  // Swipes and pull to refresh
  go(), see("101-home"), right, see("102-home-swipe-right"), left, see("103-home-swipe-back"), mark, down, { op: "wait", s: 4 }, marked("104-home-pull"), see("104-home-pull-down"),
  go("&note=refit"), see("110-note"), right, see("111-note-files"), left, see("112-note-files-closed"), left, see("113-note-panel"), tap({ label: "^Comments, " }), see("114-note-comments"), right, see("115-note-panel-closed"), mark, down, { op: "wait", s: 4 }, marked("116-note-pull"), see("116-note-pull-down"),
  go("&at=mail"), marlow, see("130-chat"), right, see("131-chat-swipe-right"),
  go(), tap({ testid: "phone-tab-you" }), see("140-profile"), tap({ label: "^Settings$" }), see("141-settings"), right, see("142-settings-swipe-right"),
  go(), tap({ testid: "phone-tab-mail" }), see("150-tab-mail"), go(), tap({ testid: "phone-tab-work" }), see("151-tab-work"),
  // Android's own back, key and edge gesture
  ...via("note", "&note=refit"), see("160-note-before-back"), back, see("161-note-system-back"),
  ...via("chat", "&at=mail"), marlow, see("162-chat-before-back"), back, see("163-chat-system-back"),
  ...via("settings"), tap({ testid: "phone-tab-you" }), tap({ label: "^Settings$" }), see("164-settings-before-back"), back, see("165-settings-system-back"),
  ...via("edgenote", "&note=refit"), see("170-note-before-edge"), edgeL, see("171-note-edge-left"), ...via("edgenoter", "&note=refit"), edgeR, see("172-note-edge-right"),
  ...via("edgechat", "&at=mail"), marlow, see("173-chat-before-edge"), edgeL, see("174-chat-edge-left"),
  // Mail
  go("&at=mail"), see("201-mail-list"), up, see("202-mail-list-lower"),
  go("&at=mail"), marlow, see("210-long-thread-open"), down, down, see("211-long-thread-top"),
  { op: "until", q: { text: "Slipway plan" }, dir: "down" }, see("213-before-link"), { op: "tap", q: { text: "Slipway plan", last: true } }, see("220-linked-note"), up, see("221-linked-note-scrolled"), tap({ label: "^Back to the thread$" }), see("222-back-in-thread"),
  { op: "until", q: { label: "^Answer Marlow$" }, dir: "up" }, tap({ label: "^Answer Marlow$" }), see("230-reply-keyboard"), { op: "type", text: "Yes, order the larch with the oak edge." }, see("231-reply-typed"), tap({ label: "^Send$" }), see("232-reply-sent"),
  // A long note, a link, and back
  go("&note=refit"), see("301-long-note-top"), up, see("302-long-note-reading"), { op: "until", q: { text: "Paint order", last: true }, dir: "up" }, up, up, see("303-before-link"), tap({ text: "Paint order", last: true }), see("304-linked-note"), tap({ testid: "phone-back" }), { op: "wait", s: 4 }, see("305-back-again"),
  tap({ text: "Paint order", last: true }), see("306-linked-note-2"), back, see("307-system-back-from-linked"),
  // Projects
  go("&note=projects"), see("401-projects-folder"),
  go("&at=projects"), see("410-work-projects"), tap({ label: "^Kitchen lead" }), see("411-lead-projects"), tap({ label: "^Oven repair" }), see("412-project-page"), up, see("413-project-page-lower"), tap({ label: "^Back" }), see("414-back-from-project"),
  go("&at=projects"), tap({ label: "^Back to Projects$" }), tap({ testid: "folder-view-areas" }), see("420-areas"), tap({ testid: "folder-view-board" }), see("421-board"),
];
