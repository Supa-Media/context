/**
 * Whose bot a webhook is for (Poke, 2026-11-29: Seyi's Poke kept getting Sayo's Poke's Growth mail). A webhook is
 * kept under a mail name (`poke`), and a mail name can pass from one owner's bot to another's when the first gets a
 * name of its own (`poke-seyi`). Two rules keep a webhook with its own bot (approved by Architect, 2026-11-30):
 *
 *   - A save under a mail name whose card belongs to another person is refused (`mayStoreFor`).
 *   - When a card's mail name changes, its webhook moves to the new name, or is dropped where the new name already
 *     has one, so the old name never keeps it (`functions/botHooks.ts` `carryBotHook`, `mayCarry`).
 */

import type { Doc } from "../../_generated/dataModel";

const handle = (raw: string | null | undefined) => String(raw ?? "").trim().replace(/^@/, "").toLowerCase();

/**
 * Whether a person who answers to `setterNames` (their handle now and former ones) may save a webhook for a bot whose
 * card says it is `owner`'s. A card that names nobody, or no card found, is anyone's to set, as before.
 */
export function mayStoreFor(owner: string | null | undefined, setterNames: readonly string[]): boolean {
  const whose = handle(owner);
  return whose === "" || setterNames.map(handle).includes(whose);
}

/**
 * Whether `userId` may move or drop `row` when their bot's mail name changes: only a row they set. Never an owner's
 * override: a row under a shared name may be another owner's bot's, and moving it would point that bot's mail here.
 */
export function mayCarry(row: Pick<Doc<"botHooks">, "setBy">, userId: string): boolean {
  return row.setBy === userId;
}
