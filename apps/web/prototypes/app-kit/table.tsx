// PROTOTYPE, throwaway. The table: one of the heavy pieces the platform writes into a page only when the page's build
// recorded its import. Built on the kit's own parts, as it would be in the product's kit first. Props are this
// prototype's choice.
import { inner } from "app-kit-inner";
import { type ReactNode, useEffect, useMemo, useState } from "react";

const { UiButton, UiCheckbox, Icon, EmptyState, cx, w } = inner;

export type Column<R> = {
  key: string;
  label: string;
  /** What the column sorts by and, without `render`, shows. Default: `row[key]`. */
  value?: (row: R) => string | number;
  render?: (row: R) => ReactNode;
  sortable?: boolean;
  /** Numbers: at the row's end, in tabular figures. */
  number?: boolean;
};
type Sort = { key: string; dir: "asc" | "desc" };
type Props<R> = {
  label: string;
  rows: R[];
  columns: Column<R>[];
  rowKey: (row: R) => string;
  /** A press on a row. The first column's cell is its button. */
  onOpen?: (row: R) => void;
  /** With both, each row has a box and the head one for all. */
  selected?: string[];
  onSelect?: (ids: string[]) => void;
  /** Buttons for what is selected, shown in the bar that replaces the count line. */
  actions?: (ids: string[]) => ReactNode;
  empty?: { title: string; line?: string; action?: ReactNode };
  /** Rows drawn at a time. More come with "Show more". */
  step?: number;
  /** On a narrow screen a row stacks into a card of this many columns. The rest wait behind the row's own page. */
  stacked?: number;
  className?: string;
};

export function Table<R>({ label, rows, columns, rowKey, onOpen, selected, onSelect, actions, empty, step = 100, stacked = 4, className }: Props<R>) {
  const started = performance.now();
  const [sort, setSort] = useState<Sort | null>(null);
  const [shown, setShown] = useState(step);
  // PROTOTYPE only: tells the host how long the rows took to draw, for its read-out.
  useEffect(() => {
    const n = Math.min(shown, rows.length);
    requestAnimationFrame(() => parent.postMessage({ agentes: 1, type: "painted", what: `table of ${n} rows by ${columns.length} columns`, ms: Math.round(performance.now() - started) }, "*"));
  });
  const valueOf = (c: Column<R>, r: R) => (c.value ? c.value(r) : ((r as Record<string, unknown>)[c.key] as string | number));
  // biome-ignore lint/correctness/useExhaustiveDependencies: columns are read by key
  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.key === sort.key);
    if (!sort || !col) return rows;
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = valueOf(col, a);
      const y = valueOf(col, b);
      return sign * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }));
    });
  }, [rows, sort]);
  if (!rows.length)
    return (
      <EmptyState icon="table" title={empty?.title ?? w("nothingHere")} size="panel" actions={empty?.action}>
        {empty?.line}
      </EmptyState>
    );
  const page = sorted.slice(0, shown);
  const picks = selected && onSelect ? new Set(selected) : null;
  const all = picks ? rows.every((r) => picks.has(rowKey(r))) : false;
  const toggle = (id: string, on: boolean) => onSelect?.(on ? [...(selected ?? []), id] : (selected ?? []).filter((x) => x !== id));
  return (
    <div className={cx("ak-table", className)}>
      {picks && picks.size > 0 ? (
        <div className="ak-table__bar" role="status">
          <b>{w("selected", { n: picks.size })}</b>
          {actions?.([...picks])}
          <UiButton variant="ghost" size="sm" onClick={() => onSelect?.([])}>
            {w("clear")}
          </UiButton>
        </div>
      ) : (
        <div className="ak-table__bar ak-table__bar--count">{shown < rows.length ? w("showing", { n: page.length, of: rows.length }) : w("rows", { n: rows.length })}</div>
      )}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls sideways takes the keys */}
      <div className="ak-table__scroll" role="region" aria-label={label} tabIndex={0}>
        <table>
          <thead>
            <tr>
              {picks && (
                <th className="ak-table__pick">
                  <UiCheckbox checked={all ? true : picks.size ? "indeterminate" : false} onCheckedChange={(on) => onSelect?.(on ? rows.map(rowKey) : [])} aria-label={w("selectAll")} />
                </th>
              )}
              {columns.map((c, i) => {
                const dir = sort?.key === c.key ? sort.dir : null;
                return (
                  <th key={c.key} data-number={c.number || undefined} data-first={i === 0 || undefined} aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sortable ? (
                      <button type="button" className="ak-table__sort" onClick={() => setSort(dir === "asc" ? { key: c.key, dir: "desc" } : dir === "desc" ? null : { key: c.key, dir: "asc" })}>
                        <span>{c.label}</span>
                        <Icon name={dir === "desc" ? "arrowDown" : "arrowUp"} size={14} className={dir ? undefined : "ak-table__unsorted"} />
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {page.map((r) => {
              const id = rowKey(r);
              const extra = columns.length - stacked;
              return (
                <tr key={id} data-opens={onOpen ? "" : undefined} aria-selected={picks ? picks.has(id) : undefined}>
                  {picks && (
                    <td className="ak-table__pick">
                      <UiCheckbox checked={picks.has(id)} onCheckedChange={(on) => toggle(id, on)} aria-label={w("selectRow", { name: String(valueOf(columns[0] as Column<R>, r)) })} />
                    </td>
                  )}
                  {columns.map((c, i) => {
                    const body = c.render ? c.render(r) : String(valueOf(c, r) ?? "");
                    return (
                      <td key={c.key} data-label={c.label} data-number={c.number || undefined} data-first={i === 0 || undefined} data-extra={i >= stacked || undefined}>
                        {i === 0 && onOpen ? (
                          <button type="button" className="ak-table__open" onClick={() => onOpen(r)}>
                            {body}
                          </button>
                        ) : (
                          <span className="ak-table__val">{body}</span>
                        )}
                      </td>
                    );
                  })}
                  {extra > 0 && (
                    <td className="ak-table__more" aria-hidden="true">
                      {w("moreColumns", { n: extra })}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown < rows.length && (
        <div className="ak-table__foot">
          <UiButton size="sm" onClick={() => setShown((n) => n + step)}>
            {w("showMore", { n: Math.min(step, rows.length - shown) })}
          </UiButton>
        </div>
      )}
    </div>
  );
}

(window as unknown as { __kit: { opt: Record<string, unknown> } }).__kit.opt.table = { Table };
