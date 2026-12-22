import type { ReactNode } from "react";
export type Column<R> = { key: string; label: string; sortable?: boolean; number?: boolean; width?: "narrow" | "regular" | "wide"; render?: (row: R) => ReactNode };
export declare function Table<R>(props: { label: string; rows: R[]; columns: Column<R>[]; rowKey: (row: R) => string; onOpen?: (row: R) => void; selected?: string[]; onSelect?: (keys: string[]) => void; actions?: () => ReactNode; empty?: { title: string; line?: string }; more?: boolean; onMore?: () => void; className?: string }): ReactNode;
