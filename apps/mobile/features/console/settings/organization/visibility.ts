import type { ConsoleContext } from "../../types";

export function organizationVisible(
  context: Pick<ConsoleContext, "kind" | "role"> | null,
  demo: boolean,
): boolean {
  return !demo && context?.kind === "shared" &&
    (context.role === "owner" || context.role === "editor" || context.role === "member");
}
