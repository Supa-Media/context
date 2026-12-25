import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { useAuthToken } from "@convex-dev/auth/react";
import { useConvex, useConvexAuth, type ConvexReactClient } from "convex/react";
import { accountOfToken, setCurrentAccount } from "../offline/account";
import { leaveAccount } from "../offline/forget";
import { heldLastAccount, readLastAccount, rememberAccount, rememberOwed } from "../offline/lastAccount";

const FIXTURE = process.env.EXPO_PUBLIC_E2E_FIXTURE === "1" ? "fixture" : null;

/** The longest the app waits to hear which account was here last. */
const LAST_MS = 2_000;

/** Is a call to the server still waiting in this connection? */
function callsWaiting(client: ConvexReactClient): boolean {
  const { inflightActions, inflightMutations } = client.connectionState();
  return inflightActions + inflightMutations > 0;
}

/**
 * File waiting edits by account, without the clean-up on the way in: the app
 * opens at once, and a clean-up that was skipped stays owed until a sign-out.
 */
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

  const [startedOut, setStartedOut] = useState(false);
  if (!startedOut && !isLoading && token === null && before === null) setStartedOut(true);

  /** The account let in although its clean-up is still owed. */
  const [letIn, setLetIn] = useState<string | null>(null);
  if (letIn !== null && letIn !== account) setLetIn(null);
  const last = heldLastAccount();
  const [waited, setWaited] = useState(false);
  const stranger =
    account !== null &&
    account !== letIn &&
    last !== null &&
    (last.known ? last.account !== null && last.account !== account : startedOut);
  const held = account !== null && (replaced || (last === null && !waited) || stranger);

  if (!held && account !== null) used.current = { client, account, out: false };
  setCurrentAccount(held ? null : (account ?? FIXTURE));

  const restart = useRef(onReplaced);
  restart.current = onReplaced;
  // Before the library's own effects, which would sign the new account in on the old connection.
  useLayoutEffect(() => {
    if (replaced) restart.current();
  }, [replaced]);

  useEffect(() => {
    if (last !== null) return;
    void readLastAccount().then(again);
    const timer = setTimeout(() => setWaited(true), LAST_MS);
    return () => clearTimeout(timer);
  }, [last]);

  // Signed out with copies here and nobody named: said on the device, so it holds across a reload.
  const owed = FIXTURE === null && startedOut && token === null && last !== null && !last.known;
  useEffect(() => {
    if (owed) void rememberOwed();
  }, [owed]);

  useEffect(() => {
    if (account === null || replaced || last === null || account === letIn) return;
    if (!stranger) return void rememberAccount(account);
    leaveAccount();
    void rememberOwed();
    setLetIn(account);
  }, [account, last, letIn, replaced, stranger]);

  return held ? null : <Fragment>{children}</Fragment>;
}
