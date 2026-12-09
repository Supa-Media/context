/**
 * The Desktop | Mobile switch in a mock's header, and the device the frame is
 * drawn on (`device.ts` decides the numbers; this applies them).
 *
 * The frame sits in a `screen` box laid out at the device's own size (1440 by
 * 900, or 390 by 844 inside a phone's bezel) and scaled to the space it has.
 * Switching devices restyles that box and nothing else: the frame is never
 * moved or reloaded, so whatever the reader had clicked to is still there, and
 * the mock lays itself out again at the new width, as a page does when a
 * window is resized.
 */

import { BEZEL, DEVICES, fullLayout, inlineLayout, inlinePhoneWidth, initialMode, type DeviceLayout, type MockDevice, type MockMode } from "./device";

/** The device each mock was last switched to, by its source, so a redraw (a keystroke elsewhere) keeps it. */
const chosen = new Map<string, MockDevice>();
const CHOSEN_MAX = 200;

function remember(key: string, device: MockDevice): void {
  if (chosen.size >= CHOSEN_MAX && !chosen.has(key)) {
    const oldest = chosen.keys().next().value;
    if (oldest !== undefined) chosen.delete(oldest);
  }
  chosen.set(key, device);
}

/** Forget every switch (tests: each starts from the fence's own device). */
export function forgetDeviceChoices(): void {
  chosen.clear();
}

/** The width a mock is laid out against before it is on screen: the note's reading column, near enough. */
const GUESS_WIDTH = 720;

function capHeight(): number {
  return typeof window === "undefined" ? 900 : Math.max(240, Math.floor(window.innerHeight * 0.8));
}

/** The page height a mock reserves in the note before it is measured. */
export function reservedDeviceHeight(mode: MockMode): number {
  return mode === "plain" ? 0 : inlineLayout(mode, GUESS_WIDTH, capHeight()).stageHeight;
}

export class DeviceStage {
  /** In the header, before Comment: Desktop | Mobile. Null for a `plain` mock, which has no device. */
  readonly toggle: HTMLElement | null;
  /** The frame's box: the device's viewport, scaled. */
  readonly screen: HTMLElement;
  /** The phone's bezel, drawn behind the screen on Mobile. */
  readonly phone: HTMLElement;
  private current: MockMode;
  private last: DeviceLayout | null = null;

  constructor(
    private readonly key: string,
    device: MockDevice | null,
    fixedHeight: number | undefined,
    /** Told after the device changes, once the screen is laid out again. */
    private readonly onSwitch: (mode: MockMode) => void,
  ) {
    const first = initialMode(device, fixedHeight, typeof window === "undefined" ? undefined : window.innerWidth);
    this.current = first === "plain" ? first : (chosen.get(key) ?? first);
    this.screen = document.createElement("div");
    this.screen.className = "cm-lp-mock-screen";
    this.phone = document.createElement("div");
    this.phone.className = "cm-lp-mock-phone";
    this.phone.setAttribute("aria-hidden", "true");
    this.toggle = this.current === "plain" ? null : this.buildToggle();
  }

  get mode(): MockMode {
    return this.current;
  }

  /** The last layout applied, or null before the first (and always for `plain`). */
  get layoutNow(): DeviceLayout | null {
    return this.last;
  }

  /** Switch to `device`: the screen is laid out again by the caller (`onSwitch`); the frame stays. */
  setDevice(device: MockDevice): void {
    if (this.current === "plain" || this.current === device) return;
    this.current = device;
    remember(this.key, device);
    this.drawToggle();
    this.onSwitch(device);
  }

  /**
   * Lay the screen out in `body` (inline: the note's column; `full`: the full-screen stage) and the pins' overlay
   * over exactly the scaled viewport. `exact` keeps Desktop at 1440 by 900 while pinning.
   */
  apply(body: HTMLElement, overlay: HTMLElement | null, full: boolean, exact: boolean): void {
    body.dataset.device = this.current;
    // Inline, a phone's box hugs the phone (and its header), centred in the column; full screen it is the window.
    const box = body.closest<HTMLElement>(".cm-lp-mock");
    const hug = !full && this.current === "mobile";
    box?.classList.toggle("is-phone-inline", hug);
    if (!hug) body.style.width = "";
    if (this.current === "plain") {
      this.last = null;
      this.phone.remove();
      Object.assign(this.screen.style, { position: "", left: "", top: "", width: "", height: "", transform: "", transformOrigin: "" });
      if (overlay !== null) Object.assign(overlay.style, { left: "", top: "", width: "", height: "", right: "", bottom: "" });
      return;
    }
    const rect = body.getBoundingClientRect();
    let width = rect.width > 0 ? rect.width : GUESS_WIDTH;
    if (hug) {
      // The room is the column the box sits in, not the box, which is as wide as the phone it holds.
      const column = box?.parentElement?.getBoundingClientRect().width ?? 0;
      width = inlinePhoneWidth(column > 0 ? column : width, capHeight());
      body.style.width = `${width}px`;
    }
    const layout = full ? fullLayout(this.current, width, rect.height > 0 ? rect.height : capHeight(), exact) : inlineLayout(this.current, width, capHeight());
    this.last = layout;
    if (!full) body.style.height = `${layout.stageHeight}px`;
    Object.assign(this.screen.style, {
      position: "absolute",
      left: `${layout.left}px`,
      top: `${layout.top}px`,
      width: `${layout.width}px`,
      height: `${layout.height}px`,
      transform: `scale(${layout.scale})`,
      transformOrigin: "0 0",
    });
    if (this.current === "mobile") {
      const s = layout.scale;
      Object.assign(this.phone.style, {
        left: `${layout.left - BEZEL * s}px`,
        top: `${layout.top - BEZEL * s}px`,
        width: `${(layout.width + BEZEL * 2) * s}px`,
        height: `${(layout.height + BEZEL * 2) * s}px`,
        borderRadius: `${56 * s}px`,
      });
      this.screen.style.borderRadius = `${44}px`;
      // Only around a running frame: a stopped mock's card has no phone behind it.
      if (this.screen.parentElement === body && this.phone.parentElement !== body) body.prepend(this.phone);
      else if (this.screen.parentElement !== body) this.phone.remove();
    } else {
      this.screen.style.borderRadius = "";
      this.phone.remove();
    }
    if (overlay !== null) {
      Object.assign(overlay.style, {
        left: `${layout.left}px`,
        top: `${layout.top}px`,
        width: `${layout.width * layout.scale}px`,
        height: `${layout.height * layout.scale}px`,
        right: "auto",
        bottom: "auto",
      });
    }
  }

  private buildToggle(): HTMLElement {
    const group = document.createElement("div");
    group.className = "cm-lp-mock-devices";
    group.setAttribute("role", "tablist");
    group.setAttribute("aria-label", "Device");
    for (const device of ["desktop", "mobile"] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cm-lp-mock-device";
      button.dataset.device = device;
      button.setAttribute("role", "tab");
      button.textContent = DEVICES[device].label;
      button.title = `${DEVICES[device].label}, ${DEVICES[device].width} by ${DEVICES[device].height}`;
      // Pressing it must not take the editor's selection, or the caret lands on the fence and reveals its source.
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.setDevice(device);
      });
      group.append(button);
    }
    this.drawToggleOn(group);
    return group;
  }

  private drawToggle(): void {
    if (this.toggle !== null) this.drawToggleOn(this.toggle);
  }

  private drawToggleOn(group: HTMLElement): void {
    for (const button of group.querySelectorAll<HTMLButtonElement>(".cm-lp-mock-device")) {
      const on = button.dataset.device === this.current;
      button.classList.toggle("is-selected", on);
      button.setAttribute("aria-selected", String(on));
    }
  }
}
