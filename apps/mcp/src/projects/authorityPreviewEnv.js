/** The deployment selects all resolved workspaces with `*`, or one by its
 * canonical slug. The store exposes the resulting switch to its tools. */
export function authorityPreviewEnv(env, session) {
  const slug = env?.CONTEXT_AUTHORITY_PREVIEW_WORKSPACE;
  const enabled = typeof session?.workspaceId === "string" && session.workspaceId !== "" &&
    typeof session.workspaceSlug === "string" && session.workspaceSlug !== "" &&
    (slug === "*" || slug === session.workspaceSlug);
  if (!enabled && env?.CONTEXT_AUTHORITY_PREVIEW === undefined) return env;

  // Carry the Worker bindings through with their descriptors and object identity.
  // A raw deployment-wide switch cannot enable the preview.
  return Object.create(Object.getPrototypeOf(env), {
    ...Object.getOwnPropertyDescriptors(env),
    CONTEXT_AUTHORITY_PREVIEW: { value: enabled ? "on" : "off", enumerable: true },
  });
}
