import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { useAuthToken } from "@convex-dev/auth/react";
import { useConvex, useConvexAuth, type ConvexReactClient } from "convex/react";
import { accountOfToken, setCurrentAccount } from "../offline/account";
import { forgetSavedCopies } from "../offline/forget";
import { heldLastAccount, readLastAccount, rememberAccount, rememberOwed } from "../offline/lastAccount";

const FIXTURE = process.env.EXPO_PUBLIC_E2E_FIXTURE === "1" ? "fixture" : null;

/** How often a clean-up is tried before the app opens anyway; the next launch tries again. */
const TRIES = 3;
const AGAIN_MS = 300;

/** Is a call to the server still waiting in this connection? */
function callsWaiting(client: ConvexReactClient): boolean {
  const { inflightActions, inflightMutations } = client.connectionState();
  return inflightActions + inflightMutations > 0;
}

/** File waiting edits by account. */
export function AccountBoundary({ children, onReplaced }: { children: ReactNode; onReplaced: () => void }) {
  const token = useAuthToken();
  const client = useConvex();
  const { isLoading } = useConvexAuth();
  const account = accountOfToken(token);
  const [, again] = useReducer((count: number) => count + 1, 0);

  /** The account this connection has been used as, and whether it is signed out since. */
  const used = useRef<{ client: ConvexReactClient; account: string; out: boolean } | null>(null);
  if (used.current !== null && used.current.client !== client) used.current = null;
  if (used.current !== null && token === null) used.current.out = true;
  const before = used.current;
  const replaced = before !== null && before.account !== account && (!before.out || callsWaiting(client));

  /** Keep the admitted account across connection replacements, even if storage could not be read. */
  const admitted = useRef<string | null>(null);

  const [startedOut, setStartedOut] = useState(false);
  if (!startedOut && !isLoading && token === null && before === null) setStartedOut(true);

  /** The account let in although its clean-up is still owed. */
  const [letIn, setLetIn] = useState<string | null>(null);
  if (letIn !== null && letIn !== account) setLetIn(null);
  const last = heldLastAccount();
  const stranger =
    account !== null &&
    account !== letIn &&
    last !== null &&
    (last.known ? last.account !== null && last.account !== account : startedOut || (admitted.current !== null && admitted.current !== account));
  const held = account !== null && (replaced || last === null || stranger);

  if (!held && account !== null) {
    used.current = { client, account, out: false };
    admitted.current = account;
  }
  setCurrentAccount(held ? null : (account ?? FIXTURE));

  const restart = useRef(onReplaced);
  restart.current = onReplaced;
  // Before the library's own effects, which would sign the new account in on the old connection.
  useLayoutEffect(() => {
    if (replaced) restart.current();
  }, [replaced]);

  useEffect(() => {
    if (last === null) void readLastAccount().then(again);
  }, [last]);

  // Signed out with copies here and nobody named: said on the device, so it holds across a reload.
  const owed = FIXTURE === null && startedOut && token === null && last !== null && !last.known && last.unread !== true;
  useEffect(() => {
    if (owed) void rememberOwed();
  }, [owed]);

  useEffect(() => {
    if (account === null || replaced || last === null || account === letIn) return;
    let gone = false;
    void (async () => {
      if (!stranger) return void (await rememberAccount(account));
      // Said first, so one that is cut short is still owed at the next launch.
      await rememberOwed();
      for (let tries = 1; !gone; tries += 1) {
        const { verdict } = await forgetSavedCopies();
        if (gone) return;
        if (verdict === "cleared") {
          await rememberAccount(account);
          break;
        }
        if (tries === TRIES) {
          setLetIn(account);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
      }
      if (!gone) again();
    })();
    return () => {
      gone = true;
    };
  }, [account, last, letIn, replaced, stranger]);

  return held ? null : <Fragment>{children}</Fragment>;
}
