/**
 * The console's client for the company's AI usage pools (SUPA-240). Each call goes through the Context SDK to the
 * gateway's `/files/usage-pools` route, which runs the same `usage_pools` tool and checks an agent's call meets.
 */
import {
  usagePoolsList, usagePoolsSet, usagePoolsRead, usagePoolsRemove, usagePoolsRate,
  usagePoolsPlan, usagePoolsWhatIf, usagePoolsApply, usagePoolsClear, usagePoolsKill,
} from "@context/sdk";

export type UsagePoolsSend = (path: string, body: Record<string, unknown>) => Promise<{ status: number; body: unknown }>;

export function usagePoolsClient(send: UsagePoolsSend) {
  return {
    list: () => usagePoolsList.call(send, {}),
    set: (input: Record<string, unknown>) => usagePoolsSet.call(send, input),
    read: (input: Record<string, unknown>) => usagePoolsRead.call(send, input),
    remove: (input: Record<string, unknown>) => usagePoolsRemove.call(send, input),
    rate: (input: Record<string, unknown>) => usagePoolsRate.call(send, input),
    plan: () => usagePoolsPlan.call(send, {}),
    whatIf: (input: Record<string, unknown>) => usagePoolsWhatIf.call(send, input),
    apply: (input: Record<string, unknown>) => usagePoolsApply.call(send, input),
    clear: (input: Record<string, unknown>) => usagePoolsClear.call(send, input),
    kill: (input: Record<string, unknown>) => usagePoolsKill.call(send, input),
  };
}
