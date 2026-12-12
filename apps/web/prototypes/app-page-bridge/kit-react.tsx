// PROTOTYPE, throwaway. What the platform would put in the frame ahead of an app's page: React itself and a few
// components and hooks of the product, on one global. An app's page is compiled against it and carries none of it.
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as jsx from "react/jsx-runtime";

const { useEffect, useRef, useState } = React;

type Watched<T> = { status: "loading" | "slow" | "ok" | "error"; data?: T; error?: Error; retry?: () => void };
declare const app: {
  watch(tool: string, input: unknown, fn: (s: Watched<unknown>) => void): () => void;
  onRoute(fn: (route: string) => void): () => void;
};

/** A read kept fresh. The last good data stays while a newer answer is on its way. */
function useWatch<T>(tool: string | null, input: unknown): Watched<T> & { stop: () => void } {
  const [s, set] = useState<Watched<T>>({ status: "loading" });
  const stop = useRef<() => void>(() => {});
  const key = JSON.stringify(input);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the input by value
  useEffect(() => {
    if (!tool) return;
    set({ status: "loading" });
    const off = app.watch(tool, input, (next) =>
      set((prev) => (next.status === "ok" || next.status === "error" ? (next as Watched<T>) : { ...prev, status: next.status })),
    );
    stop.current = off;
    return off;
  }, [tool, key]);
  return { ...s, stop: () => stop.current() };
}

function useRoute() {
  const [route, set] = useState("/");
  useEffect(() => app.onRoute(set), []);
  return route;
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { lead?: boolean; small?: boolean; link?: boolean };
function Button({ lead, small, link, className, type, ...rest }: ButtonProps) {
  const cls = [small && "ap-sm", link && "ap-link", className].filter(Boolean).join(" ") || undefined;
  return <button type={type ?? "button"} className={cls} data-lead={lead ? "" : undefined} {...rest} />;
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="ac-seg" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function TextField(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className="ac-in" {...props} />;
}

function State({ title, line, action, onAction }: { title: string; line?: string; action?: string; onAction?: () => void }) {
  return (
    <div className="ap-state">
      <b>{title}</b>
      {line && <span>{line}</span>}
      {action && <Button onClick={onAction}>{action}</Button>}
    </div>
  );
}

const Skeleton = ({ rows = 3 }: { rows?: number }) => (
  <>
    {Array.from({ length: rows }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
      <div key={i} className="ap-skel" />
    ))}
  </>
);

function mount(node: React.ReactNode) {
  const root = document.createElement("div");
  root.style.display = "contents";
  document.body.appendChild(root);
  createRoot(root).render(node);
}

(window as unknown as { __kit: unknown }).__kit = { React, createRoot, jsx, ui: { Button, Segmented, TextField, State, Skeleton, useWatch, useRoute, mount } };
