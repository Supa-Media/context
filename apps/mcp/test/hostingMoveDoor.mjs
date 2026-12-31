// The real route and workspace object over stdin and stdout, a line a call, for the Mac app's own code to move a
// workspace against (`the_real_workspace_object_agrees` in apps/desktop-tauri/crates/device-link/src/moves/tests.rs).
import { createInterface } from "node:readline";
import { moving } from "./hostingMove.helpers.mjs";
import { workspaceId } from "./moveLinks.helpers.mjs";

// The object's own log lines are not answers.
console.log = console.error;
const m = await moving(JSON.parse(process.argv[2]));
for await (const line of createInterface({ input: process.stdin })) {
  const body = { ...JSON.parse(line), workspaceId };
  if (body.action === "born") {
    // On this Mac since it was made: its place here is still being made the first time it asks.
    Object.assign(m.plane, { local: body.serverId, ready: false });
    process.stdout.write(`${JSON.stringify({ status: 200, answer: { ok: true } })}\n`);
    continue;
  }
  const { status, ...answer } = body.action === "approve" ? await m.approve(body.move) : await m.step(body);
  if (body.action === "room") m.plane.ready = true;
  process.stdout.write(`${JSON.stringify({ status, answer })}\n`);
}
