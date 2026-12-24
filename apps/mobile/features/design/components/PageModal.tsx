import type { ReactNode } from "react";
import { Modal } from "react-native";
import { useReducedMotion } from "../useReducedMotion";
import { ArrivingPage, modalMotion } from "./ArrivingPage";

/**
 * A whole page over the app, for a task with its own way through. It is a page
 * with Close, so it fades in where it is, rising a little, and simply appears
 * with reduced motion (`ArrivingPage`; UI guide, section 6). On iOS and Android
 * the platform still moves it: up from the bottom on a phone, a fade on a wide
 * screen. The page inside draws its own ground, bar and safe edges
 * (`features/flow/Flow`).
 */
export function PageModal({ name, touch, onRequestClose, children }: { /** What a screen reader calls the page. */ name: string; touch: boolean; onRequestClose: () => void; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <Modal aria-label={name} visible {...modalMotion(touch ? "slide" : "fade", reduced)} onRequestClose={onRequestClose}>
      <ArrivingPage>{children}</ArrivingPage>
    </Modal>
  );
}
