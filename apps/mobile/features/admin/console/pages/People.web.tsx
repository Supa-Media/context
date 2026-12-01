/**
 * People: the artifact's `P.people` (its markup, texts and behaviour) on the console's data. The
 * HTML and acts live in `./people/`; this file is the hooks that feed them.
 *
 * The list is three paginated queries (accounts, waitlist, invites) and one usage query (AI spend,
 * last sign-in and clients, invites paused, truncated), assembled into the one shape the page draws.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useConvex, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "@context/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { S } from "../state";
import { MCP_ENDPOINT } from "../../../console/placeholderData";
import { lineRoutesCall } from "../../lineRoutes";
import type { ConsolePage } from "../types";
import { acts } from "./people/acts";
import { props as propsOf, render as renderPeople } from "./people/render";
import {
  failureText,
  type ConsolePeople,
  type Activity,
  type InviteRow,
  type LineMove,
  type LineState,
  type Person,
  type PeopleData,
  type PeopleMutations,
  type PersonId,
  type TexLine,
  type WaitRow,
} from "./people/model";

/**
 * Spend and AI clients, read once per visit rather than live (grants are stamped on every MCP call).
 * A failure is caught here, not thrown at render: the list still works and those columns show "—".
 */
function usePeopleUsage(): FunctionReturnType<typeof api.functions.consolePeople.peopleUsage> | "failed" | undefined {
  const convex = useConvex();
  const [usage, setUsage] = useState<FunctionReturnType<typeof api.functions.consolePeople.peopleUsage> | "failed" | undefined>(undefined);
  useEffect(() => {
    let live = true;
    convex.query(api.functions.consolePeople.peopleUsage, {}).then(
      (value) => live && setUsage(value),
      () => live && setUsage("failed"),
    );
    return () => {
      live = false;
    };
  }, [convex]);
  return usage;
}

type ActivityAnswer = FunctionReturnType<typeof api.functions.consolePeopleActivity.peopleActivity>;

/**
 * Each account's last 30 days (texts to Tex, notes, AI client calls, active days), read once per visit: an action,
 * because the notes are Analytics Engine points. A failure is caught here: the list still works and those cells show "—".
 */
function usePeopleActivity(): ActivityAnswer | "failed" | undefined {
  const read = useAction(api.functions.consolePeopleActivity.peopleActivity);
  const readRef = useRef(read);
  readRef.current = read;
  const [activity, setActivity] = useState<ActivityAnswer | "failed" | undefined>(undefined);
  useEffect(() => {
    let live = true;
    readRef.current({}).then(
      (value) => live && setActivity(value),
      () => live && setActivity("failed"),
    );
    return () => {
      live = false;
    };
  }, []);
  return activity;
}

/** One account's activity as the page draws it: undefined while loading, null when it failed, zeros when quiet. */
export function activityFor(answer: ActivityAnswer | "failed" | undefined, userId: string): Activity | null | undefined {
  if (answer === undefined) return undefined;
  if (answer === "failed") return null;
  const known = answer.notesError === null;
  const row = answer.people.find((p) => p.userId === userId);
  const zero = { app: 0, ai: 0 };
  const a: Activity = row
    ? { activeDays: row.activeDays, texts: row.texts, calls: row.calls, created: row.created, edited: row.edited, read: row.read, tokensIn: row.tokensIn, tokensOut: row.tokensOut, daily: row.daily }
    : { activeDays: 0, texts: 0, calls: 0, created: zero, edited: zero, read: zero, tokensIn: 0, tokensOut: 0, daily: Array(30).fill(0) };
  return known ? a : { ...a, created: null, edited: null, read: null, tokensIn: null, tokensOut: null };
}

/** Keeps asking for the next page of a paginated query until all of it is here. */
function useLoadAll(page: { status: string; loadMore: (n: number) => unknown }, pageSize: number): void {
  const { status, loadMore } = page;
  useEffect(() => {
    if (status === "CanLoadMore") loadMore(pageSize);
  }, [status, loadMore, pageSize]);
}

/**
 * Everyone, as the People page's model: undefined (the page shows Loading) until every page of
 * each list and the usage have loaded.
 */
function useEveryone(): ConsolePeople | undefined {
  // Page sizes keep each call well under Convex's per-call read limits (the server clamps them too).
  const accounts = usePaginatedQuery(api.functions.consolePeople.accountsPage, {}, { initialNumItems: 100 });
  const waitlist = usePaginatedQuery(api.functions.consolePeople.waitlistPage, {}, { initialNumItems: 250 });
  const invites = usePaginatedQuery(api.functions.consolePeople.invitesPage, {}, { initialNumItems: 250 });
  // Spend and AI clients read once per visit, not live: grants are stamped on every MCP call.
  const usage = usePeopleUsage();
  const activity = usePeopleActivity();
  useLoadAll(accounts, 100);
  useLoadAll(waitlist, 250);
  useLoadAll(invites, 250);

  return useMemo<ConsolePeople | undefined>(() => {
    if (usage === undefined) return undefined;
    const known = usage !== "failed";
    const u = known ? usage : { spend: [], clients: [], invitesOff: false, truncated: false };
    // Held until every page is here: a partial list would show wrong counts, and a waiting row whose
    // account had not loaded yet could be let in again.
    if (accounts.status !== "Exhausted" || waitlist.status !== "Exhausted" || invites.status !== "Exhausted") return undefined;

    const spend = new Map(u.spend.map((s) => [s.userId as string, s]));
    const grants = new Map(u.clients.map((c) => [c.userId as string, c]));
    const people: Person[] = accounts.results.map((a) => {
      const g = grants.get(a.userId);
      const s = spend.get(a.userId);
      return {
        ...a,
        ...(known ? {} : { usageKnown: false }),
        lastSeenAt: g?.lastSeenAt ?? null,
        clients: g?.clients ?? [],
        aiUsd: s?.aiUsd ?? 0,
        aiByFeature: s?.aiByFeature ?? [],
        activity: activityFor(activity, a.userId),
      };
    });

    // An address or phone an account holds is that account's, so its waitlist row is not listed twice.
    const held = new Set<string>();
    for (const p of people) {
      for (const e of p.emails) held.add(e);
      if (p.phone !== null) held.add(p.phone);
      for (const t of p.textingPhones) held.add(t);
    }
    const waiting = waitlist.results.filter(
      (w): boolean => !((w.email !== null && held.has(w.email)) || (w.phone !== null && held.has(w.phone))),
    ) as WaitRow[];
    const open = invites.results.filter((i): i is InviteRow => i.status !== "joined");

    return { accounts: people, waitlist: waiting, invites: open, invitesOff: u.invitesOff, truncated: u.truncated || (typeof activity === "object" && activity.truncated) };
  }, [accounts.status, accounts.results, waitlist.status, waitlist.results, invites.status, invites.results, usage, activity]);
}

/**
 * The chats on Tex's staging, asked of Tex's Worker once on open and again after each switch (`lineRoutes.ts`). A
 * switch is Tex's: its roster guard, audit and the line the chat is told are all on its side.
 */
function useLineRoutes(): { state: LineState | undefined; move: (move: LineMove) => ReturnType<PeopleData["m"]["lineSwitch"]> } {
  const token = useAuthToken();
  const [state, setState] = useState<LineState | undefined>(undefined);
  const refresh = useCallback(async () => setState(await lineRoutesCall((...a) => fetch(...a), MCP_ENDPOINT, token, { op: "list" })), [token]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const move = useCallback(
    async (m: LineMove) => {
      const answer = await lineRoutesCall((...a) => fetch(...a), MCP_ENDPOINT, token, { op: "switch", ...m });
      await refresh();
      return answer;
    },
    [token, refresh],
  );
  return { state, move };
}

function usePeopleData(): PeopleData {
  const people = useEveryone();
  const inboxes = useQuery(api.functions.consolePeople.openInboxes, {});
  // The account picked in the side panel, when it is one: its AI costs are read for today's limits.
  const pickedAccount = people !== undefined && S.x !== null && people.accounts.some((a) => a.userId === S.x) ? S.x : null;
  const acct = useQuery(api.functions.admin.aiCostsAccount, pickedAccount ? { userId: pickedAccount, days: 30 } : "skip");
  const codes = useQuery(api.functions.admin.personCodeLimit, pickedAccount ? { userId: pickedAccount as PersonId } : "skip");
  const groups = useQuery(api.functions.texLineAdmin.personTexGroups, pickedAccount ? { userId: pickedAccount as PersonId } : "skip");
  const line = useLineRoutes();

  // Tex's list is read by an action, once on open and again after each change; kept in React state.
  const readTex = useAction(api.functions.admin.texAllowlist);
  const readRef = useRef(readTex);
  readRef.current = readTex;
  const [tex, setTex] = useState<TexLine | undefined>(undefined);
  const refreshTex = useCallback(async (): Promise<TexLine> => {
    let line: TexLine;
    try {
      line = (await readRef.current({})) as TexLine;
    } catch (error) {
      line = { state: "error", error: failureText(error, "Tex's list could not be read.") } as TexLine;
    }
    setTex(line);
    return line;
  }, []);
  useEffect(() => {
    void refreshTex();
  }, [refreshTex]);

  const fns = {
    admit: useMutation(api.functions.admin.admitWaitlist),
    remove: useMutation(api.functions.admin.removeFromWaitlist),
    restore: useMutation(api.functions.consolePeople.restoreWaitlist),
    tell: useMutation(api.functions.consolePeople.tellLetIn),
    addToWaitlist: useMutation(api.functions.admin.addToWaitlist),
    setPhone: useMutation(api.functions.admin.setPersonPhone),
    setArchived: useMutation(api.functions.admin.setPersonArchived),
    revoke: useMutation(api.functions.admin.revokeReferral),
    setInvitesOff: useMutation(api.functions.admin.setInvitesOff),
    closeInbox: useMutation(api.functions.consolePeople.closeInbox),
    resetCodes: useMutation(api.functions.admin.resetPersonCodeLimit),
    changeTex: useAction(api.functions.admin.changeTexAllowlist),
  };
  // The write functions are read through a ref, so the data object below changes only when the data does.
  const fnsRef = useRef(fns);
  fnsRef.current = fns;
  const m = useMemo<PeopleMutations>(
    () => ({
      admit: (a) => fnsRef.current.admit(a),
      remove: (a) => fnsRef.current.remove(a),
      restore: (a) => fnsRef.current.restore(a),
      tell: (a) => fnsRef.current.tell(a),
      addToWaitlist: (a) => fnsRef.current.addToWaitlist(a),
      setPhone: (a) => fnsRef.current.setPhone(a),
      setArchived: (a) => fnsRef.current.setArchived(a),
      revoke: (a) => fnsRef.current.revoke(a),
      setInvitesOff: (a) => fnsRef.current.setInvitesOff(a),
      closeInbox: (a) => fnsRef.current.closeInbox(a),
      resetCodes: (a) => fnsRef.current.resetCodes(a),
      changeTex: (a) => fnsRef.current.changeTex(a),
      texRefresh: () => refreshTex(),
      lineSwitch: (move) => line.move(move),
    }),
    [refreshTex, line.move],
  );

  // One inbox per workspace; the account holding it is what the panel asks about.
  const mailOpen = useMemo(() => new Set<string>((inboxes ?? []).map((i) => i.userId)), [inboxes]);
  return useMemo<PeopleData>(
    () => ({ people, mailOpen, tex, line: line.state, groups, acct: acct as PeopleData["acct"], codes, m }),
    [people, mailOpen, tex, line.state, groups, acct, codes, m],
  );
}

export const peoplePage: ConsolePage<PeopleData> = {
  key: "people",
  filters: { aud: "all", ans: "0", told: "all", ps: "all", cf: "all", by: "new", sort: "lastup" },
  windowed: false,
  useData: usePeopleData,
  render: (d) => renderPeople(d),
  props: (d, x) => propsOf(d, x),
  acts,
};
