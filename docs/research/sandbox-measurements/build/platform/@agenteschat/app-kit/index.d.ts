// A stand-in for the types-only package that describes the App kit. The parts themselves are the platform's and
// reach a page as globals when it loads.
import type { ReactNode } from "react";
export function Stack(props: { gap?: number; children?: ReactNode }): ReactNode;
export function Button(props: { variant?: "primary" | "quiet" | "danger"; disabled?: boolean; onPress?: () => void; children?: ReactNode }): ReactNode;
export function Field(props: { label: string; value: string; onChange: (value: string) => void; placeholder?: string }): ReactNode;
export function Table<T>(props: { rows: T[]; columns: { key: keyof T & string; title: string }[]; onOpen?: (row: T) => void }): ReactNode;
export function Empty(props: { title: string; children?: ReactNode }): ReactNode;
export function useTool<I, O>(name: string): { call(input: I): Promise<O>; busy: boolean; error: string | null };
export function useWatch<T>(name: string, input?: unknown): { rows: T[]; loading: boolean };
export function usePath(): [string, (path: string) => void];
