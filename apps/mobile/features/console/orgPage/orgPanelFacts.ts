import type { OfficeSelection, OrgLivePosition, OrgLiveSnapshot } from "../office/officeModel";

/**
 * What the office already knows about whoever was pressed, read from the live snapshot it drew: their name, whether
 * they are a person or a bot, their seats and those seats' obligations, and who assists them. The side panel draws
 * this at once, before the chart read answers, so a press never shows an account id or "Loading the chart…" first
 * (Dev2, Dec 16: "clicking on a person looks crazy, and then it loads and looks less crazy").
 */
export interface KnownHolder {
  /** The holder's handle: a bot's folder name or a person's account id. */
  id: string;
  name: string;
  kind: "human" | "bot";
  seats: readonly OrgLivePosition[];
  open: number;
  overdue: number;
  waiting: number;
  /** Obligations their seats closed in the last week, when the read carries it. */
  closed7d: number | null;
  /** The bots holding an assistant power for one of their seats. */
  assistants: readonly { id: string; name: string }[];
}

/** A person by `@handle` from the members, a bot by its card name, else its folder name in words. */
export function holderName(position: OrgLivePosition, people: ReadonlyMap<string, string>): string {
  const holder = position.holder;
  if (holder === null) return position.title ?? position.id;
  if (holder.kind === "human") return people.get(holder.handle) ?? holder.handle;
  return holder.name ?? handleWords(holder.handle);
}

/** A bot's folder or mail name as words, for one whose card is not read: `bug-basher` is "Bug basher". */
export function handleWords(handle: string): string {
  const plain = handle.replace(/^@/, "").replace(/[-_]+/g, " ").trim();
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

export function knownHolder(snapshot: OrgLiveSnapshot | null, people: ReadonlyMap<string, string>, selection: OfficeSelection): KnownHolder | null {
  if (snapshot === null) return null;
  const id =
    selection.kind === "actor"
      ? selection.id
      : (snapshot.positions.find((p) => p.id === selection.id)?.holder?.handle ?? null);
  if (id === null) return null;
  const bare = id.replace(/^@/, "");
  const seats = snapshot.positions.filter((p) => p.holder !== null && p.holder.handle.replace(/^@/, "") === bare);
  const first = seats[0];
  if (first === undefined || first.holder === null) return null;
  const ids = new Set(seats.map((s) => s.id));
  const assistants = new Map<string, string>();
  for (const p of snapshot.positions)
    if (p.holder !== null && p.holder.handle !== first.holder.handle && (p.assists ?? []).some((seat) => ids.has(seat))) assistants.set(p.holder.handle, holderName(p, people));
  const sum = (pick: (p: OrgLivePosition) => number) => seats.reduce((n, p) => n + pick(p), 0);
  const closed = seats.some((p) => p.obligations.closed7d !== undefined) ? sum((p) => p.obligations.closed7d ?? 0) : null;
  return {
    id: first.holder.handle,
    name: holderName(first, people),
    kind: first.holder.kind,
    seats,
    open: sum((p) => p.obligations.open),
    overdue: sum((p) => p.obligations.overdue),
    waiting: sum((p) => p.obligations.waiting),
    closed7d: closed,
    assistants: [...assistants].map(([handle, name]) => ({ id: handle, name })),
  };
}

/** A bot's folder, from its card's path in the chart read (`bots/grok-bot/about.md` → `bots/grok-bot`). */
export function botFolderOf(cardPath: string | undefined): string | null {
  if (cardPath === undefined) return null;
  const cut = cardPath.lastIndexOf("/");
  return cut <= 0 ? null : cardPath.slice(0, cut);
}
