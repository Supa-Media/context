// The Codex CLI reads only placeholders. Cloudflare supplies the real authorization
// on model requests. The ephemeral home is swept with the run, outside ~/work.
export function codexSetup(withContext) {
  return [
    "unset OPENAI_API_KEY CODEX_API_KEY CODEX_ACCESS_TOKEN OPENAI_BASE_URL CODEX_APP_SERVER_LOGIN_CLIENT_ID CODEX_REFRESH_TOKEN_URL_OVERRIDE",
    // Codex refuses to create helper aliases inside its temporary directory.
    // Give each run separate private directories, both removed by the run sweep.
    "export CODEX_HOME=/tmp/run/codex TMPDIR=/tmp/run/scratch",
    'mkdir -p -m 700 "$CODEX_HOME" "$TMPDIR" || exit 1',
    "node <<'CODEX_SETUP'",
    'const fs = require("node:fs");',
    'const claims = {exp:Math.ceil(Date.now()/1000)+7200,"https://api.openai.com/auth":{chatgpt_account_id:"injected"}};',
    'const placeholder = "e30."+Buffer.from(JSON.stringify(claims)).toString("base64url")+".AA";',
    'fs.writeFileSync(process.env.CODEX_HOME+"/auth.json",JSON.stringify({auth_mode:"chatgpt",OPENAI_API_KEY:null,tokens:{id_token:placeholder,access_token:placeholder,account_id:"injected",refresh_token:"injected"},last_refresh:new Date().toISOString()}));',
    ...(withContext
      ? [
          "const url = JSON.parse(process.env.MCP_CONFIG).mcpServers.context.url;",
          'const config = ["[agents]", "max_threads = "+Number(process.env.INBOX_HELPER_LIMIT), "[mcp_servers.context]", "required = true", "url = "+JSON.stringify(url), "bearer_token_env_var = \\"CONTEXT_TOKEN\\""];',
          'fs.writeFileSync(process.env.CODEX_HOME+"/config.toml",config.join("\\n"));',
        ]
      : []),
    "CODEX_SETUP",
  ].join("\n");
}

export const CODEX =
  "codex exec --json --ephemeral --skip-git-repo-check --model \"$MODEL\" -c 'approval_policy=\"never\"' -c 'sandbox_mode=\"danger-full-access\"' -c 'features.multi_agent=true'";

// The owner receives the user code through Setup or a trusted MCP client. No workspace restore, tools, mail or grant in a login box.
export function deviceCode(screen) {
  const plain = screen.replace(/\x1b\[[0-9;]*m/g, "");
  return plain.match(/\b[A-Z0-9]{4,6}-[A-Z0-9]{4,6}\b/)?.[0] ?? null;
}
