// Phone screens in the app, in four parts that run side by side. Made-up data only.
const U = "context:///e2e-fixture?screen=phone-shell";
const open = (q = "") => [{ op: "relaunch" }, { op: "open", url: U + q }, { op: "wait", s: 6 }];
const see = (name) => ({ op: "shot", name });
const move = (op) => (x1, y1, x2, y2) => ({ op, from: [x1, y1], to: [x2, y2] });
const swipe = move("swipe"), flick = move("flick");
const right = swipe(0.15, 0.5, 0.9, 0.5), left = swipe(0.85, 0.5, 0.1, 0.5);
const up = swipe(0.5, 0.75, 0.5, 0.2), down = swipe(0.5, 0.35, 0.5, 0.82);
const tap = (label, extra = {}) => ({ op: "tap", label, ...extra });
const wait = (s) => ({ op: "wait", s });
const back = [{ op: "tap", id: "phone-back" }, wait(5)];
const kb = { op: "keyboard" };
const link = tap("Paint order", { last: true });
export default {
  home: [
    ...open(), see("101-home"), right, wait(3), see("102-swipe-right-middle"),
    ...open(), swipe(0.15, 0.82, 0.9, 0.82), wait(3), see("103-swipe-right-low"),
    ...open(), flick(0.15, 0.5, 0.9, 0.5), see("104-flick-right"),
    ...open(), flick(0.3, 0.2, 0.95, 0.2), see("105-flick-right-title"),
    ...open(), left, wait(3), see("106-swipe-left"),
    ...open(), down, see("107-pull-down"),
    ...open("&note=refit"), right, see("111-note-files"), left, see("112-note-files-closed"), left, see("113-note-panel"), right, see("115-note-panel-closed"),
    ...open("&note=refit"), swipe(0.005, 0.5, 0.8, 0.5), wait(3), see("116-note-edge-swipe"),
  ],
  long: [
    ...open("&note=refit"), up, up, up, up, up, up, up, see("301-before-link"), link, wait(10), see("302-linked-note"), ...back, see("303-back"),
    up, up, up, see("304-before-link-again"), link, wait(10), see("305-linked-again"), ...back, see("306-back-again"),
  ],
  mail: [
    ...open("&at=mail"), see("201-mail-list"), tap("Marlow, Shipwright lead.*"), see("210-thread"), down, down, see("211-thread-top"), tap(".*Slipway plan"), wait(8), see("220-linked-note"), tap("Back to the thread"), wait(4), see("222-back-in-thread"),
    tap("Answer Marlow"), { op: "dismisstip" }, wait(3), kb, see("230-reply-keyboard"), { op: "type", text: "Yes, order the larch with the oak edge." }, wait(3), kb, see("231-reply-typed"), tap("Send"), wait(4), see("232-reply-sent"), right, wait(3), see("233-chat-swipe-right"),
    ...open("&at=mail"), tap("Tex, Ask anything.*"), see("240-tex-chat"), right, wait(3), see("241-tex-swipe-right"),
  ],
  work: [
    ...open("&at=projects"), see("410-work"), tap("Kitchen lead.*"), see("411-lead"), tap("Oven repair.*"), see("412-project-page"), up, see("413-project-lower"), ...back, see("414-back-from-project"),
    ...open("&at=projects"), tap("Areas"), see("420-areas"), tap("Board"), see("421-board"),
    ...open("&note=projects"), wait(10), see("401-projects-folder"),
    ...open(), tap("Profile"), see("140-profile"), tap("Settings"), see("141-settings"), right, wait(3), see("142-settings-swipe-right"), tap("Work"), see("151-tab-work"), tap("Mail"), see("150-tab-mail"),
  ],
};
