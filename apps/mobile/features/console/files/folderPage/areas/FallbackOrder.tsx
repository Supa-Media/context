import { useState } from "react";
import { View } from "react-native";
import { HARNESS_LABEL, modelOf } from "@context/shared/src/botRunner.cjs";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { Note } from "./RunParts";
import type { ManagedSetup, SetupAnswer } from "./useBotRunIO";

export function FallbackOrder({
  bot,
  request,
  tested,
  clear,
}: {
  bot: string;
  request: ManagedSetup;
  tested?: { testId?: string; revision?: string } | undefined;
  clear?: () => void;
}) {
  const [plan, setPlan] = useState<SetupAnswer>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function edit(op: string, testId?: string) {
    if (busy) return;
    setBusy(true);
    const revision = op === "fallback-add" ? tested?.revision : plan?.revision;
    const result: SetupAnswer = await request({
      op,
      bot,
      ...(testId ? { testId } : {}),
      ...(op !== "fallback-list" && revision ? { revision } : {}),
    }).catch(() => ({ error: "Reopen Harness and try again." }));
    setBusy(false);
    setProblem(result.error ?? "");
    if (result.fallbacks) {
      setPlan(result);
      if (op === "fallback-add") clear?.();
    }
  }
  if (busy) return <Note>Checking fallbacks…</Note>;
  return (
    <View style={{ gap: space.x3 }}>
      {tested?.testId && tested.revision ? (
        <TextLink
          label="Add as fallback"
          testID="fallback-add"
          onPress={() => void edit("fallback-add", tested.testId)}
        />
      ) : null}
      {problem ? <Note warn>{problem}</Note> : null}
      {!plan || problem ? (
        <TextLink label="View fallback order" testID="fallback-list" onPress={() => void edit("fallback-list")} />
      ) : (
        <>
          <Note>
            {plan.fallbacks?.length
              ? "After a confirmed plan limit, the next run uses the next available configuration. Changing the primary clears this order."
              : "Test a different model or account, then choose Add as fallback."}
          </Note>
          {plan.selected ? (
            <TextLink label="Return to primary" testID="fallback-reset" onPress={() => void edit("fallback-reset")} />
          ) : null}
          {plan.fallbacks?.map(({ testId, harness, model, account }, index) => (
            <View key={testId} style={{ gap: space.x2 }}>
              <Note>
                {index +
                  1 +
                  ". " +
                  HARNESS_LABEL[harness] +
                  " · " +
                  (modelOf(model)?.label ?? model) +
                  (account ? " · " + account : "") +
                  (plan.selected === testId ? " · Selected" : "")}
              </Note>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.x3 }}>
                {index > 0 ? <TextLink label="Move up" onPress={() => void edit("fallback-up", testId)} /> : null}
                {plan.selected !== testId ? (
                  <>
                    <TextLink label="Use next run" onPress={() => void edit("fallback-use", testId)} />
                    <TextLink label="Remove from order" onPress={() => void edit("fallback-remove", testId)} />
                  </>
                ) : null}
              </View>
            </View>
          ))}
        </>
      )}
    </View>
  );
}
