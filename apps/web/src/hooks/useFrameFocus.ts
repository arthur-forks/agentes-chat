import { onScreenKeyboard, typingInField } from "@agenteschat/ui";
import { type RefObject, useCallback, useEffect, useRef } from "react";

/** How long a browser counts a press as the person's, at most. */
const PRESS_MS = 5000;
/** How often a page may take the focus from a field before it is taken for one that listens. */
const STEALS = 3;
const NEVER = Number.NEGATIVE_INFINITY;

/**
 * Tells a person's press inside a frame whose code isn't to be trusted from the frame taking the focus by itself. Either is
 * seen from here only as the window losing the focus to it. What it took from a field goes back there: the frame would
 * read what the person goes on typing. `onSteal`: it did so `STEALS` times.
 *
 * Answers whether the person's last press, as far as a browser counts it, was in the frame.
 */
export function useFrameFocus(
  iframe: RefObject<HTMLIFrameElement | null>,
  on: { press: () => void; steal: () => void },
): () => boolean {
  const now = useRef(on);
  now.current = on;
  /** The person's last press out here, which the browser counts for the frame too, and when the pointer went over the frame. */
  const last = useRef({ outside: NEVER, over: NEVER });

  const pressedInside = useCallback(() => {
    if (!(navigator.userActivation?.isActive ?? true)) return false;
    const { outside, over } = last.current;
    // A finger never goes over the frame before it presses.
    return onScreenKeyboard() || over > outside || performance.now() - outside >= PRESS_MS;
  }, []);

  useEffect(() => {
    let field: HTMLElement | null = null;
    let steals = 0;
    let back: ReturnType<typeof setTimeout> | undefined;
    const onFocus = ({ target }: FocusEvent) => {
      if (target !== iframe.current) field = typingInField(target) ? (target as HTMLElement) : null;
    };
    const onInput = (event: Event) => {
      // Tab is how the keyboard walks into the frame.
      last.current.outside = event instanceof KeyboardEvent && event.key === "Tab" ? NEVER : performance.now();
    };
    const onOver = ({ target }: PointerEvent) => {
      last.current.over = target === iframe.current ? performance.now() : NEVER;
    };
    const onBlur = () => {
      const frame = iframe.current;
      if (!frame || document.activeElement !== frame) return;
      if (pressedInside()) return now.current.press();
      if (!field?.isConnected) return;
      // Once the window is done losing it: given back at once, the field looks focused and the keys still go to the frame.
      const taken = field;
      back = setTimeout(() => taken.focus());
      if (++steals < STEALS) return;
      steals = 0;
      now.current.steal();
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerover", onOver, true);
    window.addEventListener("pointerdown", onInput, true);
    window.addEventListener("keydown", onInput, true);
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(back);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("pointerover", onOver, true);
      window.removeEventListener("pointerdown", onInput, true);
      window.removeEventListener("keydown", onInput, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [iframe, pressedInside]);
  return pressedInside;
}
