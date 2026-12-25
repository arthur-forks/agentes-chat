import type { ReactNode } from "react";
import type { InputProps } from "./parts";

export interface PersonProps {
  /** The person's id, as `ctx.viewer` and `ctx.workspace.people()` have it. */
  id: string;
  /**
   * Beside a line of words, or by themselves at the head of something.
   * @default "sm"
   */
  size?: "sm" | "md";
  /**
   * Whether a press opens their conversation in the product. False inside what is pressed itself, such as the first cell
   * of a `Table` whose rows open.
   * @default true
   */
  opens?: boolean;
  /** For the outer box's size and margin alone. */
  className?: string;
}
/**
 * A person the app is open to, by their photo and name. Anyone else reads "Someone", and the page isn't told who they
 * are.
 */
export declare function Person(props: PersonProps): ReactNode;

export interface ThingProps {
  /** A page of the wiki is `"wiki"`. */
  kind: "channel" | "file" | "wiki" | "task";
  /** Its id, as the app read it in one of its places. */
  id: string;
  /**
   * Whether a press opens it in the product, with the viewer's own access. False inside what is pressed itself, such as
   * the first cell of a `Table` whose rows open.
   * @default true
   */
  opens?: boolean;
  /** For the outer box's size and margin alone. */
  className?: string;
}
/**
 * A thing of the workspace, by its name: only one that the app may read, in its own places or through the view that the
 * viewer lent it. Any other reads "A channel", "A file", "A wiki page" or "A task", and the page isn't told why.
 */
export declare function Thing(props: ThingProps): ReactNode;

export interface PersonPickerProps extends Omit<InputProps<string>, "value"> {
  /** The id of who is picked. */
  value: string | null;
  placeholder?: string;
  size?: "sm" | "md";
}
/** Picks one of the people the app is open to, by any part of their name. */
export declare function PersonPicker(props: PersonPickerProps): ReactNode;
