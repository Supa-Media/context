import { useAction, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useQueryWhileSignedIn } from "../useQueryWhileSignedIn";

export function useBotHookList(workspaceId: string) {
  return useQueryWhileSignedIn(api.functions.botHooks.botHookList, { workspaceId: workspaceId as Id<"workspaces"> });
}

export function useBotHookSaves(workspaceId: string, bot: string) {
  const id = workspaceId as Id<"workspaces">;
  const setHook = useAction(api.functions.botHooks.setBotHook);
  const testHook = useAction(api.functions.botHooks.testBotHook);
  const removeHook = useMutation(api.functions.botHooks.removeBotHook);
  return {
    async save(address: string, headerLine: string, signingKey: string) {
      await setHook({ workspaceId: id, bot, address, signingKey, ...(headerLine === "" ? {} : { headerLine }) });
    },
    test: () => testHook({ workspaceId: id, bot }),
    async remove() {
      await removeHook({ workspaceId: id, bot });
    },
  };
}
