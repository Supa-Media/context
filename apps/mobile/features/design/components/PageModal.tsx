import type { ReactNode } from "react";
import { Modal } from "react-native";
import { useReducedMotion } from "../useReducedMotion";

/**
 * A whole page over the app, for a task with its own way through: it rises on
 * a phone, fades in on a computer, and simply appears with reduced motion. The
 * page inside draws its own ground, bar and safe edges (`features/flow/Flow`).
 */
export function PageModal({ name, touch, onRequestClose, children }: { /** What a screen reader calls the page. */ name: string; touch: boolean; onRequestClose: () => void; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <Modal aria-label={name} visible animationType={reduced ? "none" : touch ? "slide" : "fade"} onRequestClose={onRequestClose}>
      {children}
    </Modal>
  );
}
