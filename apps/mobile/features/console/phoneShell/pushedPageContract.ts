import type { ReactNode } from "react";

/** What both halves of `PushedPage` take. */
export interface PushedPageProps {
  /** The page on top, or `null` with nothing pushed. It is kept while it leaves. */
  over: ReactNode;
  /** One step back, from a swipe right. When that leads to another page on top, it is drawn in place. */
  onBack: () => void;
  /** What is under it, which stays drawn, where it was scrolled. */
  children: ReactNode;
}
