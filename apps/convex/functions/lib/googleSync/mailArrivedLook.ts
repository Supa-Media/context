/**
 * Tex look-ahead's further look, inside the forward pass's credential barrier (`filesFns/forwardSync.ts`): for each
 * new unread message from someone else, who started its thread and when the person last wrote to its sender, from
 * sent-mail headers (`packages/shared/src/texContract/mailArrived.cjs` names the fields and why).
 *
 * Runs only when the pass's job asked for arrivals (`tex.mail-arrived` on, the owner texts Tex). At most
 * `MAIL_ARRIVED_PER_PASS` messages, newest kept, three Gmail calls each at most, short retries. A failed look leaves
 * that field null and never fails the pass: the mail is already copied, and Tex reads null as "not known".
 * The sender's address is used in the Gmail search and nowhere else: not returned, not logged.
 */

import {
  MAIL_ARRIVED_PER_PASS,
  mailArrivedFacts,
  needsLook,
  sentAt,
  sentToQuery,
  startedBy,
  type MailArrival,
  type MailArrived,
} from "@context/shared/src/texContract/mailArrived.cjs";
import {
  getMessageHeaders,
  getThreadLabels,
  LIVE_RETRY_MS,
  listMessageIds,
} from "../../../../mcp/src/communications/gmailSync.js";

type Look = { fetchImpl: typeof fetch; accessToken: string };

async function orNull<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    return null;
  }
}

async function threadStartedByPerson({ fetchImpl, accessToken }: Look, threadId: string): Promise<boolean | null> {
  const thread = await orNull(() => getThreadLabels({ fetchImpl, accessToken, id: threadId }));
  return thread === null ? null : startedBy(thread);
}

async function lastReplyTo({ fetchImpl, accessToken }: Look, sender: string): Promise<number | null> {
  const page = await orNull(() =>
    listMessageIds({ fetchImpl, accessToken, query: sentToQuery(sender), pageToken: undefined, maxResults: 1, delaysMs: LIVE_RETRY_MS }),
  );
  const id = page?.ids[0];
  if (id === undefined) return null;
  const message = await orNull(() => getMessageHeaders({ fetchImpl, accessToken, id, delaysMs: LIVE_RETRY_MS }));
  return message === null ? null : sentAt(message);
}

/** Each arrival's typed facts for Tex, the further look done for unread mail from someone else. */
export async function lookAtArrivals(look: Look, arrivals: readonly MailArrival[]): Promise<MailArrived[]> {
  const batch = [...arrivals].sort((a, b) => a.internalDate - b.internalDate).slice(-MAIL_ARRIVED_PER_PASS);
  const facts: MailArrived[] = [];
  for (const arrival of batch) {
    if (!needsLook(arrival)) {
      facts.push(mailArrivedFacts(arrival));
      continue;
    }
    const startedByPerson = await threadStartedByPerson(look, arrival.threadId);
    const senderLastReplyAt = await lastReplyTo(look, arrival.sender);
    facts.push(mailArrivedFacts(arrival, { startedByPerson, senderLastReplyAt }));
  }
  return facts;
}
