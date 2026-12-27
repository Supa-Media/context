// Full pass over the phone screens in the app. Made-up data only.
const U = "context:///e2e-fixture?screen=phone-shell";
const open = (q = "") => [{ op: "relaunch" }, { op: "open", url: U + q }, { op: "wait", s: 4 }];
const see = (name) => ({ op: "shot", name });
const swipe = (from, to) => ({ op: "swipe", from, to });
const right = swipe([0.15, 0.5], [0.9, 0.5]), left = swipe([0.85, 0.5], [0.1, 0.5]);
const up = swipe([0.5, 0.75], [0.5, 0.2]), down = swipe([0.5, 0.35], [0.5, 0.82]);
const tap = (label, extra = {}) => ({ op: "tap", label, ...extra });
const id = (v) => ({ op: "tap", id: v });
const kb = { op: "keyboard" };
export default [
  { op: "wait", s: 5 },
  ...open(), see("101-home"), right, see("102-home-swipe-right"), left, see("103-home-swipe-back"), down, see("104-home-pull-down"),
  ...open("&note=refit"), see("110-note"), right, see("111-note-files"), left, see("112-note-files-closed"), left, see("113-note-panel"), tap("Comments.*"), see("114-note-comments"), right, see("115-note-panel-closed"),
  ...open("&note=refit"), up, up, up, up, up, up, see("301-long-note-bottom"), tap("Paint order", { last: true }), see("302-linked-note"), id("phone-back"), { op: "wait", s: 3 }, see("303-back"),
  ...open("&at=mail"), see("201-mail-list"), tap("Marlow, Shipwright lead.*"), see("210-thread"), down, down, see("211-thread-top"), tap(".*Slipway plan"), see("220-linked-note"), tap("Back to the thread"), see("222-back-in-thread"),
  tap("Answer Marlow"), { op: "dismisstip" }, kb, see("230-reply-keyboard"), { op: "type", text: "Yes, order the larch with the oak edge." }, kb, see("231-reply-typed"), tap("Send"), see("232-reply-sent"), right, see("233-chat-swipe-right"),
  ...open("&at=mail"), tap("Tex, Ask anything.*"), see("240-tex-chat"), right, see("241-tex-chat-swipe-right"),
  ...open(), tap("Profile"), see("140-profile"), tap("Settings"), see("141-settings"), right, see("142-settings-swipe-right"), tap("Work"), see("151-tab-work"), tap("Mail"), see("150-tab-mail"),
  ...open("&at=projects"), see("410-work"), tap("Kitchen lead.*"), see("411-lead"), tap("Oven repair.*"), see("412-project-page"), up, see("413-project-page-lower"), right, see("414-back-from-project"),
  ...open("&at=projects"), tap("Areas"), see("420-areas"), tap("Board"), see("421-board"),
  ...open("&note=projects"), see("401-projects-folder"),
];
