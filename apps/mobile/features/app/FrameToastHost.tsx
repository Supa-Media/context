import { ToastHost, type ToastSpec } from "../design/components/Toast";
import { useFrame } from "./AppFrame";

/**
 * The toasts, clear of the phone's toolbar.
 *
 * On a phone the page runs under the floating bar at the bottom of the glass
 * (`FrameApi.contentInsets`), so a line drawn at the page's foot was drawn
 * behind it, Undo and all. A pointer layout's page already ends above its
 * status bar, and there the inset is zero.
 */
export function FrameToastHost({ toasts, onDismiss }: { toasts: readonly ToastSpec[]; onDismiss: (id: string) => void }) {
  const frame = useFrame();
  return <ToastHost toasts={toasts} onDismiss={onDismiss} bottomInset={frame.contentInsets.bottom} strip={frame.density === "compact"} />;
}
