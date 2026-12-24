export type TelemetryProperties = Record<string, string | number | boolean | null>;

/** The deliberately tiny common surface used by the native and web clients. */
export interface AnalyticsClient {
  ready(): Promise<void>;
  capture(name: string, properties?: TelemetryProperties): void;
  /** Web exception reference, when the SDK can send one. Carries Sentry's id for the same error while both run. */
  captureException?(error: unknown, sentryEventId?: string): string | undefined;
  screen(name: string): void;
  /** Properties sent with every event from here on. */
  register(properties: TelemetryProperties): void;
  identify(userId: string): void;
  reset(): void;
  /** Forget an account a past visit left behind. A browser that has none keeps the anonymous id it is counted by. */
  forgetAccount(): void;
  getSessionId(): string;
  /** Settings → Feedback: stop or resume sending anything at all. */
  setCapturing(enabled: boolean): void;
  /** Stop a session recording in progress. A no-op where there is none. */
  stopRecording(): void;
}
