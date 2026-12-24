/** Best-effort Convex error telemetry. Never send report content or identities. */

const CAPTURE_URL = "https://us.i.posthog.com/capture/";
const SENTRY_EVENT_ID = /^[0-9a-f]{32}$/;
const POSTHOG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FEEDBACK_SOURCES = new Set(["top_bar", "menu", "error", "settings", "agent", "report"]);
const FEEDBACK_CHANNELS = new Set(["app", "tex", "tex-group", "agent", "content"]);
const PLATFORMS = new Set(["ios", "android", "web", "agent"]);

function projectToken(): string | null {
  const token = process.env.POSTHOG_PROJECT_TOKEN;
  if (process.env.POSTHOG_ERRORS_ENABLED?.trim().toLowerCase() === "false" || !token || !/^phc_[A-Za-z0-9]+$/.test(token)) return null;
  return token;
}

async function capture(token: string, event: string, properties: Record<string, unknown>): Promise<void> {
  try {
    await fetch(CAPTURE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: token, event, distinct_id: "context-convex", properties }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // A telemetry outage must not change the feedback result or its retry behavior.
  }
}

export async function captureFeedbackDeliveryFailure(): Promise<void> {
  const token = projectToken();
  if (!token) return;
  await capture(token, "$exception", {
    $exception_list: [{ type: "Error", value: "[redacted]" }],
    $exception_source: "convex-feedback-delivery",
  });
}

/** Only values from a fixed list leave; anything else becomes "other". */
function bounded(value: string | undefined, allowed: Set<string>): string {
  return value !== undefined && allowed.has(value) ? value : "other";
}

/**
 * Records that a feedback report was delivered, linked to the error it was
 * filed from, while the existing destination still holds the report itself.
 * Carries no message, screen name, screenshot, person or device detail.
 */
export async function captureFeedbackReport(details: {
  feedbackId: string;
  errorEventId?: string;
  source: string;
  channel: string;
  platform: string;
  hasScreenshot: boolean;
}): Promise<void> {
  const token = projectToken();
  if (!token) return;
  const properties: Record<string, unknown> = {
    feedback_source: bounded(details.source, FEEDBACK_SOURCES),
    feedback_channel: bounded(details.channel, FEEDBACK_CHANNELS),
    feedback_platform: bounded(details.platform, PLATFORMS),
    feedback_has_screenshot: details.hasScreenshot === true,
  };
  if (SENTRY_EVENT_ID.test(details.feedbackId)) properties.feedback_id = details.feedbackId;
  const errorId = details.errorEventId?.toLowerCase();
  if (errorId !== undefined && (SENTRY_EVENT_ID.test(errorId) || POSTHOG_UUID.test(errorId))) {
    properties.$exception_event_id = errorId;
  }
  await capture(token, "feedback_report", properties);
}
