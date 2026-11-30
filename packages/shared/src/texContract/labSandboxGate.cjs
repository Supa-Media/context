/**
 * A Lab test chat's gate, as Tex and the gateway both read it (docs/decisions/texting-assistant/lab-sandbox.md).
 *
 * A test turn's env carries its gate under `LAB_SANDBOX_KEY`; a real request's never does. What a test turn may
 * reach is the gateway's call (`apps/mcp/src/labSandbox/policy.js`): every MCP tool call passes it there
 * (`tools/session.js`), and the tools Tex runs itself are answered by `sandboxedTool` below, which hands the call
 * to the answer the gateway's policy registers when it loads (`answerSandboxedWith`). With a gate and no answer
 * registered, nothing runs: a test turn never reaches a real tool by default.
 */

const LAB_SANDBOX_KEY = "LAB_SANDBOX_GATE";

/** The gate a request's env carries, or null on every real request. */
function sandboxGateOf(env) {
  const gate = env?.[LAB_SANDBOX_KEY];
  return gate && typeof gate === "object" && typeof gate.record === "function" ? gate : null;
}

/**
 * Tools that need a browser or one of the person's computers, which a test chat never has (`policy.js` `toolAnswer`
 * refuses them).
 */
const NO_MACHINE = /^(browse|fill_login|make_login|fill_card|sign_out_browser|delegate)$|computer|machine/;

/**
 * Whether a Lab test chat refuses this tool for wanting a browser or a computer. The turn's tool list leaves such a
 * tool out (`turnWeb.js`), so what the turn is told it can do is what the gateway's check lets it do.
 */
function sandboxRefusesTool(env, name) {
  return sandboxGateOf(env) !== null && typeof name === "string" && NO_MACHINE.test(name);
}

/**
 * A consent-gated tool's own check (`commandTools.js` `precheck`) in a test chat: the tool itself is answered as done
 * without running, so its check runs here first and a refusal stands, as it would in a real chat (Dev2,
 * 2026-11-22: the Lab never showed the judge refusing a share). Null on every real turn and when the check passes.
 */
async function sandboxPrecheck(env, precheck, args) {
  if (typeof precheck !== "function" || sandboxGateOf(env) === null) return null;
  const refused = await precheck(args);
  if (refused) sandboxGateOf(env).record({ kind: "Refused", summary: "consent check refused the change", tool: "consent" });
  return refused ?? null;
}

let answer = null;

/** The gateway's policy registers its answer for a test turn's tool (`policy.js`), once, as it loads. */
function answerSandboxedWith(answerer) {
  answer = typeof answerer === "function" ? answerer : null;
}

const NOT_RUN = Object.freeze({ content: [Object.freeze({ type: "text", text: "Not run." })], isError: true });

/**
 * A tool Tex runs itself, on a turn's env: null on every real turn, whose env carries no gate (`agent/turn.js`), and
 * otherwise the gateway's answer for a test chat (`policy.js` `sandboxedTool`).
 */
async function sandboxedTool(env, call) {
  if (sandboxGateOf(env) === null) return null;
  return typeof answer === "function" ? await answer(env, call) : NOT_RUN;
}

module.exports = { LAB_SANDBOX_KEY, sandboxGateOf, NO_MACHINE, sandboxRefusesTool, sandboxPrecheck, answerSandboxedWith, sandboxedTool };
