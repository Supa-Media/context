/** One switch for the entire managed fleet in a workspace ("on" for every
 * workspace, or a specific workspace slug). The slug comes from the
 * authenticated session, never from a bot card or mail line. */
export function unifiedInbox(env, slug) {
  return env?.CONTEXT_BOT_RUNNER === "on" && typeof slug === "string" &&
    slug.length > 0 && (env.CONTEXT_UNIFIED_INBOX === "on" || env.CONTEXT_UNIFIED_INBOX === slug);
}
