/** How a message that waited is sent (`features/offline/mailOutbox.ts`): through the same calls the open page makes. */

import type { MailSender } from "../../../offline/mailOutbox";
import { newGroupName } from "../data/groups";
import type { MailApi } from "../data/types";
import { liveApi, unsettled, type AskMail } from "./liveApi";
import { newWith, NotMail, Wire } from "./wire";

/** The words alone, however a note's lines wrapped them. */
const plain = (text: string) => text.replace(/\s+/g, " ").trim();

export function mailSender(api: MailApi, me: string): MailSender {
  return {
    find: async (mail) => {
      try {
        if (mail.thread !== null) {
          const { thread, messages } = await api.thread(mail.thread);
          return messages.filter((each) => each.from === me && plain(each.text) === plain(mail.text)).map((each) => ({ id: each.message, thread: thread.thread, chat: thread.chat }));
        }
        // Where it was to begin a chat, the list says whether there is one by now.
        const to = newWith(mail.chat);
        const group = newGroupName(mail.chat);
        const chat = to === null ? mail.chat : (await api.chats("inbox")).chats.find((each) => (group !== null ? each.group?.in === true && each.title === group : each.group === undefined && each.with.length === 1 && each.with[0]!.id === to))?.chat;
        if (chat === undefined) return [];
        const { threads } = await api.threads(chat);
        return threads.filter((each) => plain(each.topic) === plain(mail.topic)).map((each) => ({ id: each.thread, thread: each.thread, chat }));
      } catch (problem) {
        // Gone, or not theirs to read any more: the send itself says so in words.
        if (problem instanceof NotMail && problem.status !== undefined && !unsettled(problem.status)) return [];
        throw problem;
      }
    },
    send: (mail) => (mail.thread === null ? api.start({ chat: mail.chat, topic: mail.topic, text: mail.text, key: mail.id }) : api.reply({ thread: mail.thread, text: mail.text, key: mail.id })),
  };
}

export const liveSender = (ask: AskMail, me: string): MailSender => mailSender(liveApi(ask, new Wire(me)), me);
