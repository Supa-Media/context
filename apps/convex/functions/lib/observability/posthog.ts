/** Best-effort, opt-in Convex error telemetry. Never send report content or identities. */
export async function captureFeedbackDeliveryFailure(): Promise<void> {
  const token = process.env.POSTHOG_PROJECT_TOKEN;
  if (process.env.POSTHOG_ERRORS_ENABLED !== "true" || !token || !/^phc_[A-Za-z0-9]+$/.test(token)) return;
  try {
    await fetch("https://us.i.posthog.com/capture/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: token,
        event: "$exception",
        distinct_id: "context-convex",
        properties: {
          $exception_list: [{ type: "Error", value: "[redacted]" }],
          $exception_source: "convex-feedback-delivery",
        },
      }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // A telemetry outage must not change the feedback result or its retry behavior.
  }
}
