/** The deployment selects one canonical workspace slug. The store exposes the
 * effective preview switch to its tools, based on the resolved session. */
export function authorityPreviewEnv(env, session) {
  const slug = env?.CONTEXT_AUTHORITY_PREVIEW_WORKSPACE;
  const enabled = typeof slug === "string" && slug !== "" &&
    typeof session?.workspaceId === "string" && session.workspaceId !== "" &&
    slug === session.workspaceSlug;
  if (!enabled && env?.CONTEXT_AUTHORITY_PREVIEW === undefined) return env;

  // Carry the Worker bindings through with their descriptors and object identity.
  // A raw deployment-wide switch cannot enable the preview.
  return Object.create(Object.getPrototypeOf(env), {
    ...Object.getOwnPropertyDescriptors(env),
    CONTEXT_AUTHORITY_PREVIEW: { value: enabled ? "on" : "off", enumerable: true },
  });
}
