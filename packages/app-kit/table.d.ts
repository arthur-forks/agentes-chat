import type { ReactNode } from "react";

/** Which column the rows are in the order of. */
export interface TableSort {
  /** The column's `id`. */
  by: string;
  order: "asc" | "desc";
}

export interface TableColumn<Row> {
  id: string;
  /** Its heading, and its name beside the value on a card. */
  title: string;
  /** What the column means, behind an ⓘ. */
  hint?: string;
  /**
   * How much of the table it asks for: a number, some words, or a name or a sentence.
   * @default "regular"
   */
  width?: "narrow" | "regular" | "wide";
  /** `end` for amounts and counts. */
  align?: "start" | "end";
  /** Its heading orders the rows, first this way. */
  sorts?: "asc" | "desc";
  cell: (row: Row) => ReactNode;
}

export interface TableSelection<Row> {
  /** The picked rows' ids. */
  value: readonly string[];
  onChange: (value: string[]) => void;
  /** A row's name, read aloud on its box. */
  nameOf: (row: Row) => string;
  /** What can be done with the picked rows: small buttons, on the bar at the foot. */
  actions: (rows: readonly Row[]) => ReactNode;
}

export interface TableProps<Row> {
  className?: string;
  label: string;
  /** The most telling first. On a narrow page a row is a card: the first is its title, and three more show. */
  columns: readonly TableColumn<Row>[];
  /** In the order they show. The table orders nothing: it asks, through `onSort`. */
  rows: readonly Row[];
  rowId: (row: Row) => string;
  sort?: TableSort;
  onSort?: (sort: TableSort) => void;
  /** A press on a row. */
  onOpen?: (row: Row) => void;
  selection?: TableSelection<Row>;
  /** In place of the table when it has no rows: an `Empty`. */
  empty?: ReactNode;
  /** There are more rows than `rows` holds, and `onMore` asks for the next. */
  more?: boolean;
  onMore?: () => void;
  /** The next rows are on their way. */
  loading?: boolean;
}

/** Records in columns. Draws 100 rows, then "Show more". */
export declare function Table<Row>(props: TableProps<Row>): ReactNode;
