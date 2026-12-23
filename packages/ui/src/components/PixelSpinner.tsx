import { useMemo } from "react";
import { bodyTones } from "../agent/engine.js";
import type { AgentColor } from "./AgentLook";
import { PixelOrbit, type PixelSpinnerSize } from "./PixelOrbit";

export interface PixelSpinnerProps {
  /** 14 (chips, rows), 16 (buttons), 24, 32. */
  size?: PixelSpinnerSize;
  /** The agent's color when the work is an agent's; neutral ink otherwise. */
  color?: AgentColor;
  /** Accessible name; without it the spinner is `aria-hidden`. */
  label?: string;
  className?: string;
}

/** The pixel orbit (`PixelOrbit`), in an agent's own `bodyTones` when the work is that agent's. */
export function PixelSpinner({ color, ...rest }: PixelSpinnerProps) {
  const tones = useMemo(() => (color ? bodyTones(color) : undefined), [color]);
  return <PixelOrbit tones={tones} color={color} {...rest} />;
}
