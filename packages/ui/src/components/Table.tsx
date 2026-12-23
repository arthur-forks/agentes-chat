import { type CSSProperties, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cx } from "../cx";
import { useScrollSides } from "../hooks/useScrollSides";
import { Icon } from "../icons/Icon";
import { BulkBar } from "./BulkBar";
import { Button } from "./Button";
import { Checkbox } from "./Checkbox";
import { InfoHint } from "./InfoHint";
import { ENGLISH_TABLE_WORDS, useKitWords } from "./KitWords";
import { Menu, MenuRadioGroup } from "./Menu";

/** Which column the rows are in the order of. */
export interface TableSort<By extends string = string> {
  /** The column's id. */
  by: By;
  desc: boolean;
}

interface Column<Row> {
  /** Its heading, and its name beside the value on a card. */
  title: string;
  /** What the column means (plain sentences), behind an ⓘ after its heading. */
  hint?: { name: string; text: ReactNode };
  /**
   * How much of the table it asks for: `narrow` a number or a few faces, `regular` some words, `wide` a name or a
   * sentence. Long words wrap in it, and no column is ever thinner than the longest word it can't break.
   */
  width?: "narrow" | "regular" | "wide";
  /** `end` for amounts and counts, so their digits line up. Each stays on one line. */
  align?: "start" | "end";
  /** In a table whose rows open, the first column's holds no control of its own: it is the button that opens the row. */
  cell: (row: Row) => ReactNode;
}

/** A column. `sorts`: its heading orders the rows, first this way (`asc` for a name, `desc` for an amount). */
export type TableColumn<Row, By extends string = string> = Column<Row> &
  ({ id: By; sorts: "asc" | "desc" } | { id: string; sorts?: undefined });

export interface TableSelection<Row> {
  /** The picked rows' ids. */
  picked: ReadonlySet<string>;
  /** Only ids of rows the table still has. */
  onPick: (picked: ReadonlySet<string>) => void;
  /** A row's name, for its box ("Select Ana Souza"). */
  nameOf: (row: Row) => string;
  /** What can be done with the picked rows (small buttons), on the bar: the rows it counts, never one that is gone. */
  actions: (rows: readonly Row[]) => ReactNode;
  /** Where the bar floats (`BulkBar`): a work area's own box; the page's body by default. */
  container?: Element | null;
}

export interface TableProps<Row, By extends string = string> {
  /** Its name, read aloud. */
  label: string;
  /** The most telling ones first: a card shows the first as its title and the next three. */
  columns: readonly TableColumn<Row, By>[];
  /** In the order they show: the table orders nothing itself, it asks (`onSort`), and starts again at the first rows. */
  rows: readonly Row[];
  rowId: (row: Row) => string;
  sort?: TableSort<By>;
  onSort?: (sort: TableSort<By>) => void;
  /** A press on a row, or on its first cell by the keys. */
  onOpen?: (row: Row) => void;
  selection?: TableSelection<Row>;
  /** In place of the table when it has no rows (an `EmptyState`). Never while they load: that is a skeleton's place. */
  empty?: ReactNode;
  /** There are more rows than `rows` holds: `onMore` asks for the next ones, `moreLoading` while they come. */
  more?: boolean;
  onMore?: () => void;
  moreLoading?: boolean;
  /** On its outer box, for its size and place. */
  className?: string;
}

/** How many rows are drawn at first, and how many more each "Show more" draws. */
const STEP = 100;
/** How many columns a card shows under its title, its row's first column. */
const CARD_FACTS = 3;
/** What each width takes of the room left once every column has its least (`.ac-table__cell[data-width]`). */
const SHARE = { narrow: 1, regular: 2, wide: 4 } as const;

/** What a press on a row belongs to when it is not the row's own. */
const CONTROL = "a, button, input, select, textarea, label, [role=button], .ac-table__pick";

/** Whether a press on a row opens it: on its first cell's button or its plain words, never on a control in a cell. */
function opensRow(e: MouseEvent<HTMLTableRowElement>) {
  const { target, currentTarget } = e;
  // A menu or a dialog opened from a cell sits elsewhere on the page, but its presses still come here.
  if (!(target instanceof Element) || !currentTarget.contains(target)) return false;
  const control = target.closest(CONTROL);
  if (control && currentTarget.contains(control)) return control.classList.contains("ac-table__open");
  // The end of a drag that picked some of its words.
  return !document.getSelection()?.toString();
}

/**
 * The columns a row's card leaves for what the row opens: past the title and three more. The one the rows are sorted
 * by always shows, in the third's place when it is further on. A row that opens nothing leaves none.
 */
function leftInside(columns: readonly { id: string }[], opens: boolean, sortedBy?: string) {
  if (!opens) return new Set<string>();
  const ids = columns.slice(1).map((c) => c.id);
  const kept = ids.slice(0, CARD_FACTS);
  if (sortedBy && ids.indexOf(sortedBy) >= CARD_FACTS) kept[CARD_FACTS - 1] = sortedBy;
  return new Set(ids.filter((id) => !kept.includes(id)));
}

const useTableWords = () => useKitWords().table ?? ENGLISH_TABLE_WORDS;

/**
 * Records in columns: headings that sort, rows that open, boxes that pick rows for the bar at the foot, and what it
 * says with none. Its box decides its shape, not the window: from 560 wide a table, whose columns share the room by
 * their `width` and scroll sideways once each is at its least; under it one card a row, with the first column as its
 * title, three more by name and "N more inside", and a menu in place of the headings. Its words are `KitWords`'.
 */
export function Table<Row, By extends string = string>({
  label,
  columns,
  rows,
  rowId,
  sort,
  onSort,
  onOpen,
  selection,
  empty,
  more = false,
  onMore,
  moreLoading,
  className,
}: TableProps<Row, By>) {
  const words = useTableWords();
  const [room, setRoom] = useState(STEP);
  const scroller = useRef<HTMLDivElement>(null);
  const sides = useScrollSides(scroller);
  const drawn = rows.slice(0, room);
  const inside = leftInside(columns, Boolean(onOpen), sort?.by);

  /** The first row the last "Show more" brings, until it is here. */
  const firstNew = useRef<number | undefined>(undefined);
  const sortBy =
    onSort &&
    ((next: TableSort<By>) => {
      firstNew.current = undefined;
      setRoom(STEP);
      onSort(next);
    });
  const showMore = () => {
    firstNew.current = drawn.length;
    setRoom(drawn.length + STEP);
    if (more && rows.length < drawn.length + STEP) onMore?.();
  };

  // "Show more" goes away with the last rows, and is off while the next ones come: the keys go on from the first new row.
  useEffect(() => {
    if (firstNew.current === undefined || drawn.length <= firstNew.current) return;
    const row = scroller.current?.querySelectorAll("tbody > tr")[firstNew.current];
    firstNew.current = undefined;
    if (document.activeElement && document.activeElement !== document.body) return;
    row?.querySelector<HTMLElement>("button, a, input")?.focus({ preventScroll: true });
  }, [drawn.length]);

  // A row that is gone (closed, filtered out) stays picked nowhere: not in the count, nor in what the caller holds next.
  const pickedRows = selection ? rows.filter((row) => selection.picked.has(rowId(row))) : [];
  const picked = new Set(pickedRows.map(rowId));
  const pickedHere = drawn.filter((row) => picked.has(rowId(row))).length;
  const pick = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    selection?.onPick(next);
  };
  /** The rows on screen, never one nobody has seen. */
  const pickAll = selection && (
    <Checkbox
      checked={pickedHere === 0 ? false : pickedHere === drawn.length ? true : "indeterminate"}
      disabled={drawn.length === 0}
      onCheckedChange={(on) => selection.onPick(on ? new Set([...picked, ...drawn.map(rowId)]) : new Set())}
      aria-label={words.pickAll}
    />
  );
  const tracks = columns.map((c) => `minmax(min-content, ${SHARE[c.width ?? "regular"]}fr)`);
  const look = (c: Column<Row>) => ({
    className: "ac-table__cell",
    "data-width": c.width ?? "regular",
    "data-align": c.align,
  });

  return (
    <div className={cx("ac-table", selection && "ac-bulkbar-room", className)}>
      {rows.length > 0 && (selection || sortBy) && (
        <div className="ac-table__tools">
          {pickAll}
          {sortBy && <SortMenu columns={columns} sort={sort} onSort={sortBy} />}
        </div>
      )}
      <div className="ac-table__frame">
        {/* A stop for the keys while it scrolls sideways, so the arrows reach its far columns. */}
        <div
          ref={scroller}
          className="ac-table__scroll"
          data-more={sides}
          hidden={rows.length === 0 && empty !== undefined}
          {...(sides && { role: "region", "aria-label": label, tabIndex: 0 })}
        >
          <table
            {...ROLE.table}
            className="ac-table__grid"
            aria-label={label}
            style={
              { "--table-tracks": [selection && "max-content", ...tracks].filter(Boolean).join(" ") } as CSSProperties
            }
          >
            <thead {...ROLE.group}>
              <tr {...ROLE.row}>
                {pickAll && (
                  <th {...ROLE.head} scope="col" className="ac-table__cell ac-table__pick">
                    {pickAll}
                  </th>
                )}
                {columns.map((c) => (
                  <Heading key={c.id} column={c} look={look(c)} sort={sort} onSort={sortBy} />
                ))}
              </tr>
            </thead>
            <tbody {...ROLE.group}>
              {drawn.map((row, i) => {
                const id = rowId(row);
                return (
                  <tr
                    key={id}
                    {...ROLE.row}
                    data-opens={onOpen ? "" : undefined}
                    data-picked={picked.has(id) ? "" : undefined}
                    onClick={
                      onOpen &&
                      ((e) => {
                        if (opensRow(e)) onOpen(row);
                      })
                    }
                  >
                    {selection && (
                      <td {...ROLE.cell} className="ac-table__cell ac-table__pick">
                        <Checkbox
                          checked={picked.has(id)}
                          onCheckedChange={(on) => pick(id, on)}
                          aria-label={words.pick(selection.nameOf(row))}
                        />
                      </td>
                    )}
                    {columns.map((c, at) => (
                      <td
                        key={c.id}
                        {...ROLE.cell}
                        {...look(c)}
                        data-column={c.id}
                        data-title={at === 0 ? "" : undefined}
                        data-inside={inside.has(c.id) ? "" : undefined}
                      >
                        {at > 0 && (
                          // The heading's place on a card; its ⓘ once, on the first one.
                          <span className={cx("ac-table__name", c.hint && i === 0 && "ac-hintline")}>
                            {c.hint && i === 0 ? <span>{c.title}</span> : c.title}
                            {c.hint && i === 0 && <InfoHint name={c.hint.name}>{c.hint.text}</InfoHint>}
                          </span>
                        )}
                        {at === 0 && onOpen ? (
                          <button type="button" className="ac-table__open">
                            {c.cell(row)}
                          </button>
                        ) : (
                          <div className="ac-table__value">{c.cell(row)}</div>
                        )}
                      </td>
                    ))}
                    {inside.size > 0 && (
                      <td {...ROLE.cell} className="ac-table__inside">
                        {words.inside(inside.size)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && empty}
        {(more || rows.length > drawn.length) && (
          <div className="ac-table__more">
            <Button size="sm" loading={moreLoading} onClick={showMore}>
              {words.more}
            </Button>
          </div>
        )}
      </div>
      {selection && picked.size > 0 && (
        <BulkBar
          label={label}
          count={words.picked(picked.size)}
          clear={{ label: words.clear, onClear: () => selection.onPick(new Set()) }}
          container={selection.container}
        >
          {selection.actions(pickedRows)}
        </BulkBar>
      )}
    </div>
  );
}

/**
 * Said out loud: drawn as a grid or as cards, some browsers stop telling a screen reader that a table is one. Spread,
 * as they repeat what the elements already mean.
 */
const ROLE = {
  table: { role: "table" },
  group: { role: "rowgroup" },
  row: { role: "row" },
  head: { role: "columnheader" },
  cell: { role: "cell" },
} as const;

function Heading<Row, By extends string>({
  column: c,
  look,
  sort,
  onSort,
}: {
  column: TableColumn<Row, By>;
  look: { className: string };
  sort?: TableSort<By>;
  onSort?: (sort: TableSort<By>) => void;
}) {
  const on = sort?.by === c.id;
  const name =
    c.sorts && onSort ? (
      <button
        type="button"
        className="ac-table__sort"
        onClick={() => onSort({ by: c.id, desc: on ? !sort.desc : c.sorts === "desc" })}
      >
        <span>{c.title}</span>
        {/* Always there, seen on the column the rows are in the order of, so no heading moves when it changes. */}
        <Icon name={(on ? sort.desc : c.sorts === "desc") ? "chevronDown" : "chevronUp"} size={14} />
      </button>
    ) : (
      <span>{c.title}</span>
    );
  return (
    <th
      {...ROLE.head}
      {...look}
      scope="col"
      aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined}
      data-column={c.id}
    >
      {c.hint ? (
        <span className="ac-hintline">
          {name}
          <InfoHint name={c.hint.name}>{c.hint.text}</InfoHint>
        </span>
      ) : (
        name
      )}
    </th>
  );
}

/** What stands for the headings over the cards: the column the rows are sorted by, and in which order. */
function SortMenu<Row, By extends string>({
  columns,
  sort,
  onSort,
}: {
  columns: readonly TableColumn<Row, By>[];
  sort?: TableSort<By>;
  onSort: (sort: TableSort<By>) => void;
}) {
  const words = useTableWords();
  const sorted = columns.flatMap((c) => (c.sorts ? [c] : []));
  const title = sorted.find((c) => c.id === sort?.by)?.title;
  return (
    <Menu
      label={words.sortBy}
      trigger={
        <Button
          size="sm"
          wrap
          icon={sort?.desc ? "sortDesc" : "sortAsc"}
          className="ac-table__sortby"
          aria-label={title && `${words.sortBy}: ${title}`}
        >
          {title ?? words.sortBy}
        </Button>
      }
    >
      <MenuRadioGroup
        label={words.sortBy}
        value={sort?.by ?? ""}
        onValueChange={(id) => {
          const c = sorted.find((column) => column.id === id);
          if (c && c.id !== sort?.by) onSort({ by: c.id, desc: c.sorts === "desc" });
        }}
        options={sorted.map((c) => ({ value: c.id, label: c.title }))}
      />
      {sort && (
        <MenuRadioGroup
          label={words.order}
          value={sort.desc ? "desc" : "asc"}
          onValueChange={(order) => {
            if ((order === "desc") !== sort.desc) onSort({ by: sort.by, desc: order === "desc" });
          }}
          options={[
            { value: "asc", label: words.ascending },
            { value: "desc", label: words.descending },
          ]}
        />
      )}
    </Menu>
  );
}
