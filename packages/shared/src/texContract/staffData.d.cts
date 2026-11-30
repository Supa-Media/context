/** Types for `staffData.cjs`; see that file for the reasons. The answer shapes are Tex's Worker's (`worker/stats`). */

export declare const STAFF_DATA_PATH: "/tex/staff-data";
export declare const FEEDBACK_SHARING_PATH: "/tex/feedback-sharing";
export declare const STAFF_DATA_OPS: readonly ["stats", "spend", "review_scores"];
export declare const MAX_TOKEN_CHARS: number;

export type StaffDataOp = (typeof STAFF_DATA_OPS)[number];
export type StaffDataRequest = { op: "stats"; from?: number; to?: number } | { op: "spend"; days?: number } | { op: "review_scores"; days?: number };
export declare function staffDataRequest(body: unknown): StaffDataRequest | null;
export declare function sharingRequest(body: unknown): { share?: boolean } | null;
export declare function bearerOf(header: unknown): string | null;

export type TexDataAnswer<T> = { status: "ok"; data: T } | { status: "refused" } | { status: "unavailable" };

export type TexStatsPoint = { at: number; people: number; textsIn: number; textsOut: number; usd: number; notesCreated: number; notesEdited: number };

/** `op: "stats"`: the staff console's basics for a window. */
export type TexStats =
  | { configured: false }
  | {
      configured: true;
      from: number;
      to: number;
      bucket: "hour" | "day";
      errors: { texts: string | null; notes: string | null; cost: string | null };
      people: { one: number; group: number; any: number };
      dailyActive: number;
      texts: { inOne: number; inGroup: number; heardGroup: number; outOne: number; outGroup: number };
      chats?: { one: number; group: number; groupAsked: number; groupHeardOnly: number; any: number; countedSince: number };
      notes: { created: number; edited: number; saves: number };
      cost: { totalUsd: number; testsUsd: number };
      costPerTextUsd: number | null;
      countedSince: number;
      series: TexStatsPoint[];
    };

/** `op: "spend"`: Tex's spend by day, model and job, as Cloudflare's AI gateway priced it. */
export type TexSpend =
  | { configured: false }
  | {
      configured: true;
      error: string | null;
      totalUsd: number;
      testsUsd: number;
      keptFrom: string;
      days: Array<{ day: string; usd: number; requests: number }>;
      models: Array<{ model: string; requests: number; usd: number; freshInputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number }>;
      jobs: Array<{ job: string; usd: number; requests: number }>;
    };

/** One finished conversation's scores (`op: "review_scores"`), naming nobody. */
export type TexReviewScore = {
  at: number;
  kind: "one" | "group";
  reason: string;
  goal: number;
  independence: number;
  turns: number;
  friendly: number;
  calm: number;
  task: string | null;
  signals: string[];
  texts: number | null;
  who: "staff" | "new" | "other" | null;
  costMicroUsd: number | null;
  thought: boolean | null;
};
export type TexReviewScores = { truncated: boolean; reviews: TexReviewScore[] };

/** The Feedback switch's answer: whether the person shares, and whether this call changed it. */
export type FeedbackSharing = { sharing: boolean; changed: boolean };
