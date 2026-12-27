// Second pass: find out why the screen is blank. Launch alone first, then the made-up screen.
const see = (name) => ({ op: "shot", name });
const wait = (s) => ({ op: "wait", s });
export default [
  wait(10), see("000-launch-20s"), { op: "open", url: "context:///e2e-fixture?screen=phone-shell" }, wait(20), see("001-fixture"),
];
