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
  const { status, ...answer } = body.action === "approve" ? await m.approve(body.move) : await m.step(body);
  process.stdout.write(`${JSON.stringify({ status, answer })}\n`);
}
