/**
 * `POST /agent-texts/lab-export` `{ table, cursor }` → `{ status: "ok", rows, cursor, done }`: one page of a retired table
 * (`functions/retiredLines.ts`), for Tex's 30-day copy before the table is cleared. Behind the agent Worker's secret.
 *
 * No phone number leaves: the old line's `number` and a person's move `key` go as `hmac:` and 64 hex digits, an
 * HMAC-SHA256 under a key derived from the Worker's secret for this one backup and nothing else
 * (`RETIRED_LINE_HASH_INFO`), so the copy can be matched against a known number by whoever holds the secret, and by
 * nobody else. Nothing is logged.
 *
 * Temporary: deleted with the tables.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { json, stringField } from "../gatewayAuth";
import { RETIRED_LINE_PAGE, RETIRED_LINE_TABLES, type RetiredLineTable } from "../../retiredLines";

/** HKDF's `info` for the one key the retired phone numbers are hashed under; never used for anything else. */
export const RETIRED_LINE_HASH_INFO = "context/retired-old-line/phone-hmac/v1";
const EXPORTED: ReadonlySet<string> = new Set(RETIRED_LINE_TABLES);
const encoder = new TextEncoder();

/** The HMAC key for retired phone numbers, derived from `secret` with HKDF-SHA256 for this one purpose. */
export async function retiredLineKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"]);
  return await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: encoder.encode(RETIRED_LINE_HASH_INFO) },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
}

export async function hashedPhone(key: CryptoKey, phone: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(phone)));
  return `hmac:${[...mac].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** A row as it leaves: each field that holds a phone number replaced by its HMAC. */
export async function rowOut(key: CryptoKey, table: RetiredLineTable, row: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (table === "texOldLine") return typeof row.number === "string" ? { ...row, number: await hashedPhone(key, row.number) } : row;
  return row.kind === "person" && typeof row.key === "string" ? { ...row, key: await hashedPhone(key, row.key) } : row;
}

export async function retiredLinesExportHandler(ctx: ActionCtx, body: Record<string, unknown>, secret: string | undefined = process.env.AGENT_WORKER_SECRET): Promise<Response> {
  const table = stringField(body, "table");
  if (table === null || !EXPORTED.has(table) || !secret) return json({ status: "bad_request" });
  const cursor = body.cursor === undefined || body.cursor === null ? null : typeof body.cursor === "string" ? body.cursor : undefined;
  if (cursor === undefined) return json({ status: "bad_request" });
  const page = await ctx.runQuery(internal.functions.retiredLines.page, { table: table as RetiredLineTable, paginationOpts: { numItems: RETIRED_LINE_PAGE, cursor } });
  const key = await retiredLineKey(secret);
  const rows = await Promise.all((page.page as Array<Record<string, unknown>>).map((row) => rowOut(key, table as RetiredLineTable, row)));
  return json({ status: "ok", rows, cursor: page.continueCursor, done: page.isDone });
}
