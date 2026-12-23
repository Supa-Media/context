import { Component, type ErrorInfo, type ReactNode } from "react";

import { reportError } from "../observability/client";

/**
 * Around something the screen can do without: the parts of the console that only fetch a mark or keep a setting in
 * step. If one throws (Convex's `useQuery` re-throws a failed query during render), it is reported and draws nothing,
 * and the screen it sits beside stays up. `ErrorBoundary` is for the screen itself.
 */
export class QuietBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError(error, { componentStack: info.componentStack, mechanism: "react.quiet_boundary" });
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
