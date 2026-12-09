import { useMemo } from "react";
import { View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { TEXT_TEX_FLAG, resolveTextTexView } from "./textTex";
import { TextTexHandoff, currentTextTexDevice } from "./TextTexHandoff";

/**
 * The end of a fresh first run on the web: the "Text Tex" handoff when its
 * flag is on and the account has a phone Tex knows (`textTex.ts`), and
 * otherwise where the run always went, `done`.
 */
export function WelcomeEnd({ next, done }: { next: string | null; done: string }) {
  const router = useRouter();
  const flags = useQuery(api.functions.featureFlags.myFlags, next === null ? {} : "skip");
  const home = useQuery(api.functions.texHome.mine, next === null ? {} : "skip");
  const device = useMemo(currentTextTexDevice, []);
  const view = resolveTextTexView({
    flag: flags === undefined ? undefined : flags.includes(TEXT_TEX_FLAG),
    home,
    next,
    device,
  });
  if (view.kind === "wait") return <View style={{ flex: 1 }} />;
  if (view.kind === "skip") return <Redirect href={next ?? done} />;
  return (
    <TextTexHandoff device={view.device} href={view.href} qr={view.qr} number={view.number} onSkip={() => router.replace(done)} />
  );
}
