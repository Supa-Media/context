import { useCallback, useEffect, useReducer, type ReactNode } from "react";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { ConvexAuthProvider, type TokenStorage } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import { SupaConvexProvider } from "@supa-media/core/providers";
import { AccountBoundary } from "./AccountBoundary";

export const trial: { keychain: string } = { keychain: "not asked" };
/** Where `SupaConvexProvider` keeps the sign-in: the same places, so nobody is signed out by an update. */
const nativeStorage: TokenStorage = {
  getItem: async (key) => {
    try { const value = await SecureStore.getItemAsync(key); trial.keychain = "reads"; return value; }
    catch (error) { trial.keychain = String(error).slice(0, 200); return null; }
  },
  setItem: (key, value) => SecureStore.setItemAsync(key, value).catch(() => {}),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
};

let open: ConvexReactClient | null = null;
const retired: ConvexReactClient[] = [];

function connection(url: string, unsavedChangesWarning: boolean): ConvexReactClient {
  return (open ??= new ConvexReactClient(url, { unsavedChangesWarning }));
}

/**
 * The app's one connection to the server, a new one for each account.
 * `SupaConvexProvider` keeps a single client for the life of the page and
 * offers no way to change it. Swapped, not remounted: the library signs the
 * new client in, and every hook follows it.
 */
export function AccountConnection({
  url,
  unsavedChangesWarning,
  shouldHandleCode,
  children,
}: {
  url: string | undefined;
  unsavedChangesWarning: boolean;
  shouldHandleCode?: () => boolean;
  children: ReactNode;
}) {
  const [swaps, swapped] = useReducer((count: number) => count + 1, 0);
  const swap = useCallback(() => {
    if (open !== null) retired.push(open);
    open = null;
    swapped();
  }, []);
  // After the library has let go of it: its own clean-up still talks to the old one.
  useEffect(() => {
    for (const client of retired.splice(0)) void client.close().catch(() => {});
  }, [swaps]);
  const replaceURL = useCallback((next: string) => {
    if (Platform.OS === "web") window.history.replaceState(null, "", next);
  }, []);

  // It says what is missing.
  if (!url) return <SupaConvexProvider>{children}</SupaConvexProvider>;
  return (
    <ConvexAuthProvider
      client={connection(url, unsavedChangesWarning)}
      {...(Platform.OS === "web" ? {} : { storage: nativeStorage })}
      replaceURL={replaceURL}
      shouldHandleCode={shouldHandleCode}
    >
      <AccountBoundary onReplaced={swap}>{children}</AccountBoundary>
    </ConvexAuthProvider>
  );
}
