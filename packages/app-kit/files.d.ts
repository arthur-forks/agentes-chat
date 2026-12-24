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

export interface SoundProps {
  /** Null for one that isn't there. */
  file: ShownFile | null;
  /** What it is, read aloud: "Ana's message". Left out, its name is. */
  label?: string;
  /** For the outer box's size and margin alone. */
  className?: string;
}
/**
 * Plays a recording in its place on the page: play, pause, where it is and how long it takes. The product plays it, one
 * at a time with everything else that sounds there. One that this browser or phone can't play offers "Download", and a
 * file that is no sound is shown as a `File`.
 */
export declare function Sound(props: SoundProps): ReactNode;

/** A recording the person made and kept, as it is now among the app's files. */
export interface RecordedFile extends AddedFile {
  /** How long it is, as counted while they recorded: "4.2". */
  seconds: number;
}

export interface RecorderProps {
  /** The folder of the app's it goes to: what `ctx.files.folder("cases/42/")` answers in a tool. Null until it is known. */
  to: string | null;
  /** The button's words. Left out, "Record audio" in the viewer's language. */
  title?: string;
  disabled?: boolean;
  /**
   * The recording is the app's now: hand its path to a tool, which keeps what it is for. It is called again for a second
   * one where a phone couldn't make one file of what was said.
   */
  onAdd: (file: RecordedFile) => void;
  /** For the outer box's size and margin alone. */
  className?: string;
}
/**
 * Lets the person record what they say, up to 5 minutes. The product asks for the microphone, records, and lets them
 * listen before they keep it: the page never hears the microphone. What comes is as the browser or the phone makes it:
 * `.m4a`, `.ogg` or `.webm`. Locked while the app is Paused.
 */
export declare function Recorder(props: RecorderProps): ReactNode;
