import { onScreenKeyboard, typingInField } from "@agenteschat/ui";
import { type RefObject, useEffect, useRef } from "react";

/** How long a browser counts a press as the person's, at most. */
const PRESS_MS = 5000;

/**
 * Tells a person's press inside a frame whose code isn't to be trusted from the frame taking the focus by itself. Either is
 * seen from here only as the window losing the focus to it. What it took from a field goes back there: the frame would
 * read what the person goes on typing.
 */
export function useFrameFocus(iframe: RefObject<HTMLIFrameElement | null>, onPress: () => void) {
  const press = useRef(onPress);
  press.current = onPress;
  useEffect(() => {
    let field: HTMLElement | null = null;
    /** The person's last press out here, which the browser counts for the frame too. */
    let outside = 0;
    const onFocus = ({ target }: FocusEvent) => {
      if (target !== iframe.current) field = typingInField(target) ? (target as HTMLElement) : null;
    };
    const onInput = (event: Event) => {
      // Tab is how the keyboard walks into the frame.
      outside = event instanceof KeyboardEvent && event.key === "Tab" ? 0 : Date.now();
    };
    const onBlur = () => {
      const frame = iframe.current;
      if (!frame || document.activeElement !== frame) return;
      // A finger leaves no pointer over the frame to ask about.
      const elsewhere = Date.now() - outside < PRESS_MS && !onScreenKeyboard() && !frame.matches(":hover");
      if (!elsewhere && (navigator.userActivation?.isActive ?? true)) press.current();
      else if (field?.isConnected) field.focus();
    };
    document.addEventListener("focusin", onFocus);
    window.addEventListener("pointerdown", onInput, true);
    window.addEventListener("keydown", onInput, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("pointerdown", onInput, true);
      window.removeEventListener("keydown", onInput, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [iframe]);
}
