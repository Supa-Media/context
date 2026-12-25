/**
 * The answer to "Use AI to type what you say?", and the no kept on this device until the account has it
 * (`docs/decisions/meetings/transcription-consent.md`). The message box, Settings and the signed-in layout all say yes
 * and no through here, so a no said in one holds in the others, across a restart, whatever the network does.
 */

import { useEffect, useRef } from "react";
import { useConvex } from "convex/react";
import { makeFunctionReference } from "convex/server";
import type { ConvexReactClient } from "convex/react";
import { DICTATION_CONSENT_VERSION } from "@context/shared";
import { keptWithdrawals } from "../meetings/transcriptionWithdrawal";
import { useTranscriptionConsentAnswer } from "../meetings/useTranscriptionConsent";

type About = { about: "dictation" };
export type Tells = Pick<ConvexReactClient, "mutation">;
export interface DictationAnswer {
  account: string;
  dictation?: { allowed: boolean };
}

// Named by path, as `meetings/capture/transcriber.ts` names it, and for its reasons.
const ALLOW = makeFunctionReference<"mutation", About & { version: number }, null>("functions/transcriptionConsent:allowTranscription");
const WITHDRAW = makeFunctionReference<"mutation", About, null>("functions/transcriptionConsent:withdrawTranscription");

const kept = keptWithdrawals("context.dictation.withdrawnHere:");
/** How many times each account has said no here, so an older yes or no that lands late never clears a newer no. */
const noes = new Map<string, number>();
const count = (account: string) => noes.get(account) ?? 0;

/** Tells the account of the kept no. The connection keeps order, so once this lands every yes sent before it is undone. */
async function tell(client: Tells, account: string): Promise<void> {
  const said = count(account);
  await client.mutation(WITHDRAW, { about: "dictation" });
  if (count(account) === said) await kept.clear(account);
}

/** No, from now on: held on this device at once, saved here, then told to the account. Rejects when the account was not told. */
export async function refuseDictation(client: Tells, account: string): Promise<void> {
  noes.set(account, count(account) + 1);
  await kept.remember(account);
  await tell(client, account);
}

/** Yes. A no said while this was saving stands. */
export async function allowDictation(client: Tells, account: string): Promise<void> {
  const said = count(account);
  await client.mutation(ALLOW, { version: DICTATION_CONSENT_VERSION, about: "dictation" });
  if (count(account) === said) await kept.clear(account);
}

/** Whether a press may record: the account's yes, with no kept here. Rejects when this device can't say. */
export async function dictationAllowed(client: Tells, answer: DictationAnswer): Promise<boolean> {
  const here = await kept.read(answer.account);
  if (here === "unknown") throw new Error("this device's own answer can't be read");
  if (here === "clear") return answer.dictation?.allowed === true;
  void tell(client, answer.account).catch(() => {});
  return false;
}

/** Sends a no kept from before a restart, once, as soon as the account answers. For the signed-in layout. */
export function useKeptDictationNo(signedIn: boolean): void {
  const client = useConvex() as ReturnType<typeof useConvex> | undefined;
  const account = useTranscriptionConsentAnswer(signedIn)?.account;
  const looked = useRef(new Set<string>());
  useEffect(() => {
    if (client === undefined || account === undefined || looked.current.has(account)) return;
    looked.current.add(account);
    const said = count(account);
    void kept.read(account).then((here) => {
      // One said since is on its way already.
      if (here === "pending" && count(account) === said) return tell(client, account);
    }).catch(() => {});
  }, [client, account]);
}
