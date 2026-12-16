// No SDK, API key or credential substitution. Only the official client handles Google access.
export const googleLogin = (raw) => {
  const link = raw.match(/https:\/\/accounts\.google\.com\/[^\s\x1b]+/)?.[0];
  if (!link || link.length > 4096) return null;
  try {
    const u = new URL(link);
    if (
      u.origin !== "https://accounts.google.com" ||
      u.pathname !== "/o/oauth2/auth" ||
      u.hash ||
      u.searchParams.get("redirect_uri") !==
        "https://antigravity.google/oauth-callback" ||
      u.searchParams.get("response_type") !== "code" ||
      u.searchParams.get("code_challenge_method") !== "S256" ||
      !u.searchParams.get("state") ||
      !u.searchParams.get("code_challenge")
    )
      return null;
    for (const k of u.searchParams.keys()) {
      if (
        ![
          "access_type",
          "client_id",
          "code_challenge",
          "code_challenge_method",
          "prompt",
          "redirect_uri",
          "response_type",
          "scope",
          "state",
        ].includes(k) ||
        u.searchParams.getAll(k).length !== 1
      )
        return null;
    }
    return u.href;
  } catch {
    return null;
  }
};

// The account catalog is authoritative. Preserve case, order and unfamiliar IDs.
export function agyModels(text) {
  const rows = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [id, label, ...rest] = line.split("\t");
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id) ||
      !label ||
      rest.length ||
      !/^[\p{L}\p{N} ().+/_-]{1,150}$/u.test(label) ||
      rows.has(id) ||
      rows.size >= 300
    )
      return [];
    rows.set(id, label);
  }
  return Array.from(rows, ([id, label]) => ({ id, label }));
}

export function agyQuota(raw) {
  let groups;
  try {
    groups = JSON.parse(raw)?.command?.data?.groups;
  } catch {
    return [];
  }
  if (!Array.isArray(groups) || !groups.length || groups.length > 50) return [];
  const safe = [];
  for (const group of groups) {
    if (!Array.isArray(group?.buckets) || !group.buckets.length) return [];
    const buckets = [];
    for (const b of group.buckets) {
      if (
        !/^[\w -]{1,32}$/.test(b?.window ?? "") ||
        !Number.isFinite(b.remaining_fraction) ||
        b.remaining_fraction < 0 ||
        b.remaining_fraction > 1 ||
        !Number.isFinite(Date.parse(b.reset_time))
      )
        return [];
      buckets.push({
        window: b.window,
        remaining: b.remaining_fraction,
        reset: new Date(b.reset_time).toISOString(),
      });
    }
    safe.push({ buckets });
  }
  return safe;
}

export function agyResult(text) {
  let final;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      return { is_error: true };
    }
    if (item?.event === "result") final = item.result;
  }
  const count = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);
  return {
    is_error: final?.status !== "SUCCESS" || !!final?.error,
    num_turns: count(final?.num_turns),
    usage: {
      input_tokens: count(final?.usage?.input_tokens),
      output_tokens: count(final?.usage?.output_tokens),
    },
  };
}
