// Trust only the injected model endpoint's subscription decision. Never scan
// messages, stderr, tool results or generated text for a quota phrase.
export function quotaDenied(request, response) {
  const url = new URL(request.url);
  if (
    request.method !== "POST" ||
    url.origin !== "https://api.anthropic.com" ||
    url.pathname !== "/v1/messages" ||
    response.status !== 429
  )
    return false;
  const header = (name) => response.headers.get("anthropic-ratelimit-unified-" + name);
  return (
    header("status") === "rejected" &&
    /^(five_hour|seven_day|seven_day_sonnet|seven_day_opus)$/.test(header("representative-claim") ?? "")
  );
}

export async function codexQuotaDenied(request, response) {
  const url = new URL(request.url);
  if (
    response.status !== 429 ||
    request.method !== "POST" ||
    url.origin !== "https://chatgpt.com" ||
    !["/backend-api/codex/responses", "/backend-api/codex/responses/compact"].includes(url.pathname)
  )
    return false;
  const error = await providerError(response);
  return error?.type === "usage_limit_reached" || error?.code === "insufficient_quota";
}

// Read only a bounded JSON error. Preserve the original response for the CLI.
export async function providerError(response) {
  if (!/^application\/json\b/i.test(response.headers.get("content-type") ?? "") || !response.body) return null;
  const reader = response.clone().body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  const timer = setTimeout(cancel, 1000);
  try {
    const bytes = new Uint8Array(8192);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) return null;
      bytes.set(value, size);
      size += value.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)))?.error;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    cancel();
  }
}

export function watchQuota(plan, run, who) {
  const revision = run.claudeRevision || run.fallbackRevision;
  const host = run.harness === "claude-code" ? "api.anthropic.com" : run.harness === "codex" ? "chatgpt.com" : null;
  if (!host || !revision) return null;
  const model = plan.intercepts.find(
    (i) => i.kind === "inject" && i.host === host && i.props.header === "Authorization",
  );
  if (!model) return null;
  const nonce = crypto.randomUUID();
  model.props.quotaWatch = { name: who.workspaceId + ":" + who.bot, nonce };
  return { nonce, revision, claude: !!run.claudeRevision };
}

export function quotaRevision(run, marker, exit, diagnostics) {
  if (!run.quotaWatch || run.quotaWatch.nonce !== marker) return null;
  if (exit !== 1 || diagnostics.maxTurns || !(diagnostics.modelExit === 1 || diagnostics.modelError)) return null;
  return run.quotaWatch.revision;
}
