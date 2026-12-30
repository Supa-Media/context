/**
 * A bot runner environment's note (`packages/shared/src/botEnvironment.cjs`, SUPA-208): what it parses to, and what it
 * refuses, a secret-shaped variable above all. Fake values throughout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import botEnvironment from "../../../packages/shared/src/botEnvironment.cjs";

const { parseEnvironment, hostOf, hostMatches, repoOf, headerOf, schemeOf, headerValueOf, environmentPathOf, cardEnvironment, validName } = botEnvironment;

const FENCE = "```";
const note = (front, body = "") => `---\n${front}\n---\n${body}`;

test("a full note parses to its network, hosts, repos, setup and variables", () => {
  const text = note(
    "network: allowlist\nhosts: [registry.npmjs.org, \"*.pypi.org\"]\nrepos:\n  - acme/site\n  - acme/tools.git",
    `# Web\n\n## Setup\n\n${FENCE}bash\nnpm ci\nnpm run build\n${FENCE}\n\n## Variables\n\n${FENCE}\nNODE_ENV=production\n# a comment\nREGION=\"us-east\"\n${FENCE}\n`,
  );
  assert.deepEqual(parseEnvironment(text, "web"), {
    environment: {
      name: "web",
      network: "allowlist",
      hosts: ["registry.npmjs.org", "*.pypi.org"],
      repos: ["acme/site", "acme/tools"],
      setup: "npm ci\nnpm run build",
      variables: { NODE_ENV: "production", REGION: "us-east" },
    },
  });
});

test("an empty note is an allowlist with nothing on it", () => {
  assert.deepEqual(parseEnvironment("", "bare").environment, { name: "bare", network: "allowlist", hosts: [], repos: [], setup: "", variables: {} });
  assert.equal(parseEnvironment(note("network: full"), "x").environment.network, "full");
  // A sign-in's label is a short word. A line that isn't one, an email included, is left out and stops no run.
  assert.deepEqual(parseEnvironment(note("accounts: [claude-code/account-1=team, codex/account-1=ada@example.test, account-2=x]"), "x").environment.accounts, { "claude-code/account-1": "team" });
  assert.equal("accounts" in parseEnvironment(note("accounts: [nonsense]"), "x").environment, false);
  assert.equal(parseEnvironment(note("network: none"), "x").environment.network, "none");
});

for (const [why, text, name] of [
  ["an unknown network", note("network: open"), "x"],
  ["a host with a scheme", note("hosts: [https://example.com]"), "x"],
  ["a host with a path", note("hosts: [example.com/api]"), "x"],
  ["a host with a port", note("hosts: [example.com:8443]"), "x"],
  ["a bare address", note("hosts: [10.0.0.1]"), "x"],
  ["a one-label host", note("hosts: [localhost]"), "x"],
  ["a repo that is a URL", note("repos: [https://github.com/acme/site]"), "x"],
  ["a repo with no owner", note("repos: [site]"), "x"],
  ["a lower-case variable", note("x: y", `## Variables\n${FENCE}\nnode_env=x\n${FENCE}`), "x"],
  ["a variable the run sets", note("x: y", `## Variables\n${FENCE}\nPATH=/tmp\n${FENCE}`), "x"],
  ["a preload variable", note("x: y", `## Variables\n${FENCE}\nLD_PRELOAD=/tmp/x.so\n${FENCE}`), "x"],
  ["a worktree switch", note("x: y", `## Variables\n${FENCE}\nHELPER_WORKTREE_MAX_MIB=1\n${FENCE}`), "x"],
  ["a worktree path", note("x: y", `## Variables\n${FENCE}\nHELPER_WORKTREE=/tmp/x\n${FENCE}`), "x"],
  ["a git directory override", note("x: y", `## Variables\n${FENCE}\nGIT_DIR=/tmp/x\n${FENCE}`), "x"],
  ["a git config env override", note("x: y", `## Variables\n${FENCE}\nGIT_CONFIG_COUNT=1\n${FENCE}`), "x"],
  ["a git exec path override", note("x: y", `## Variables\n${FENCE}\nGIT_EXEC_PATH=/tmp/x\n${FENCE}`), "x"],
  ["a git ssh command override", note("x: y", `## Variables\n${FENCE}\nGIT_SSH_COMMAND=/tmp/x\n${FENCE}`), "x"],
  ["a setup section with no block", note("x: y", "## Setup\nnpm ci\n"), "x"],
  ["a bad name", "", "Web Env"],
  ["a name that lands on a bot's own file", "", "about"],
]) {
  test(`refused: ${why}`, () => {
    assert.equal(typeof parseEnvironment(text, name).error, "string");
  });
}

for (const [why, line] of [
  ["a token by its shape", `NPM_KEY=npm_${"a1".repeat(20)}`],
  ["a GitHub token", `GH=ghp_${"A1".repeat(15)}`],
  ["a name that says secret", "DB_PASSWORD=hunter22x"],
  ["an Anthropic key", `MODEL_KEY=sk-ant-api03-${"x".repeat(30)}`],
  ["a long opaque value", `BLOB=${"ab12".repeat(12)}`],
]) {
  test(`a secret-shaped variable is refused: ${why}`, () => {
    const answer = parseEnvironment(note("x: y", `## Variables\n${FENCE}\n${line}\n${FENCE}`), "x");
    assert.match(answer.error, /looks like a secret/);
  });
}

test("hosts, repos, headers and schemes", () => {
  assert.equal(hostOf("API.Example.com."), "api.example.com");
  assert.equal(hostOf("*.example.com"), "*.example.com");
  assert.equal(hostOf("*.com"), null);
  assert.equal(hostMatches("*.example.com", "a.example.com"), true);
  assert.equal(hostMatches("*.example.com", "example.com"), false);
  assert.equal(hostMatches("*.example.com", "evilexample.com"), false);
  assert.equal(hostMatches("example.com", "example.com.evil.test"), false);
  assert.equal(repoOf("acme/.git"), null);
  assert.equal(headerOf(undefined), "Authorization");
  assert.equal(headerOf("x-api-key"), "x-api-key");
  for (const bad of ["Host", "content-length", "Cookie", "a b", "x:y"]) assert.equal(headerOf(bad), null, bad);
  assert.equal(schemeOf(undefined, "Authorization"), "Bearer");
  assert.equal(schemeOf(undefined, "x-api-key"), "");
  assert.equal(schemeOf("token", "Authorization"), "token");
  assert.equal(schemeOf("two words", "Authorization"), null);
  assert.equal(headerValueOf("Bearer", "v"), "Bearer v");
  assert.equal(headerValueOf("", "v"), "v");
});

test("the note sits in the owner's environments folder beside the card, and the card picks it", () => {
  assert.equal(environmentPathOf("bots/nora/ledger/about.md", "web"), "bots/nora/environments/web.md");
  assert.equal(environmentPathOf("bots/nora/ledger/notes.md", "web"), null);
  assert.equal(environmentPathOf("bots/nora/ledger/about.md", "../x"), null);
  assert.equal(cardEnvironment({ environment: "Web" }), "web");
  assert.equal(cardEnvironment({}), null);
  assert.deepEqual(cardEnvironment({ environment: "../../x" }), { error: "invalid" });
  assert.equal(validName("sessions"), false);
});

test("an existing note with benign git author variables still parses", () => {
  const parsed = parseEnvironment(note("x: y", `## Variables\n${FENCE}\nGIT_AUTHOR_NAME=Bot\nGIT_COMMITTER_NAME=Bot\n${FENCE}`), "x");
  assert.equal(parsed.error, undefined, parsed.error);
  assert.deepEqual(parsed.environment.variables, { GIT_AUTHOR_NAME: "Bot", GIT_COMMITTER_NAME: "Bot" });
});

test("existing notes can still disable reading the system Git config", () => {
  const parsed = parseEnvironment(note("x: y", `## Variables\n${FENCE}\nGIT_CONFIG_NOSYSTEM=1\n${FENCE}`), "x");
  assert.equal(parsed.environment?.variables.GIT_CONFIG_NOSYSTEM, "1");
});
