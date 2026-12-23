import type { ReactNode } from "react";
import type { InputProps } from "./parts";

export interface DateInputProps extends InputProps<string | null> {
  /** A day, as "2026-11-10". */
  value: string | null;
  /** `null` when the person takes the date away, which `clears` allows. */
  onChange: (value: string | null) => void;
  /** The first and the last day that can be picked. */
  min?: string;
  max?: string;
  /** The date can be taken away again. */
  clears?: boolean;
  placeholder?: string;
  size?: "sm" | "md";
}

/** A day, picked in a month. */
export declare function DateInput(props: DateInputProps): ReactNode;
