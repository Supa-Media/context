/**
 * Who a place in a workspace on a Mac is open to, for its owner: the ordinary share dialog's list, read and written.
 *
 * The Mac knows where a place is and whether it is still where it was let in; the workspace's object in the cloud
 * keeps who it is open to, by id (`apps/mcp/src/workspaceStore/macPeople.js`). So a path is turned into ids here, on
 * the owner's own device, and only ids are sent to be kept. No name and no path leaves with them.
 */
import type { LocalNotes } from "@context/desktop-bridge";
import type { AccessMember } from "../access";
import { parentPath } from "../paths";
import type { RecipientGroup } from "../recipients";
import type { GrantEntry, GrantList, GrantRequest, GrantWrite } from "../shareDialog/grants";

export type MacPerson = { kind: "user" | "group" | "members" | "email"; id: string; name?: string; role: "view" | "edit" };

export interface MacAccess {
  id: string;
  kind: "note" | "folder";
  /** Whose setting this is: this place's own, a folder's above it, or nobody's. */
  from: string | null;
  own: boolean;
  base: "private" | "team";
  people: readonly MacPerson[];
  version: number;
}

/** A refusal with the status the gateway or the Mac gave. */
export class MacSharingError extends Error {
  constructor(readonly status: number, readonly reason?: string) {
    super(reason ?? String(status));
  }
}

interface Placed { id: string; kind: "note" | "folder"; team?: boolean; placed?: boolean }

export function macSharing(workspace: string, localNotes: LocalNotes) {
  async function ask<T>(command: Record<string, unknown>): Promise<T> {
    const reply = await localNotes(workspace, command);
    if (reply.ok === true) return reply.value as T;
    throw new MacSharingError(reply.status, reply.error);
  }

  async function read(path: string): Promise<MacAccess> {
    const paths = [path];
    while (parentPath(paths.at(-1)!) !== "") paths.push(parentPath(paths.at(-1)!));
    const chain = await Promise.all(paths.map((at) => ask<Placed | null>({ op: "find", path: at })));
    const held = chain.filter((node) => node !== null);
    if (held.length !== chain.length) throw new MacSharingError(404);
    const [node] = held;
    const said = await ask<{ at: string | null; base: "private" | "team"; people: MacPerson[]; version: number }>({ op: "access", ids: held.map(({ id }) => id) });
    const { id, kind } = node!;
    const at = held.findIndex((one) => one.id === said.at);
    const reached = at === -1 ? held : held.slice(0, at + 1);
    // Made or moved here since the folder was shared: nobody else has it yet, whatever the folder says.
    const closed = reached.some(({ placed }) => placed === false);
    if (closed) return { id, kind, from: null, own: false, base: "private", people: [], version: said.version };
    // No setting of its own anywhere above: the whole workspace's, which the Mac was told when it moved.
    if (at === -1) return { id, kind, from: null, own: false, base: node!.team === true ? "team" : "private", people: [], version: said.version };
    return { id, kind, from: at === 0 ? null : paths[at]!, own: at === 0, base: said.base, people: said.people, version: said.version };
  }

  const write = async (place: Pick<MacAccess, "id" | "kind">, base: "private" | "team", people: readonly MacPerson[], expected: number) =>
    void (await ask({ op: "share", id: place.id, kind: place.kind, base, people, expected }));

  return {
    read,
    write,
    /** Open to everybody in the workspace or not, keeping whoever it was shared with by name. */
    async setTier(path: string, tier: "private" | "team", members = false): Promise<void> {
      const now = await read(path);
      const named = now.own ? now.people.filter(({ kind }) => kind !== "members") : [];
      await write(now, tier, members ? [...named, { kind: "members", id: "members", role: "view" }] : named, now.version);
    },
  };
}

export type MacSharing = ReturnType<typeof macSharing>;

/** What the dialog knows of the people and groups the settings name by id. */
export interface Directory { members: readonly AccessMember[]; groups: readonly RecipientGroup[] }

function entryOf(person: MacPerson, { members, groups }: Directory): GrantEntry {
  const { kind, id, role } = person;
  if (kind === "members") return { kind, role, count: members.length };
  if (kind === "email") return { kind, email: id, role };
  if (kind === "group") {
    const group = groups.find(({ groupId }) => groupId === id);
    const name = group?.name ?? person.name ?? "";
    return { kind, groupId: id, name, label: name === "" ? "A group that is gone" : `@${name}`, ...(group === undefined ? {} : { count: group.liveCount }), role };
  }
  const member = members.find(({ userId }) => userId === id);
  return { kind, userId: id, label: member?.name ?? member?.email ?? "Somebody who left", member: member !== undefined, role };
}

export const listOf = (now: MacAccess, directory: Directory): GrantList => ({
  version: now.version,
  kind: now.kind === "folder" ? "folder" : "file",
  base: now.own ? now.base : null,
  tier: now.base,
  from: now.from,
  grantees: now.people.map((person) => entryOf(person, directory)),
  domains: [],
});

/**
 * What the dialog wrote, by id; an outsider has no id here. A group already on the list stays although the directory
 * doesn't know it: it may not have loaded, and only its owner takes a group off.
 */
export function peopleIn(grantees: readonly GrantRequest[], { groups }: Directory, held: readonly MacPerson[] = []): MacPerson[] | null {
  const people: MacPerson[] = [];
  for (const one of grantees) {
    const { role } = one;
    if ("userId" in one) people.push({ kind: "user", id: one.userId, role });
    else if ("email" in one) people.push({ kind: "email", id: one.email, role });
    else if ("members" in one) people.push({ kind: "members", id: "members", role });
    else if ("groupId" in one || "handle" in one) {
      const group = groups.find(({ groupId, name }) => ("groupId" in one ? groupId === one.groupId : `@${name}` === one.handle));
      if (group?.groupId !== undefined) people.push({ kind: "group", id: group.groupId, name: group.name, role });
      else {
        const kept = "groupId" in one ? held.find(({ kind, id }) => kind === "group" && id === one.groupId) : undefined;
        if (kept === undefined) return null;
        people.push({ ...kept, role });
      }
    } else return null;
  }
  return people;
}

/** Saves what the dialog wrote. Answers null, or a sentence to show. */
export async function saveList(sharing: MacSharing, path: string, write: GrantWrite, expected: number, directory: Directory): Promise<string | null> {
  try {
    const now = await sharing.read(path);
    const people = peopleIn(write.grantees, directory, now.people);
    if (people === null || write.base === "inherit") return "Only people and groups in this workspace can be added while it’s on a computer.";
    await sharing.write(now, write.base, people, expected);
    return null;
  } catch (error) {
    return sharingWords(error);
  }
}

export function sharingWords(error: unknown): string {
  if (!(error instanceof MacSharingError)) return "That didn’t save. Try again.";
  if (error.reason === "mac_asleep") return "The computer is asleep or offline, so this can’t be shared now. Wake it and try again.";
  if (error.reason === "mac_uncertain") return "The computer stopped answering. Close this and open it again to see who has access.";
  if (error.reason === "mac_old") return "Update Context on the computer to share notes that live there.";
  if (error.reason === "unreachable") return "Couldn’t reach Context. Check your connection and try again.";
  if (error.status === 403) return "Only owners can change who this is shared with.";
  if (error.status === 404) return "This was moved or deleted. Close this and open it again.";
  if (error.status === 409) return "Sharing changed somewhere else just now. Try again.";
  if (error.status === 400) return "Only people and groups in this workspace can be added while it’s on a computer.";
  return "That didn’t save. Try again.";
}
