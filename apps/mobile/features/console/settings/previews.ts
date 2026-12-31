import { groupClients } from "../clients/grouped";
import { storageVerdict } from "./panels/storageHealth";
import { appsAndTools } from "../plugins/contextPlugins";
import type { ConsoleData } from "../types";
import type { SettingsSectionKey } from "./sections";

/**
 * What a settings row says about itself, on its right-hand side.
 *
 * The list was nineteen destinations set in one weight, each holding one word.
 * "Storage" did not say R2, "Email" did not say whether mail was landing, and
 * "Appearance" did not say dark — so every question a person brought to this
 * screen cost a navigation and a trip back, for an answer the console had
 * already loaded and was holding in `ConsoleData`.
 *
 * ## The rule
 *
 * **A preview is a claim, so it is never invented out of an absence.** This
 * codebase is written against "absent is not zero" deliberately and in
 * several places — `ConsoleData.storage` is tri-state and spends a paragraph
 * saying why, `invitations` is `undefined` until it lands, `fastSearch.status`
 * is `null` before it answers, `notesIndexed` is typed `number` rather than
 * `number | undefined` specifically so that `?? 0` is a compile error. A
 * right-aligned string is exactly the shape that collapses one of those into
 * "None", quietly, on a screen people consult to find out what is true.
 *
 * So `null` here means **this row has nothing to add**, and it covers three
 * different absences that must never be rendered as a value:
 *
 *  - *not answered yet* — the binding in flight, the member list loading;
 *  - *withheld* — `listGroups` and `listShares` are owner-only on the backend
 *    and the views express that by arriving empty with no `actions`, so an
 *    empty array means "none" for an owner and "not yours to see" for
 *    everybody else, and only the first may be said out loud;
 *  - *not visible from here* — Chats is Google Chat, which `ConsoleData` can
 *    see, **and** this Mac's iMessages, which lives on the desktop bridge and
 *    does not reach the console at all. "Not connected" from half the
 *    mechanism is a flat lie to anybody capturing the other half.
 *
 * A known zero is a different thing from all three, and a section may say it:
 * an owner with no groups gets "None", because that is an answer.
 *
 * ## Three rows that stay quiet for a reason worth writing down
 *
 * `premium` has a real answer — whether this context is paying — and it lives
 * in a Convex subscription inside its own panel rather than on `ConsoleData`.
 * Hoisting it would add a query to every console load to decorate one row,
 * which is a trade worth making on purpose and not as a side effect of this
 * change. (`devices` was the other one, and its row is gone: the machines are
 * a card at the foot of Profile now.)
 * `meetings` has nothing persisted to report by design, which
 * `MeetingsPanel`'s own header argues.
 * `vault` reads its keys through the vault's barrier, an action its panel
 * calls on open, never a subscription on every console load.
 */
export function settingsPreview(
  key: SettingsSectionKey,
  data: ConsoleData,
): string | null {
  switch (key) {
    case "profile":
      return data.viewer.name;

    case "organization":
      return null;

    // Whether this Mac is copying lives on the Mac, reached through the bridge on the page itself.
    case "messages":
      return null;

    case "invitations": {
      // `undefined` is not `[]`, and `[]` is the resting state of this row —
      // "None" on every load is a badge people learn to ignore.
      const pending = data.invitations?.length ?? 0;
      return pending === 0 ? null : `${pending} pending`;
    }

    case "integrations": {
      /*
        The AI apps, and nothing else on the row.

        Four counts — apps, mailboxes, calendars, chats — do not fit in a
        right-aligned string, and summing them into "6 connected" would be a
        number nobody can act on. The apps count is the one a person glancing
        at the row is actually asking about, and it is the only one of the
        four this module can state without qualification: `clients` is a
        complete list once it has landed, while `googleConnections` comes back
        empty for a query in flight, one that failed, and a genuinely
        unconnected account alike — and Chats can only ever see half its own
        mechanism, because this Mac's iMessages never reach `ConsoleData`.

        So the blocks inside the panel keep their own claims, where each can
        say what it does and does not know, and the row says the one thing
        that is true on its own.
      */
      if (data.loading) return null;
      /*
        Apps, the way the panel draws them: one per `groupClients` group, not
        one per grant. Counting grants said "43" over a list of eight rows,
        because every machine, browser and re-auth holds its own grant.
      */
      const apps = groupClients(data.clients).length;
      return apps === 0 ? "None" : String(apps);
    }

    case "sharing": {
      /*
        The members count, which is the one claim of the four that is about
        this screen as a whole rather than about a block on it — and the one
        somebody glancing at the row wants. Groups, links and the privacy
        default are each an answer to a narrower question, and three of them
        stacked in a right-aligned string is not a preview.

        The same guards the members row had: `loading` and a failure are both
        absences, and neither may be rendered as a number.
      */
      const { members, loading, failure } = data.members;
      if (loading || failure !== null) return null;
      return members.length === 1 ? "Just you" : `${members.length} people`;
    }

    case "storage":
      /*
        The verdict, not the address: "Healthy" is the question somebody
        glancing down the list has, and "R2 · notes-bucket" is the answer to a
        question they ask once, inside the section. The same word the section
        leads with (`storageVerdict`), so the row and the card never disagree.
        `null` and `undefined` are both absences and say nothing.
      */
      if (data.storage === null || data.storage === undefined) return null;
      return storageVerdict(data.storage, data.storage.status === "error").pill;

    case "workspaceApps": {
      // The apps that are on, by name. `null` until the switches have been read, or where they could not be.
      if (data.contextPlugins.state !== "ready" || data.contextPlugins.settingsError !== null) return null;
      const on = appsAndTools(data.contextPlugins.plugins).apps.filter(({ app }) => app.enabled);
      if (on.length === 0) return "None on";
      return on.length > 2 ? `${on.length} on` : on.map(({ app }) => app.name).join(", ");
    }

    /*
      Silent, each for its own reason — see the header. Written out rather
      than swept into a `default`, so a section added to the catalogue and not
      to this switch is a compile error rather than a blank row nobody
      notices. Spelling and Tex are reached from Profile's rows and by
      search, and their panels say their own state. Plugins checks a vault only
      on a press. Notifications: the iPhone
      and the gateway say whether alerts are on, and only the page itself asks
      them.
    */
    case "workspace":
    case "activity":
    case "feedback":
    case "premium":
    case "website":
    case "emoji":
    case "folders":
    case "meetings":
    case "notifications":
    case "spelling":
    case "tex":
    case "plugins":
      return null;
  }
}
