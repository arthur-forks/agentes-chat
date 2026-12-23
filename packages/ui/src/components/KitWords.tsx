import { createContext, type ReactNode, useContext } from "react";

/**
 * The few words the kit's own frames say (a close button's name, a ⋯'s, an ⓘ's, the line a dirty dialog shows before
 * it closes, a resize handle's hint), in the person's language. The app sets them once at its root; a test or a screen
 * without them reads English.
 */
export interface KitWordsValue {
  close: string;
  more: string;
  discardChanges: string;
  discard: string;
  keepEditing: string;
  /** An ⓘ's name beside a label: "About Time zone" (English when an app gives none). */
  about?: (label: string) => string;
  /** A resize handle's tooltip (`ResizeHandle`), how to drag it and put it back (English when an app gives none). */
  resizeHint?: string;
  /** A table's own words (`Table`): English when an app gives none. */
  table?: TableWords;
}

/** What a `Table` says by itself: everything else on it is its columns' and its rows'. */
export interface TableWords {
  /** On a narrow screen, in place of the headings: the column the rows are sorted by, and in which order. */
  sortBy: string;
  order: string;
  ascending: string;
  descending: string;
  /** At a card's foot: how many of the row's columns it leaves for the row's own page ("3 more inside"). */
  inside: (count: number) => string;
  /** Under the rows: draws the next ones. */
  more: string;
  /** A row's box, by the row's name ("Select Ana Souza"), and the one over them all. */
  pick: (name: string) => string;
  pickAll: string;
  /** The selection bar's count ("3 selected") and the button that ends the selection. */
  picked: (count: number) => string;
  clear: string;
}

/** The resize handle's hint where an app's words leave it out. */
export const ENGLISH_RESIZE_HINT = "Drag to resize · double-click to reset";

/** A table's words where an app's leave them out. */
export const ENGLISH_TABLE_WORDS: TableWords = {
  sortBy: "Sort by",
  order: "Order",
  ascending: "Ascending",
  descending: "Descending",
  inside: (count) => `${count} more inside`,
  more: "Show more",
  pick: (name) => `Select ${name}`,
  pickAll: "Select all",
  picked: (count) => `${count} selected`,
  clear: "Clear selection",
};

const ENGLISH: KitWordsValue = {
  close: "Close",
  more: "More options",
  discardChanges: "Discard changes?",
  discard: "Discard",
  keepEditing: "Keep editing",
  about: (label) => `About ${label}`,
  resizeHint: ENGLISH_RESIZE_HINT,
  table: ENGLISH_TABLE_WORDS,
};

const KitWordsContext = createContext<KitWordsValue>(ENGLISH);

export function KitWords({ value, children }: { value: KitWordsValue; children: ReactNode }) {
  return <KitWordsContext.Provider value={value}>{children}</KitWordsContext.Provider>;
}

export const useKitWords = () => useContext(KitWordsContext);
