// A project's steps, one a row: `lifecycle.csv` in its folder, or `<note>.lifecycle.csv` beside a one-note project.
//
// Two shapes are in use, owner with approvers and assignee with depends_on, and no old file is rewritten. So both are
// here, only `id` and `step` are required, and every column but `state` may go as a file moves from one shape to the other.
// All are text, judged as before by the app's own rules (`rules/`): dates are written in words, and states with reasons.
//
// `evidence` and `check_run` may hold a check's receipt (`rules/seatSteps.js` `writeRun`), which the object never keeps: of
// one it gets the text before the receipt, of the other how many checks failed.
const text = (name, more = {}) => ({ name, type: "text", removable: true, ...more });

export const lifecycleSheet = {
  id: "lifecycle", version: 2, file: "lifecycle.csv", key: "id",
  columns: [
    { name: "id", type: "text", required: true },
    { name: "step", type: "text", required: true },
    { name: "state", type: "text", lookup: true },
    text("owner", { lookup: true }), text("assignee", { lookup: true }), text("waiting_on", { lookup: true }),
    ...["type", "builder", "seat", "approvers", "approved", "fyi", "by", "at", "due", "link", "note", "estimate_min",
      "block_reason", "blocked_by", "depends_on", "done_when", "instructions", "prompt"].map((name) => text(name)),
    text("evidence", { keeps: { before: ["[check: ticket", "[check: fails"] } }), text("check_run", { keeps: { numberAfter: "fails" } }),
  ],
};
