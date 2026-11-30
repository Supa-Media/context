import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { enableMailSync, readConnection, scenario } from "./fixtures.helpers";
import { MAIL_IN_NOTES_FLAG } from "../../functions/lib/googleSync/mailCopy";
import { turnOnFlagFor } from "../featureFlags.helpers";
import { watchGmail } from "../../functions/lib/googlePush/watch";
import { DEFAULT_GMAIL_FOLDERS, gmailFoldersFor } from "../../functions/lib/googleConnect/gmailFolders";
import { seedGoogleConnection } from "../fixtures.helpers";

/**
 * THE ALL-MAIL OPTION IS OPT-IN, PER MAILBOX, AND OFF BY DEFAULT (2026-11-29).
 *
 * A mailbox whose filters archive mail past the Inbox got empty days from the
 * Inbox-plus-Sent search. The option widens one connection's search to all
 * mail but Spam, Trash and Drafts. These fail if:
 *  - a connection starts on anything but Inbox plus Sent (sabotage: make
 *    `gmailFoldersFor(false)` return `["all"]`);
 *  - turning it on does not reach the pass (sabotage: widen nothing in
 *    `forwardSyncJob.ts`, and the job's return validator refuses `"all"`);
 *  - turning it on for one mailbox changes another;
 *  - the watch filters by label with the option on, or stops filtering with
 *    it off.
 */

describe("the all-mail option", () => {
  test("the option is off by default: the connect flow stores Inbox plus Sent, and the pass is handed the row's folders", async () => {
    expect(gmailFoldersFor(false)).toEqual(["inbox", "sent"]);
    expect(DEFAULT_GMAIL_FOLDERS).toEqual(["inbox", "sent"]);
    enableMailSync();
    const { t, owner, workspaceId, connectionId } = await scenario();
    const folders = (await readConnection(t, connectionId)).gmail?.folders;
    expect(folders).not.toContain("all");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, owner);
    const job = await t.query(internal.functions.googleSync.googleForwardSyncJob, { workspaceId, connectionId, only: "gmail" });
    expect(job).toMatchObject({ kind: "run", folders });
  });

  test("turning it on for one mailbox leaves another mailbox in the same workspace alone", async () => {
    enableMailSync();
    const { t, owner, workspaceId, connectionId } = await scenario();
    const other = await seedGoogleConnection(t, { workspaceId, boundBy: owner, address: "second@example.invalid" });
    const before = (await readConnection(t, other)).gmail?.folders;
    await t.mutation(internal.functions.gmailAllMail.setGmailAllMail, { connectionId, on: true });
    expect((await readConnection(t, connectionId)).gmail?.folders).toEqual(["all"]);
    expect((await readConnection(t, other)).gmail?.folders).toEqual(before);
  });

  test("on for one connection, the pass searches all mail; off again, it is back to Inbox plus Sent", async () => {
    enableMailSync();
    const { t, owner, workspaceId, connectionId } = await scenario();
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, owner);
    expect(await t.mutation(internal.functions.gmailAllMail.setGmailAllMail, { connectionId, on: true })).toEqual({ ok: true, folders: ["all"] });
    expect(await t.query(internal.functions.googleSync.googleForwardSyncJob, { workspaceId, connectionId, only: "gmail" })).toMatchObject({
      kind: "run",
      folders: ["all"],
    });
    expect(await t.mutation(internal.functions.gmailAllMail.setGmailAllMail, { connectionId, on: false })).toEqual({ ok: true, folders: ["inbox", "sent"] });
    expect((await readConnection(t, connectionId)).gmail?.folders).toEqual(["inbox", "sent"]);
  });

  test("the watch filters by Inbox and Sent by default, and watches the whole mailbox only with the option on", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ historyId: "1", expiration: String(Date.now() + 86_400_000) }), { status: 200 });
    };
    await watchGmail({ fetchImpl, accessToken: "fake-token", topic: "projects/example/topics/gmail", folders: ["inbox", "sent"] });
    await watchGmail({ fetchImpl, accessToken: "fake-token", topic: "projects/example/topics/gmail", folders: ["all"] });
    expect(bodies).toEqual([
      { topicName: "projects/example/topics/gmail", labelIds: ["INBOX", "SENT"], labelFilterBehavior: "INCLUDE" },
      { topicName: "projects/example/topics/gmail" },
    ]);
  });
});
