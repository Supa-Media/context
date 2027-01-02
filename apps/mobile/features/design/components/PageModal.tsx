import type { ReactNode } from "react";
import { Modal } from "react-native";
import { ArrivingPage, STILL_MODAL } from "./ArrivingPage";

/**
 * A whole page over the app, for a task with its own way through. It is a page
 * with Close, so it fades in where it is, rising a little, and simply appears
 * with reduced motion (`ArrivingPage`; UI guide, section 6). The page inside
 * draws its own ground, bar and safe edges
 * (`features/flow/Flow`).
 */
export function PageModal({ name, onRequestClose, children }: { /** What a screen reader calls the page. */ name: string; onRequestClose: () => void; children: ReactNode }) {
  return (
    <Modal aria-label={name} visible {...STILL_MODAL} onRequestClose={onRequestClose}>
      <ArrivingPage>{children}</ArrivingPage>
    </Modal>
  );
}
