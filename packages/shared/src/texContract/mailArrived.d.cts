/** Types for `mailArrived.cjs`; see that file for the reasons. */

export interface MailArrived {
  messageId: string;
  threadId: string;
  internalDate: number;
  read: boolean;
  fromSelf: boolean;
  startedByPerson: boolean | null;
  senderLastReplyAt: number | null;
}

export interface MailArrival {
  messageId: string;
  threadId: string;
  internalDate: number;
  read: boolean;
  fromSelf: boolean;
  /** Context's side only: never sent to Tex. */
  sender: string;
}

export declare const MAIL_ARRIVED_SIGNAL: "mailArrived";
export declare const MAIL_ARRIVED_FLAG: "tex.mail-arrived";
export declare const MAIL_ARRIVED_PER_PASS: number;
export declare const SENDER_REPLY_WINDOW_DAYS: number;
export declare const MAIL_ARRIVED_FIELDS: readonly string[];
export declare function isMailArrived(value: unknown): value is MailArrived;
export declare function senderAddress(from: unknown): string;
export declare function arrivalOf(message: unknown, mailboxAddress: unknown): MailArrival | null;
export declare function needsLook(arrival: MailArrival | null): boolean;
export declare function startedBy(thread: unknown): boolean | null;
export declare function sentToQuery(sender: string): string;
export declare function sentAt(message: unknown): number | null;
export declare function mailArrivedFacts(
  arrival: MailArrival,
  found?: { startedByPerson?: boolean | null; senderLastReplyAt?: number | null },
): MailArrived;
