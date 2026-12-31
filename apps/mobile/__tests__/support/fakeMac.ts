/**
 * A Mac app that answers `localNotes`, for tests.
 *
 * It keeps the engine's rules in memory: rows by id with a version each, unique names inside a folder, 409 for a
 * stale version or a taken name, 404 for an id it does not hold. Set `CONTEXT_ENGINE` to a built `context` binary
 * (`cargo build --bin context` in `engine/`) and the same tests run against the real engine instead, which is how
 * this stand-in is checked.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LocalNotes, LocalNotesReply } from "@context/desktop-bridge";

type Command = { op?: string; path?: string; id?: string; expected?: number; parent?: string | null; name: string; kind: Row["kind"]; private?: boolean; markdown?: string; text?: string; folder?: string };
interface Row { id: string; parent: string | null; name: string; kind: "note" | "folder"; version: number; private: boolean; markdown: string }

export interface FakeMac {
  localNotes: LocalNotes;
  /** Every command, with the workspace it named. */
  asked: { workspace: string; command: Record<string, unknown> }[];
  /** Answers every next call with this status. */
  refuseWith: (status: number | null) => void;
}

export function fakeMac(): FakeMac {
  const asked: FakeMac["asked"] = [];
  let refusing: number | null = null;
  const answer = process.env.CONTEXT_ENGINE === undefined ? inMemory() : realEngine(process.env.CONTEXT_ENGINE);
  return {
    asked,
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
      said = execFileSync(binary, [folder, "exec", JSON.stringify(command)], { encoding: "utf8" });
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
  let next = 0;
  const no = (status: number): LocalNotesReply => ({ ok: false, status });
  const pathOf = (row: Row): string => (row.parent === null ? row.name : `${pathOf(rows.get(row.parent)!)}/${row.name}`);
  const node = (row: Row) => ({ id: row.id, parent: row.parent, name: row.name, kind: row.kind, version: row.version, private: row.private, path: pathOf(row) });
  const taken = (parent: string | null, name: string, except?: string) =>
    [...rows.values()].some((row) => row.parent === parent && row.name === name && row.id !== except);
  return (command: Command): LocalNotesReply => {
    const row = command.id === undefined ? undefined : rows.get(command.id);
    if (command.id !== undefined && row === undefined) return no(404);
    if (command.expected !== undefined && command.expected !== row!.version) return no(409);
    const parent: string | null = command.parent ?? null;
    if (parent !== null && rows.get(parent)?.kind !== "folder") return no(404);
    switch (command.op) {
      case "list":
        return { ok: true, value: [...rows.values()].filter((held) => held.parent === parent).map(node) };
      case "find":
        return { ok: true, value: [...rows.values()].filter((held) => pathOf(held) === command.path).map(node)[0] ?? null };
      case "read":
        return { ok: true, value: { node: node(row!), markdown: row!.markdown } };
      case "create": {
        if (taken(parent, command.name)) return no(409);
        const made: Row = { id: `row-${++next}`, parent, name: command.name, kind: command.kind, version: 1, private: command.private === true, markdown: command.markdown ?? "" };
        rows.set(made.id, made);
        return { ok: true, value: node(made) };
      }
      case "save":
        row!.markdown = command.markdown ?? "";
        row!.version += 1;
        return { ok: true, value: { version: row!.version } };
      case "move":
        if (taken(parent, command.name, row!.id)) return no(409);
        Object.assign(row!, { parent, name: command.name, version: row!.version + 1 });
        return { ok: true, value: node(row!) };
      case "query": {
        const under = (held: Row): boolean => command.folder === undefined || (held.parent !== null && (held.parent === command.folder || under(rows.get(held.parent)!)));
        return { ok: true, value: [...rows.values()]
          .filter((held) => held.kind === "note" && under(held) && (command.text === undefined || held.markdown.toLowerCase().includes(command.text.toLowerCase())))
          .map(node) };
      }
      default:
        return no(400);
    }
  };
}
