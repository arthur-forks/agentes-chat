import type * as Kit from "@agenteschat/app-kit/table";
import { Table as KitTable } from "@agenteschat/ui/table";
import { useMemo } from "react";
import { useSay } from "../page";

export const Table: typeof Kit.Table = ({
  label,
  columns,
  rows,
  rowId,
  sort,
  onSort,
  onOpen,
  selection,
  empty,
  more,
  onMore,
  loading,
  className,
}) => {
  const say = useSay();
  const picked = useMemo(() => new Set(selection?.value), [selection?.value]);
  return (
    <KitTable
      label={label}
      columns={columns.map(({ hint, ...column }) => ({
        ...column,
        hint: hint ? { name: say("about", { label: column.title }), text: hint } : undefined,
      }))}
      rows={rows}
      rowId={rowId}
      sort={sort && { by: sort.by, desc: sort.order === "desc" }}
      onSort={onSort && (({ by, desc }) => onSort({ by, order: desc ? "desc" : "asc" }))}
      onOpen={onOpen}
      selection={
        selection && {
          picked,
          onPick: (now) => selection.onChange([...now]),
          nameOf: selection.nameOf,
          actions: selection.actions,
        }
      }
      empty={empty}
      more={more}
      onMore={onMore}
      moreLoading={loading}
      className={className}
    />
  );
};
