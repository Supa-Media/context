import { useEffect, useRef } from "react";
import { forgetOpenedPages } from "./forget";

/** Drops the opened pages this tab holds when it goes from signed in to signed out, whichever tab ended the session. */
export function useForgetPagesSignedOut(auth: { readonly isLoading: boolean; readonly isAuthenticated: boolean }): void {
  const wasIn = useRef(false);
  const { isLoading, isAuthenticated } = auth;
  useEffect(() => {
    if (isLoading) return;
    if (wasIn.current && !isAuthenticated) void forgetOpenedPages();
    wasIn.current = isAuthenticated;
  }, [isLoading, isAuthenticated]);
}
