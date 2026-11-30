import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect } from "expo-router";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth } from "convex/react";
import { useColors } from "../design/theme";
import { isRenderLanding, RENDER_PASS_PROVIDER, takeRenderPass, type RenderState } from "./renderPass";

type RenderWindow = {
  __CONTEXT_RENDER__?: unknown;
  __contextRender?: { state: RenderState; signOut?: () => Promise<void> };
  location?: { pathname: string; replace(href: string): void };
};

const scope = (): RenderWindow | undefined => (typeof window === "undefined" ? undefined : (window as unknown as RenderWindow));

/**
 * `/render`: the page-picture browser's way in (`renderPass.ts`). Anyone else who opens it has no pass and is sent
 * home, as if the page did not exist; it never signs in a person who came here by hand.
 */
export function RenderPassScreen() {
  const colors = useColors();
  const { signIn, signOut } = useAuthActions();
  const [target, setTarget] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const win = scope();
    const handed = takeRenderPass(win);
    if (handed === null || win === undefined) {
      setTarget("/");
      return;
    }
    win.__contextRender = { state: "signing-in", signOut: async () => await signOut() };
    void (async () => {
      let signedIn = false;
      try {
        signedIn = (await signIn(RENDER_PASS_PROVIDER, { pass: handed.pass })).signingIn;
      } catch {
        signedIn = false;
      }
      if (!signedIn) {
        win.__contextRender = { state: "refused" };
        setTarget("/");
        return;
      }
      // A real page load, not the router's jump, which drops the query (see `renderPass.ts`). The page it loads
      // answers `shown` itself (`RenderLanding`).
      win.__contextRender = { state: "signed-in", signOut: async () => await signOut() };
      if (win.location) win.location.replace(handed.to);
      else setTarget(handed.to);
    })();
  }, [signIn, signOut]);

  if (target !== null) return <Redirect href={target as never} />;
  return (
    <View style={[styles.ground, { backgroundColor: colors.ground }]} testID="render-pass-page">
      <ActivityIndicator color={colors.text2} size="small" />
    </View>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1, alignItems: "center", justifyContent: "center" },
});

/**
 * On every page, under the Convex provider: the page `/render` went on to says it is shown, once signed in, and
 * gives the browser its sign-out. Does nothing outside the page-picture browser, whose marker it looks for.
 */
export function RenderLanding() {
  const { signOut } = useAuthActions();
  const { isAuthenticated, isLoading } = useConvexAuth();
  useEffect(() => {
    const win = scope();
    if (win === undefined || !isRenderLanding(win, win.location?.pathname ?? "", !isLoading && isAuthenticated)) return;
    win.__contextRender = { state: "shown", signOut: async () => await signOut() };
  }, [isAuthenticated, isLoading, signOut]);
  return null;
}
