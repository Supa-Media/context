import type { ConsoleContext } from "@context/organization/host/start";

export function organizationVisible(
  context: Pick<ConsoleContext, "kind" | "role"> | null,
  demo: boolean,
): boolean {
  return !demo && context?.kind === "shared" &&
    (context.role === "owner" || context.role === "editor" || context.role === "member");
}
