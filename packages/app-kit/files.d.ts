import type { ReactNode } from "react";

/**
 * One of the app's files as a page shows it: what `ctx.files.show(path)` answers in a tool. `ref` is for the person
 * looking and ends within the hour: a Watch brings a new one by itself, so never keep it.
 */
export interface ShownFile {
  ref: string | null;
  name: string;
  type: string;
  size: number | null;
  width?: number;
  height?: number;
}

/** A file the person added, as it is now among the app's. Hand its `path` to a tool. */
export interface AddedFile {
  path: string;
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
}

export interface ImageProps {
  /** Null for one that isn't there. */
  file: ShownFile | null;
  /** What it shows, read aloud. Left out, its name is. */
  label?: string;
  /**
   * A small square, a picture beside words, or one as wide as its place.
   * @default "md"
   */
  size?: "sm" | "md" | "lg";
  /** For the outer box's size and margin alone. */
  className?: string;
}
/**
 * A picture, in its own proportions: JPEG, PNG or WebP. Pressed, it opens whole in the product's viewer. Any other file
 * shows its kind in place of a picture.
 */
export declare function Image(props: ImageProps): ReactNode;

export interface FileProps {
  /** Null for one that isn't there. */
  file: ShownFile | null;
  /** Under its name, in place of its kind and its size. */
  meta?: ReactNode;
  /** The app's own buttons for it, before the kit's. */
  actions?: ReactNode;
  /** For the outer box's size and margin alone. */
  className?: string;
}
/**
 * A file's row, with "Download", and "Open" for what the product's viewer shows: pictures, videos, sounds and PDFs. For
 * several, one under another in a `List`.
 */
export declare function File(props: FileProps): ReactNode;

export interface FilePickerProps {
  /** The folder of the app's they go to: what `ctx.files.folder("cases/42/")` answers in a tool. Null until it is known. */
  to: string | null;
  /**
   * How many at a time, up to 10.
   * @default 10
   */
  max?: number;
  /** The button's words. Left out, "Choose files" in the viewer's language. */
  title?: string;
  disabled?: boolean;
  /** The files are the app's now: hand their paths to a tool, which keeps what they are for. */
  onAdd: (files: AddedFile[]) => void;
  /** For the outer box's size and margin alone. */
  className?: string;
}
/**
 * Takes files from the person: chosen, dropped on it, or pasted on the page, a screenshot too. The product shows what
 * they chose and sends it, each up to 256 MB. Locked while the app is Paused.
 */
export declare function FilePicker(props: FilePickerProps): ReactNode;
