/** The page's ports over the made-up mail: tests and the screenshots page mount it with these. */

import { useMemo, useReducer, useState, type ComponentType } from "react";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { editorReducer, emptyEditor } from "../../files/editor";
import type { FreshControl } from "../../files/folderPage/areas/WorkspaceRow";
import type { BotRunIO } from "../../files/folderPage/areas/useBotRunIO";
import type { RunNow } from "../../files/folderPage/areas/runSetup";
import type { MailApi, MailParty, Outgoing, OutboxPort, SavedPort } from "../data/types";
import { PageEditor } from "../parts/PageEditor";
import type { BotView, MailPorts, PageBody, TexBodyProps } from "../ports";
import { newGroupOf } from "../data/groups";
import { noteLinks } from "../data/noteLinks";
import type { FakeMail } from "./api";
import { fakeFiles } from "./files";
import { ME, chatOf, sidesOf } from "./people";

const PAGES: Record<string, string> = {
  "projects/slipway/plan.md":
    "# Slipway plan\n\nA longer ramp and a winch out of the wind, done before the autumn storms.\n\n## The ramp\n\nIt grows by two meters, so the big boats clear the wall at low tide. The frame is larch with an oak edge.\n\n## The winch\n\nIt moves to the north side. Bram fits it once the bolts arrive.\n\n## When\n\nWork starts the Monday after the regatta and takes three weeks.\n",
  "areas/money/may.md": "# May\n\nMay came in 4% under what we planned.\n\n- Rope and chain, under\n- Paint, over\n- Wages, as planned\n",
  "organization/positions/shipwright/agent.md": "# Shipwright lead\n\nKeeps every boat and building in the harbor sound.\n\n## What it answers for\n\n- The slipway, the sheds and the winches\n- Ordering timber and parts\n",
  "organization/positions/shipwright/memory.md": "# What the seat remembers\n\nLarch with an oak edge held up well for nine winters.\n",
  "team/tide-logbook/about.md":
    "# Tide logbook\n\nOne page a day, written at the turn of the tide.\n\n## What goes in\n\n- High and low water, with the time\n- Wind, and who was on watch\n- Any boat that came in or left\n\n## The first page\n\n<!--c:q7r2-->Open with the tide table<!--/c:q7r2--> and put the crew list on page two. The first page is the one people read standing up, in the rain.\n\n## Keeping it\n\nA finished book goes to the shed, on the dry shelf.\n\n```comments\nq7r2 \"Open with the tide table\"\n- 2026-06-16T15:52:00Z @juniper: @ada Is the tide table right for the first page, or the crew list?\n```\n",
  "organization/positions/harbor-lead/ask-rules/weekly-updates.md":
    "---\nrule: on\n---\n\n# Weekly updates need no answer\n\nClose an ask that only reports the week and asks nothing else. Say: noted, no answer needed.\n",
  "bots/marlow/agent.md": "# Marlow\n\nWrite short. Say what you need by when.\n",
};

/** The made-up workspace is @harbor. */
const LINKS = noteLinks({ slug: "harbor", paths: Object.keys(PAGES) });

export const FakePage: PageBody = ({ page, onHead, onOpen }) => {
  const [state, dispatch] = useReducer(editorReducer, page.path, (path) =>
    editorReducer(emptyEditor, { type: "opened", note: { path, text: PAGES[path] ?? `# ${page.title}\n`, etag: "1", visibility: "team", inherited: "team", exception: false, readOnly: false } }),
  );
  const nothing = () => {};
  return <PageEditor onHead={onHead} {...(PAGES[page.path] === undefined ? {} : { title: page.title })} editor={{ state, canEdit: true, commenter: "@ada", commentModerator: true, onChange: (text) => dispatch({ type: "edited", text }), onSave: nothing, onDiscard: nothing, onUseTheirs: nothing, onKeepMine: nothing, onOpenNote: (path) => void (LINKS.at(path) !== null && onOpen(LINKS.at(path)!)) }} />;
};

const RUN: RunSettings = { runsOn: "cloudflare", harness: "claude-code", model: "claude-opus-5-6", billing: "subscription", plan: null, dailyLimit: 40, batchMinutes: 10, helperLimit: 3, warmMinutes: 0, system: "runner", onlyMyComputers: false, computer: "any" };
const RUN_NOW: RunNow = { state: "idle", spentUsd: 6, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runsToday: 4, lastRunAt: null, lastError: null, health: { ok: true }, workspace: { kept: true, at: null } };
const FRESH = { fresh: "no", freshProblem: null, startFresh: () => {}, undoFresh: () => {} } as unknown as FreshControl;

function useFakeBot(party: MailParty | null): BotView | null {
  const [paused, setPaused] = useState<Record<string, boolean>>({});
  return useMemo(() => {
    if (party === null) return null;
    const off = paused[party.id] === true;
    const files: BotView["files"] = [
      { of: party.seat, what: "the position", rows: [{ label: "Agent file", path: party.id === "marlow" ? "organization/positions/shipwright/agent.md" : null }, { label: "Memory", path: party.id === "marlow" ? "organization/positions/shipwright/memory.md" : null }] },
      { of: party.name, what: "the bot", rows: [{ label: "Agent file", path: `bots/${party.id}/agent.md` }, { label: "Memory", path: null }] },
    ];
    if (party.id === "juniper") return { status: null, paused: false, files, page: `bots/${party.id}`, facts: [{ label: "Runs on", value: "Grok, outside Context" }, { label: "Gets mail", value: "Within a minute" }, { label: "Reports to", value: "Ada" }], hint: "Its model and limits are set in Grok." };
    return {
      status: off ? { tone: "waiting", words: "Paused" } : { tone: "ok", words: "Answering", more: "last wrote 11:52 AM" },
      paused: off,
      onWake: async () => null,
      onPause: async () => {
        setPaused((was) => ({ ...was, [party.id]: !off }));
        return null;
      },
      files,
      page: `bots/${party.id}`,
      run: {
        rows: { slug: party.id, run: RUN, environment: null, sealedKey: { saved: true, billing: "subscription", ends: null }, io: {} as BotRunIO, write: async () => null, onSealed: () => {}, environments: [], workspace: undefined, fresh: FRESH },
        now: RUN_NOW,
        editable: true,
        onLimit: async () => null,
      },
      facts: [],
    };
  }, [party, paused]);
}

/** A saved copy kept in memory. */
export function fakeSaved(first: ReturnType<SavedPort["read"]> = null): SavedPort {
  let kept = first;
  let held: ReturnType<SavedPort["held"]> = null;
  return { read: () => kept, keep: (mail) => void (kept = mail), held: () => held, hold: (page) => void (held = page) };
}

/** Mail written offline, kept in memory; `online` sends it. */
export function fakeOutbox(api: MailApi, now: () => number, first: Outgoing[] = [], sends = false): OutboxPort & { online(): Promise<void> } {
  let rows = first;
  const ears = new Set<() => void>();
  const put = (next: Outgoing[]) => {
    rows = next;
    ears.forEach((hear) => hear());
  };
  const change = (id: string, more: Partial<Outgoing>) => put(rows.map((each) => (each.id === id ? { ...each, ...more } : each)));
  let count = 0;
  /** Whatever waits goes, each once. */
  const going = new Set<string>();
  const online = async () => {
    for (const each of rows.filter((row) => row.problem === null && row.landed === undefined && !going.has(row.id))) {
      going.add(each.id);
      const sent = await (each.thread === null ? api.start({ chat: each.chat, topic: each.topic, text: each.text, asks: each.asks }) : api.reply({ thread: each.thread, text: each.text, to: each.to, update: each.update }));
      going.delete(each.id);
      change(each.id, sent.ok ? { landed: { thread: sent.thread, chat: sent.chat } } : { problem: sent.problem });
    }
  };
  return {
    get: () => rows,
    subscribe: (hear) => {
      ears.add(hear);
      return () => ears.delete(hear);
    },
    add: async (mail) => {
      const id = `w${(count += 1)}`;
      put([...rows, { ...mail, id, at: new Date(now()).toISOString(), problem: null }]);
      if (sends) void online();
      return id;
    },
    retry: (id) => {
      change(id, { problem: null });
      if (sends) void online();
    },
    drop: (id) => put(rows.filter((each) => each.id !== id)),
    settle: (id) => put(rows.filter((each) => each.id !== id)),
    online,
  };
}

export function fakePorts(mail: FakeMail, { Tex = null, ...more }: Partial<Omit<MailPorts, "Tex">> & { Tex?: ComponentType<TexBodyProps> | null } = {}): MailPorts {
  return {
    me: ME,
    api: mail.api,
    live: mail.live,
    saved: null,
    outbox: fakeOutbox(mail.api, mail.now, [], more.offline !== true),
    files: fakeFiles(),
    chatWith: (id) => chatOf(ME, id),
    sides: (chat, people) => {
      const group = newGroupOf(chat);
      if (group !== null) return group.with;
      const others = sidesOf(chat).filter((id) => id !== ME);
      return others.map((id) => people[id] ?? { id, name: "Someone", seat: "", kind: "bot" });
    },
    Page: FakePage,
    links: LINKS,
    openFull: () => {},
    useBot: useFakeBot,
    Tex,
    tex: { working: false, waiting: false },
    prompts: null,
    reviewAsk: null,
    offline: false,
    now: mail.now,
    ...more,
  };
}
