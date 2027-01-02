import { AppState } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { TokenStorage } from "@convex-dev/auth/react";

/** The saved sign-in, as `@convex-dev/auth` names it. */
const SIGN_IN = "__convexAuthJWT_";
/** How soon a sign-in the phone refused to read is asked for again, and how far apart the asks grow. */
export const SIGN_IN_AGAIN_MS = 300;
export const SIGN_IN_AGAIN_MOST_MS = 5_000;

/** A locked phone keeps its keychain shut, and may start the app behind the lock. */
function inFront(): Promise<void> {
  if (AppState.currentState === "active") return Promise.resolve();
  return new Promise((resolve) => {
    const heard = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      heard.remove();
      resolve();
    });
  });
}

/**
 * The saved sign-in, asked for until the phone gives an answer. The library reads it once at the start and never hears
 * of a failure, so one refusal would leave the app waiting, and empty, until it is closed. Never null for a refusal:
 * signed out turns this phone's alerts off and lets go of its saved notes, which not being able to read does not mean.
 */
async function readSignIn(key: string): Promise<string | null> {
  for (let again = SIGN_IN_AGAIN_MS; ; again = Math.min(again * 2, SIGN_IN_AGAIN_MOST_MS)) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, again));
      await inFront();
    }
  }
}

/** Where `SupaConvexProvider` keeps the sign-in: the same places, so nobody is signed out by an update. */
export const nativeStorage: TokenStorage = {
  // Only the sign-in: the library hears of a refresh token that can't be read, and asks again itself.
  getItem: (key) => (key.startsWith(SIGN_IN) ? readSignIn(key) : SecureStore.getItemAsync(key)),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
};
