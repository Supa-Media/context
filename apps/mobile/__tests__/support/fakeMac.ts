/**
 * A Mac app that answers `localNotes`, for tests.
 *
 * It keeps the engine's rules in memory: rows by id with a version each, unique names inside a folder, 409 for a
 * stale version or a taken name, 404 for an id it does not hold. Set `CONTEXT_ENGINE` to a built `context` binary
 * (`cargo build --bin context` in `engine/`) and the same tests run against the real engine instead, which is how
 * this stand-in is checked.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LocalNotes, LocalNotesReply } from "@context/desktop-bridge";

/** What one person may open, by id, as the workspace object sends it (`apps/mcp/src/workspaceStore/macPeople.js`). */
export interface Rules { root?: [number, string]; set: Record<string, [number, string]> }

type Command = { op?: string; path?: string; id?: string; expected?: number; parent?: string | null; name: string; kind: Row["kind"]; private?: boolean; markdown?: string; text?: string; folder?: string; hash?: string; size?: number; at?: number; data?: string; attachment?: string; brief?: boolean; revision?: number; ids?: string[]; sort?: string | null; inside?: boolean; icon?: string | null; document?: string; from?: number; etag?: string; record?: string };
/** One piece of a file, as the engine cuts them. */
const PIECE = 512 * 1024;
interface Row { id: string; parent: string | null; name: string; kind: "note" | "folder" | "file"; version: number; private: boolean; markdown: string; hash?: string; placed?: string | null; saves?: string[]; order?: number; sort?: string | null; icon?: string | null; together?: { from: number; document: string; etag: string; record: string; words: string } }

export interface FakeMac {
  localNotes: LocalNotes;
  /** Every command, with the workspace it named. */
  asked: { workspace: string; command: Record<string, unknown> }[];
  /** Somebody else's command, held to their settings (`engine/src/people.rs`, which has the real rules and their tests). */
  localNotesFor: (rules: Rules, command: Record<string, unknown>) => LocalNotesReply;
  /** The owner's word on a place: everything in it is where it was let in, but for what has a setting of its own. */
  share: (change: { id: string; open: boolean; team: boolean; kept: string[] }) => LocalNotesReply;
  /** Takes in what a move brings: rows by their cloud ids, each where the cloud's rules know it. */
  hold: (items: { id: string; path: string; kind: Row["kind"]; team: boolean; text?: string }[]) => void;
  /** Answers every next call with this status. */
  refuseWith: (status: number | null) => void;
}

export function fakeMac(): FakeMac {
  const asked: FakeMac["asked"] = [];
  let refusing: number | null = null;
  const memory = inMemory();
  const answer = process.env.CONTEXT_ENGINE === undefined ? memory.answer : realEngine(process.env.CONTEXT_ENGINE);
  return {
    asked,
    localNotesFor: memory.answerFor,
    share: memory.share,
    hold: memory.hold,
    refuseWith: (status) => { refusing = status; },
    localNotes: async (workspace, command) => {
      asked.push({ workspace, command: command as Record<string, unknown> });
      return refusing === null ? answer(command as Command) : { ok: false, status: refusing };
    },
  };
}

function realEngine(binary: string) {
  const folder = mkdtempSync(join(tmpdir(), "context-engine-"));
  return (command: Record<string, unknown>): LocalNotesReply => {
    let said: string;
    try {
      said = execFileSync(binary, [folder, "exec"], { encoding: "utf8", input: JSON.stringify(command), maxBuffer: 16 * 1024 * 1024 });
    } catch (error) {
      said = String((error as { stdout?: unknown }).stdout);
    }
    const reply = JSON.parse(said);
    if (reply.ok) return { ok: true, value: reply.result };
    return { ok: false, status: { invalid: 400, forbidden: 403, not_found: 404, conflict: 409 }[reply.error as string] ?? 503 };
  };
}

function inMemory() {
  const rows = new Map<string, Row>();
  /** Files by the hash of their bytes: whole ones, and the ones still arriving. */
  const whole = new Map<string, Buffer>();
  const arriving = new Map<string, Buffer>();
  const attachments = new Map<string, string>();
  let next = 0;
  const no = (status: number): LocalNotesReply => ({ ok: false, status });
  const pathOf = (row: Row): string => (row.parent === null ? row.name : `${pathOf(rows.get(row.parent)!)}/${row.name}`);
  const placed = (row: Row) => row.placed !== undefined && row.placed === row.parent;
  const node = (row: Row) => ({
    id: row.id, parent: row.parent, name: row.name, kind: row.kind, version: row.version, private: row.private, path: pathOf(row),
    placed: placed(row), team: placed(row) && !row.private,
  });
  /** The workspace's own Sort setting. */
  let topSort: string | null = null;
  /** A listed row with what it is drawn by, as the engine lists it. Times are the engine's own tests'. */
  const drawn = (row: Row) => ({ ...node(row), ...(row.order === undefined ? {} : { order: row.order }), ...(row.sort == null ? {} : { sort: row.sort }) });
  const sortedBy = (row: Row, own = true): string | null =>
    row.sort != null && (own || row.sort !== "custom") ? row.sort : row.parent === null ? null : sortedBy(rows.get(row.parent)!, false);
  const under = (row: Row, folder: string | null): boolean => row.parent === folder || (row.parent !== null && under(rows.get(row.parent)!, folder));
  const taken = (parent: string | null, name: string, except?: string) =>
    [...rows.values()].some((row) => row.parent === parent && row.name === name && row.id !== except);
  /** The note a together command means: its document's, wherever that is now, else the one named. */
  const meant = ({ id, path, document }: Command) => {
    const all = [...rows.values()];
    return (document === undefined ? undefined : all.find((row) => row.together?.document === document)) ??
      all.find((row) => (id === undefined ? pathOf(row) === path : row.id === id));
  };
  const answer = (command: Command): LocalNotesReply => {
    if (command.op === "together_read") {
      const row = meant(command);
      if (row === undefined) return no(404);
      if (row.kind !== "note") return no(400);
      if (command.brief === true) return { ok: true, value: { node: node(row), document: row.together?.document ?? null } };
      return { ok: true, value: { node: node(row), markdown: row.markdown, from: row.together?.from ?? 0, record: row.together?.record ?? null } };
    }
    const row = command.id === undefined ? undefined : rows.get(command.id);
    if (command.id !== undefined && row === undefined) return no(404);
    if (command.expected !== undefined && command.expected !== row!.version) return no(409);
    const parent: string | null = command.parent ?? null;
    if (parent !== null && rows.get(parent)?.kind !== "folder") return no(404);
    switch (command.op) {
      case "list":
        return { ok: true, value: [...rows.values()].filter((held) => held.parent === parent).map(drawn) };
      case "find":
        return { ok: true, value: [...rows.values()].filter((held) => pathOf(held) === command.path)
          .map((held) => ({ ...node(held), ...(held.kind === "folder" && sortedBy(held) !== null ? { sorted_by: sortedBy(held) } : {}) }))[0] ?? null };
      case "arrange":
        command.ids!.forEach((id, at) => { if (rows.get(id)?.parent === parent) rows.get(id)!.order = at * 10; });
        return { ok: true, value: {} };
      case "sort":
        if (command.inside === true) for (const held of rows.values()) if (under(held, row?.id ?? null)) held.sort = null;
        if (row === undefined) topSort = command.sort ?? null;
        else row.sort = command.sort;
        return { ok: true, value: {} };
      case "icon":
        row!.icon = command.icon;
        return { ok: true, value: {} };
      case "looks":
        return { ok: true, value: { sort: topSort, icons: [...rows.values()].filter((held) => held.icon != null).map((held) => ({ path: pathOf(held), icon: held.icon })) } };
      case "read":
        return { ok: true, value: { node: node(row!), markdown: row!.markdown, together: row!.together?.words === row!.markdown ? row!.together.etag : null } };
      case "together_save": {
        if (command.from !== (row!.together?.from ?? 0)) return no(409);
        if (command.markdown !== undefined) Object.assign(row!, { markdown: command.markdown, version: row!.version + 1 });
        row!.together = { from: command.from + 1, document: command.document!, etag: command.etag!, record: command.record!, words: row!.markdown };
        return { ok: true, value: node(row!) };
      }
      case "create": {
        if (taken(parent, command.name)) return no(409);
        const made: Row = { id: `row-${++next}`, parent, name: command.name, kind: command.kind, version: 1, private: command.private === true, markdown: command.markdown ?? "" };
        rows.set(made.id, made);
        return { ok: true, value: node(made) };
      }
      case "versions": {
        const saves = [...(row!.saves ?? []), row!.markdown].map((markdown, at) => ({ version: at + 1, at: null, markdown }));
        if (command.revision !== undefined) {
          const one = saves[command.revision - 1];
          return one === undefined ? no(404) : { ok: true, value: one };
        }
        return { ok: true, value: saves.reverse().map(({ markdown, ...save }) => ({ ...save, lines: markdown.split("\n").filter((line) => line.trim() !== "").length, characters: markdown.length })) };
      }
      case "save":
        row!.saves = [...(row!.saves ?? []), row!.markdown];
        row!.markdown = command.markdown ?? "";
        row!.version += 1;
        return { ok: true, value: { version: row!.version } };
      case "move":
        if (taken(parent, command.name, row!.id)) return no(409);
        Object.assign(row!, { parent, name: command.name, version: row!.version + 1 });
        return { ok: true, value: node(row!) };
      case "query": {
        return { ok: true, value: [...rows.values()]
          .filter((held) => held.kind === "note" && (command.folder === undefined || under(held, command.folder)) && (command.text === undefined || held.markdown.toLowerCase().includes(command.text.toLowerCase())))
          .map(node) };
      }
      case "file_read": {
        const hash = command.attachment === undefined ? row?.hash : attachments.get(command.attachment);
        if (hash === undefined) return no(404);
        const bytes = whole.get(hash)!;
        const at = command.at ?? 0;
        return { ok: true, value: { hash, size: bytes.length, at, data: bytes.subarray(at, at + PIECE).toString("base64") } };
      }
      case "file_piece": {
        const { hash = "", size = 0, at = 0 } = command;
        const piece = Buffer.from(command.data ?? "", "base64");
        if (size > 25 * 1024 * 1024 || at + piece.length > size || piece.length > PIECE) return no(400);
        const have = whole.has(hash) ? size : (arriving.get(hash)?.length ?? 0);
        if (have === size && whole.has(hash) || have !== at) return { ok: true, value: { have } };
        const now = Buffer.concat([arriving.get(hash) ?? Buffer.alloc(0), piece]);
        arriving.set(hash, now);
        if (now.length < size) return { ok: true, value: { have: now.length } };
        arriving.delete(hash);
        if (createHash("sha256").update(now).digest("hex") !== hash) return no(400);
        whole.set(hash, now);
        return { ok: true, value: { have: size } };
      }
      case "file_keep": {
        const hash = command.hash ?? "";
        if (!whole.has(hash)) return no(404);
        if (command.attachment !== undefined) {
          attachments.set(command.attachment, hash);
          return { ok: true, value: { attachment: command.attachment } };
        }
        if (row !== undefined) {
          Object.assign(row, { hash, version: row.version + 1 });
          return { ok: true, value: node(row) };
        }
        if (taken(parent, command.name)) return no(409);
        const made: Row = { id: `row-${++next}`, parent, name: command.name, kind: "file", version: 1, private: true, markdown: "", hash };
        rows.set(made.id, made);
        return { ok: true, value: node(made) };
      }
      default:
        return no(400);
    }
  };

  /** `placed` is the folder a row was let in under. Unset, it is its owner's alone. */
  const reach = (rules: Rules, id: string): [number, string, string?] | null => {
    const row = rows.get(id);
    if (row?.placed === undefined || row.placed !== row.parent) return null;
    const held = rules.set[id];
    if (held !== undefined) return held[0] > 0 ? [...held, id] : null;
    if (row.parent !== null) return reach(rules, row.parent);
    return rules.root ?? null;
  };
  const inside = (id: string): Row[] => [...rows.values()].filter((row) => row.parent === id).flatMap((row) => [row, ...inside(row.id)]);
  const shown = (rules: Rules, id: string) => reach(rules, id) !== null || inside(id).some((row) => reach(rules, row.id) !== null);
  const answerFor = (rules: Rules, raw: Record<string, unknown>): LocalNotesReply => {
    let command = raw as Command;
    if (command.op === "together_read") {
      const row = meant(command);
      if (row === undefined || reach(rules, row.id) === null) return no(404);
      command = { ...command, id: row.id };
    }
    if (command.op === "answers_read" || command.op === "answers_save") {
      const form = rows.get(raw.form as string);
      const kept = [...rows.values()].find((row) => pathOf(row) === command.path);
      const id = /^<!-- context:form responses id=(\S+) /.exec(kept?.markdown ?? "")?.[1];
      const sheet = command.path!.endsWith(".csv") && /^Id(:[^,\n]*)?,By(:[^,\n]*)?,At\b/.test(kept?.markdown ?? "");
      const names = form?.markdown.includes("```form\n") && (sheet || form.markdown.includes(`\nid: ${id}\n`)) && form.markdown.includes(`\nresponses: ${command.path}\n`);
      if (form === undefined || reach(rules, form.id) === null || kept === undefined || (id === undefined && !sheet) || !names) return no(404);
      if (command.op === "answers_read") return { ok: true, value: { id: kept.id, version: kept.version, markdown: kept.markdown } };
      const saved = answer({ op: "save", id: kept.id, expected: command.expected, markdown: command.markdown } as Command);
      return saved.ok ? { ok: true, value: { id: kept.id, version: kept.version } } : saved;
    }
    if (command.op === "together_save") {
      const held = reach(rules, command.id!);
      if (held === null) return no(404);
      if (command.markdown !== undefined && held[0] !== 2) return no(403);
    }
    const told = (value: ReturnType<typeof node>) => ({ ...value, placed: undefined, team: reach(rules, value.id)?.[1] === "team", editable: reach(rules, value.id)?.[0] === 2 });
    const row = command.id === undefined ? undefined : rows.get(command.id);
    if (command.id !== undefined && (row === undefined || !shown(rules, command.id))) return no(404);
    const up = command.parent ?? null;
    if (up !== null && (!rows.has(up) || !shown(rules, up))) return no(404);
    if (command.op === "read" && row!.kind === "note" && reach(rules, row!.id) === null) return no(404);
    if (["save", "move", "trash"].includes(command.op!) && reach(rules, row!.id)?.[0] !== 2) return no(403);
    if (command.op === "icon" && reach(rules, row!.id)?.[0] !== 2) return no(403);
    if (command.op === "arrange" || command.op === "sort") {
      const at = command.op === "sort" ? row?.id : up;
      if ((at == null ? rules.root : reach(rules, at))?.[0] !== 2) return no(403);
      return answer(command);
    }
    if (command.op === "looks") {
      const { value: all } = answer(command) as { value: { sort: string | null; icons: { path: string }[] } };
      return { ok: true, value: { ...all, icons: all.icons.filter((icon) => [...rows.values()].some((held) => pathOf(held) === icon.path && shown(rules, held.id))) } };
    }
    if (command.op === "create" || (command.op === "move" && up !== row!.parent)) {
      const to = up === null ? null : reach(rules, up);
      if (to?.[0] !== 2) return no(403);
      const from = command.op === "move" ? reach(rules, row!.id) : null;
      if (from !== null && from[2] !== row!.id && from[2] !== to[2] && !(from[1] === "team" && to[1] === "team")) return no(403);
    }
    if (command.op === "file_read" && row !== undefined && reach(rules, row.id) === null) return no(404);
    if (command.op === "file_read" && row === undefined &&
      ![...rows.values()].some((note) => note.kind === "note" && reach(rules, note.id) !== null && note.markdown.includes(command.attachment!))) return no(404);
    if (command.op === "file_piece" || (command.op === "file_keep" && command.attachment !== undefined)) {
      if (![...rows.keys()].some((id) => reach(rules, id)?.[0] === 2)) return no(403);
      const held = command.attachment === undefined ? undefined : attachments.get(command.attachment);
      return held !== undefined && held !== command.hash ? no(409) : answer(command);
    }
    if (command.op === "file_read") return answer(command);
    if (command.op === "file_keep" && reach(rules, row?.id ?? up ?? "")?.[0] !== 2) return no(403);
    if (command.op === "trash") {
      if (command.expected !== row!.version) return no(409);
      const trash = [...rows.values()].find((held) => held.parent === null && held.name === "trash")?.id
        ?? (answer({ op: "create", name: "trash", kind: "folder", private: true }) as { value: { id: string } }).value.id;
      return answer({ op: "move", id: row!.id, expected: row!.version, parent: trash, name: row!.name, kind: row!.kind });
    }
    const reply = answer(command);
    if (!reply.ok) return reply;
    const value = reply.value as ReturnType<typeof node> & { node?: ReturnType<typeof node> };
    if (command.op === "create" || command.op === "move" || (command.op === "file_keep" && row === undefined)) rows.get(value.id)!.placed = up;
    if (Array.isArray(value)) return { ok: true, value: value.filter(({ id }) => (command.op === "query" ? reach(rules, id) !== null : shown(rules, id))).map(told) };
    if (command.op === "find") return { ok: true, value: value !== null && shown(rules, value.id) ? told(value) : null };
    if (command.op === "read" || command.op === "together_read") return { ok: true, value: { ...value, node: told(value.node!) } };
    if (command.op === "icon") return reply;
    return { ok: true, value: told(node(rows.get(command.id ?? value.id)!)) };
  };
  const share: FakeMac["share"] = ({ id, open, team, kept }) => {
    if (!rows.has(id)) return no(404);
    const place = (row: Row) => {
      row.private = !team;
      if (open) row.placed = row.parent;
      for (const next of rows.values()) if (next.parent === row.id && !kept.includes(next.id)) place(next);
    };
    place(rows.get(id)!);
    return { ok: true, value: { shared: true } };
  };
  const hold: FakeMac["hold"] = (items) => {
    for (const { id, path, kind, team, text } of [...items].sort((a, b) => a.path.length - b.path.length)) {
      const names = path.split("/");
      const parent = [...rows.values()].find((row) => pathOf(row) === names.slice(0, -1).join("/"))?.id ?? null;
      rows.set(id, { id, parent, name: names.at(-1)!, kind, version: 1, private: !team, markdown: text ?? "", placed: parent });
    }
  };
  return { answer, answerFor, share, hold };
}
