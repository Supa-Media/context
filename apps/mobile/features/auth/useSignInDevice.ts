import { useEffect } from "react";
import { Platform } from "react-native";
import { useAction, useConvexAuth } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "@context/convex/_generated/api";

/**
 * Tell the control plane which device this session signed in from (sign-in
 * alerts step 2, SUPA-5; `apps/convex/functions/lib/signInDevices.ts`), once
 * per session.
 *
 * The id is the server's. On the web this script never sees it: the router's
 * `/sign-in/device` reads and sets it as an httpOnly cookie. In the phone
 * app there is no cookie, so it is kept in the OS keychain or keystore
 * (`expo-secure-store`) and offered back on the next sign-in; clearing it
 * means one new-device alert, the safe way to fail. Never sent anywhere else.
 *
 * While the server's flag is off it answers nothing and nothing is kept.
 * Failures are dropped: a session whose device never reports is treated as
 * a new device, which is also the safe way to fail.
 */
const DEVICE_KEY = "context.signInDevice";
const REPORTED_KEY = "context.signInDeviceSession";

/** The session id a Convex Auth token names (`userId|sessionId`), or null. */
export function sessionOfToken(token: string | null | undefined): string | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown };
    const session = typeof json.sub === "string" ? json.sub.split("|")[1] : undefined;
    return session && /^[A-Za-z0-9]{8,64}$/.test(session) ? session : null;
  } catch {
    return null;
  }
}

/** "Context app on iPhone", for Account › Signed in. */
export function appLabel(os: string = Platform.OS): string {
  if (os === "ios") return "Context app on iPhone";
  if (os === "android") return "Context app on Android";
  if (os === "macos") return "Context app on Mac";
  return "Context app";
}

export function useSignInDevice(): void {
  const { isAuthenticated } = useConvexAuth();
  const token = useAuthToken();
  const report = useAction(api.functions.signInAlerts.reportDevice);
  const session = isAuthenticated ? sessionOfToken(token) : null;

  useEffect(() => {
    if (session === null) return;
    let live = true;
    void (async () => {
      try {
        if (Platform.OS === "web") {
          if (window.localStorage.getItem(REPORTED_KEY) === session) return;
          const answer = await fetch("/sign-in/device", {
            method: "POST",
            credentials: "same-origin",
            headers: { Authorization: `Bearer ${token}` },
          });
          // Marked done only once recorded: while the flag is off, every session tries again.
          const { recorded } = answer.ok ? ((await answer.json()) as { recorded?: boolean }) : {};
          if (recorded === true && live) window.localStorage.setItem(REPORTED_KEY, session);
          return;
        }
        const SecureStore = await import("expo-secure-store");
        if ((await SecureStore.getItemAsync(REPORTED_KEY)) === session) return;
        const kept = await SecureStore.getItemAsync(DEVICE_KEY);
        const { device } = await report(kept === null ? { label: appLabel() } : { device: kept, label: appLabel() });
        if (device !== undefined && device !== kept) {
          await SecureStore.setItemAsync(DEVICE_KEY, device, {
            keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
          });
        }
        if (device !== undefined && live) await SecureStore.setItemAsync(REPORTED_KEY, session);
      } catch {
        // Unreported: the server treats this sign-in as a new device.
      }
    })();
    return () => {
      live = false;
    };
    // The token refreshes hourly; the session it names is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, report]);
}
