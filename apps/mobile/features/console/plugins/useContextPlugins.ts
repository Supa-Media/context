import { useCallback, useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { describeQueryFailure } from "../failure";
import type { ContextPlugin, ContextPluginsView } from "./contextPlugins";

/** The server's own words where there are any, else what to do next. */
function whyNotSaved(error: unknown): string {
  const failure = describeQueryFailure(error, "that app");
  if (failure.detail !== undefined) return failure.detail;
  // Its general answer is about a page that didn't load, and this is a change.
  const general = failure.headline === describeQueryFailure(null, "that app").headline;
  return general ? "Try again in a moment." : `${failure.headline}. ${failure.next}`;
}

/**
 * The built-in plugins of one context, bound to the control plane.
 *
 * ## It reads on mount, unlike the inventory beside it
 *
 * `usePlugins` deliberately waits to be asked, because a scan opens every
 * bundle in somebody's vault — dozens of object reads they did not request.
 * This reads one small object, and the answer is the panel: a settings screen
 * that showed five rows only after you pressed a button would be asking
 * somebody to press a button to find out what their context can do.
 *
 * ## Any member reads; only an owner writes
 *
 * The role gate is the server's (`setPluginEnabled` refuses below `owner`), and
 * `canManage` comes back from it rather than being re-derived here. That is the
 * `useMeaningSearch` rule rather than the `usePlugins` one, and the difference is
 * on purpose: a scan is withheld from a member entirely, so the decision has to
 * be made before the call; here the list is theirs to see, and only the
 * controls are not — so the server's own answer is the one the panel draws.
 *
 * Called from `useLiveConsoleData`, which owns every subscription the console
 * makes — do not call this from a pane. The one other caller stands outside the
 * console (`../../meetings/useOwnSwitchAgain.ts`).
 */
export function useContextPlugins(options: {
  workspaceId: Id<"workspaces"> | null;
  /** Another number asks again. */
  times?: number;
}): ContextPluginsView {
  const { workspaceId, times = 0 } = options;
  const list = useAction(api.functions.contextPlugins.listPlugins);
  const set = useAction(api.functions.contextPlugins.setPluginEnabled);

  const [view, setView] = useState<ContextPluginsView>({ state: "loading" });
  const [pending, setPending] = useState<string | undefined>(undefined);

  /*
    Switching context must not leave one context's switches on screen under
    another's name. The ticket also drops an answer still in flight for the
    context we navigated away from — without it, a slow read of the previous
    bucket lands after the new one and silently describes the wrong workspace.
  */
  const requested = useRef(0);
  const loadedFor = useRef({ workspaceId, times });

  const apply = useCallback(
    (result: {
      plugins: ContextPlugin[];
      settingsError: string | null;
      canManage: boolean;
    }) => {
      setView({
        state: "ready",
        plugins: result.plugins.filter(plugin => !result.plugins.some(parent =>
          parent.id === "context-app-" + plugin.id.slice("context-".length) && !parent.enabled
        )),
        settingsError: result.settingsError,
        canManage: result.canManage,
      });
    },
    [],
  );

  useEffect(() => {
    loadedFor.current = { workspaceId, times };
    requested.current += 1;
    const ticket = requested.current;
    setPending(undefined);
    setView((last) => (last.state === "loading" ? last : { state: "loading" }));
    if (workspaceId === null) return;
    void (async () => {
      try {
        const result = await list({ workspaceId });
        if (ticket !== requested.current) return;
        apply(result);
      } catch (error) {
        if (ticket !== requested.current) return;
        const failure = describeQueryFailure(error, "the apps in this workspace");
        setView({
          state: "failed",
          reason: [failure.headline, failure.detail].filter(Boolean).join(" — "),
        });
      }
    })();
  }, [apply, list, times, workspaceId]);

  const setEnabled = useCallback(
    (pluginId: string, enabled: boolean) => {
      if (workspaceId === null) return;
      const ticket = requested.current;
      setPending(pluginId);
      setView((last) => (last.state === "ready" ? { ...last, changeError: undefined } : last));
      void (async () => {
        try {
          const result = await set({ workspaceId, pluginId, enabled });
          if (ticket !== requested.current) return;
          /*
            The server's answer, not an optimistic flip. The write is one
            conditional write against a file another owner may have changed a
            second ago, so what comes back is what the bucket now says — which
            is the only thing a switch should be drawn from.
          */
          apply(result);
        } catch (error) {
          if (ticket !== requested.current) return;
          const changeError = { id: pluginId, words: whyNotSaved(error) };
          // Nothing was saved, so the switches stay as the workspace has them and can be pressed again.
          setView((last) => (last.state === "ready" ? { ...last, changeError } : last));
        } finally {
          if (ticket === requested.current) setPending(undefined);
        }
      })();
    },
    [apply, set, workspaceId],
  );

  if (loadedFor.current.workspaceId !== workspaceId || loadedFor.current.times !== times) return { state: "loading" };
  if (view.state !== "ready") return view;
  // No controls while one is in flight: two switches pressed in the same second
  // are two read-modify-writes of one file, and the loser of that race is a
  // decision somebody made and did not get.
  if (pending !== undefined) return { ...view, pending };
  return { ...view, actions: { setEnabled } };
}
