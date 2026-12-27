// What the UI test does, in order. Made-up data only.
const S = "/e2e-fixture?screen=phone-shell";
const go = (q) => ({ op: "go", url: S + q });
const tap = (q, extra = {}) => ({ op: "tap", q, ...extra });
const see = (name) => ({ op: "see", name });
const drag = (from, to) => ({ op: "drag", from, to });
const right = drag([0.12, 0.5], [0.88, 0.5]), left = drag([0.88, 0.5], [0.12, 0.5]);
const up = drag([0.5, 0.75], [0.5, 0.3]), down = drag([0.5, 0.35], [0.5, 0.82]);
const edge = { op: "edge" };
const mark = { op: "mark" }, marked = (name) => ({ op: "marked", name });
const marlow = tap({ label: "^Marlow, Shipwright lead" }), juniper = tap({ label: "^Juniper, Harbor assistant" });
export const steps = [
  // Control: two plain pages, then the edge drag. Safari should go back to the first.
  { op: "go", url: "/before.html?first" }, { op: "go", url: "/before.html?second" }, mark, see("010-control-before"), edge, marked("011-control-edge"), see("011-control-after-edge"),
  // 1: swipes, back, pull to refresh
  go(""), see("101-home"), right, see("102-home-swipe-right"), left, see("103-home-swipe-back"),
  mark, down, { op: "wait", s: 3 }, marked("104-home-pull-down"), see("104-home-pull-down"),
  go("&note=refit"), see("110-note"), right, see("111-note-swipe-right-files"), left, see("112-note-files-closed"),
  left, see("113-note-swipe-left-panel"), tap({ label: "^Comments, " }), see("114-note-comments"), right, see("115-note-panel-closed"),
  mark, down, { op: "wait", s: 3 }, marked("116-note-pull-down"), see("116-note-pull-down"),
  go(""), go("&note=refit"), see("120-note-before-edge"), mark, edge, marked("121-note-edge-swipe"), see("121-note-edge-swipe"),
  go("&at=mail"), marlow, see("130-chat"), right, see("131-chat-swipe-right"),
  go("&at=mail"), marlow, see("132-chat-before-edge"), mark, edge, marked("133-chat-edge-swipe"), see("133-chat-edge-swipe"),
  go("&at=mail"), tap({ label: "^Tex, Ask anything" }), see("134-tex-chat"), right, see("135-tex-chat-swipe-right"),
  go(""), tap({ testid: "phone-tab-you" }), see("140-profile"), tap({ label: "^Settings$" }), see("141-settings"), right, see("142-settings-swipe-right"),
  go(""), tap({ testid: "phone-tab-you" }), tap({ label: "^Settings$" }), see("143-settings-again"), mark, edge, marked("144-settings-edge-swipe"), see("144-settings-edge-swipe"),
  // Whether the tabs switch on this test screen
  go(""), tap({ testid: "phone-tab-mail" }), see("150-tab-mail"), go(""), tap({ testid: "phone-tab-work" }), see("151-tab-work"),
  // 2: Mail
  go("&at=mail"), see("201-mail-list"), up, see("202-mail-list-lower"),
  go("&at=mail"), marlow, see("210-long-thread-open"), down, down, see("211-long-thread-top"), up, see("212-long-thread-middle"),
  { op: "until", q: { text: "Slipway plan" }, dir: "down" }, see("213-before-link"), tap({ text: "Slipway plan" }, { last: true }), see("220-linked-note"), up, see("221-linked-note-scrolled"),
  tap({ label: "^Back to the thread$" }), see("222-back-in-thread"),
  { op: "until", q: { label: "^Answer Marlow$" }, dir: "up" }, tap({ label: "^Answer Marlow$" }), see("230-reply-keyboard"), { op: "type", text: "Yes, order the larch with the oak edge." }, see("231-reply-typed"), tap({ label: "^Send$" }), see("232-reply-sent"),
  go("&at=mail"), juniper, see("240-second-ask"), tap({ label: "^Answer Juniper$" }), see("241-second-ask-keyboard"),
  // 3: a long note, a link, and back
  go("&note=refit"), see("301-long-note-top"), up, see("302-long-note-reading"),
  { op: "until", q: { text: "Paint order" }, dir: "up", last: true, after: "Paint colours" }, see("303-before-link"), tap({ text: "Paint order" }, { last: true }), see("304-linked-note"), tap({ testid: "phone-back" }), { op: "wait", s: 4 }, see("305-back-again"),
  tap({ text: "Paint order" }, { last: true }), see("306-linked-note-2"), mark, edge, marked("307-edge-back-from-linked"), see("307-edge-back-from-linked"),
  // 4: Projects folder and a project page
  go("&note=projects"), see("401-projects-folder"), up, see("402-projects-folder-lower"),
  go("&at=projects"), see("410-work-projects"), tap({ label: "^Kitchen lead" }), see("411-lead-projects"), tap({ label: "^Oven repair" }), see("412-project-page"), up, see("413-project-page-lower"), tap({ label: "^Back" }), see("414-back-from-project"),
  go("&at=projects"), tap({ label: "^Back to Projects$" }), tap({ testid: "folder-view-areas" }), see("420-areas"), tap({ testid: "folder-view-board" }), see("421-board"),
];
