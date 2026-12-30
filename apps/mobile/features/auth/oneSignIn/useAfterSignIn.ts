import { useCallback, useEffect, useRef, useState } from "react";
import { useConvexAuth, useQuery } from "convex/react";
import { useRouter } from "expo-router";
import { api } from "@context/convex/_generated/api";
import { afterNamePickedHref } from "../../onboarding/resume";
import { landAfterSignIn } from "../landing";
import { holdAuthBounce } from "./authBounce";

/**
 * What happens once a code (or Google) has signed somebody in: an account with no personal workspace picks its
 * @handle (the sketch's "Pick your name") and goes on through the first run's storage step to `next`; everybody else
 * lands on `next` straight away. `wait` keeps them here while the screen has one more thing to do
 * (Google's emailed proof). The `(auth)` layout's own bounce is held while this screen is up (`authBounce.ts`).
 */
export function useAfterSignIn(next: string, wait = false) {
  const router = useRouter();
  const { isAuthenticated } = useConvexAuth();
  const [signedIn, setSignedIn] = useState(false);
  const landed = useRef(false);
  const named = useRef(false);
  const workspaces = useQuery(api.functions.workspaces.listMyWorkspaces, signedIn && isAuthenticated ? {} : "skip") as
    | Array<{ kind: string; role: string }>
    | undefined;
  const known = workspaces !== undefined && !(workspaces instanceof Error);
  const hasHandle = known && workspaces.some((w) => w.kind === "personal" && w.role === "owner");

  useEffect(() => holdAuthBounce(), []);

  const land = useCallback(() => {
    if (landed.current) return;
    landed.current = true;
    landAfterSignIn(named.current ? afterNamePickedHref(next) : next, (href) => router.replace(href));
  }, [next, router]);

  // Asked for a name, so the workspace is new and has no storage yet. Kept, because the list may show the new
  // workspace (and land them) before the name step says it is done.
  const asksName = signedIn && !wait && known && !hasHandle;
  if (asksName) named.current = true;

  useEffect(() => {
    if (signedIn && !wait && hasHandle) land();
  }, [signedIn, wait, hasHandle, land]);

  return {
    signedIn,
    markSignedIn: () => setSignedIn(true),
    /** Signed in, nothing else to wait for, and the account has no @handle (personal workspace) yet. */
    asksName,
    land,
  };
}
