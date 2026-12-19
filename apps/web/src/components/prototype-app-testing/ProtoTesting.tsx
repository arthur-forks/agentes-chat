// PROTOTYPE, throwaway: never merged. Testing a Version and asking for a change, for the person who asked for the
// app. Seven surfaces, switchable with `?screen=…&variant=A|B|C&state=…` on their own story
// (apps/web/stories/prototype/AppTesting.stories.tsx). Every word is written here in English and nothing is saved:
// the question is how it reads, not how it is built.
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ActivityScreen } from "./Activity";
import { CardScreen } from "./Card";
import { AskScreen, MarksScreen, TalkScreen } from "./Feedback";
import { AS, type As, proto, SCREENS, type Screen, STATES, useProto, VARIANTS } from "./store";
import { PairScreen, TestScreen } from "./TestPage";
import "./proto-testing.css";

function Pick<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** The prototype's own bar: it is not part of any design it shows. */
function Switcher() {
  const p = useProto();
  const set = VARIANTS[p.screen];
  const v = set?.find((x) => x.key === p.variant) ?? set?.[0];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el?.closest(
          "input, textarea, select, [contenteditable], [role=tablist], [role=menu], [role=toolbar], [role=radiogroup], [role=dialog], [role=listbox]",
        )
      )
        return;
      if (e.key === "ArrowLeft") proto.flip(-1);
      if (e.key === "ArrowRight") proto.flip(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const more: ReactNode[] = [];
  if (STATES[p.screen].length > 1)
    more.push(
      <Pick
        key="state"
        label="State"
        value={p.state}
        options={STATES[p.screen]}
        onChange={(state) => proto.set({ state })}
      />,
    );
  more.push(<Pick key="as" label="You are" value={p.as} options={AS} onChange={(as: As) => proto.set({ as })} />);
  more.push(
    <button
      key="data"
      type="button"
      aria-pressed={p.data === "worst"}
      onClick={() => proto.set({ data: p.data === "worst" ? "sample" : "worst" })}
    >
      Worst case
    </button>,
  );
  return (
    <div className="pt-dock">
      <div className="pt-dock__gist">{v ? v.gist : "This screen is drawn once."}</div>
      {/* biome-ignore-start lint: the prototype's own bar, apart from the design it shows */}
      <div className="pt-dock__bar">
        <span className="pt-dock__tag">PROTOTYPE</span>
        {v && set && set.length > 1 && (
          <>
            <button type="button" aria-label="Previous variant" onClick={() => proto.flip(-1)}>
              ←
            </button>
            <span className="pt-dock__label">
              {v.key} ({v.name})
            </span>
            <button type="button" aria-label="Next variant" onClick={() => proto.flip(1)}>
              →
            </button>
          </>
        )}
        <Pick
          label="Screen"
          value={p.screen}
          options={SCREENS}
          onChange={(screen: Screen) => proto.set({ screen, open: false })}
        />
        {more}
      </div>
      {/* biome-ignore-end lint: the prototype's own bar */}
    </div>
  );
}

function ScreenOf() {
  const p = useProto();
  // A new screen, variant or state starts from scratch, as a fresh visit would.
  const key = `${p.screen}-${p.variant}-${p.state}-${p.as}-${p.data}`;
  if (p.screen === "card") return <CardScreen key={key} />;
  if (p.screen === "test") return <TestScreen key={`${p.screen}-${p.variant}-${p.state}-${p.data}`} />;
  if (p.screen === "pair") return <PairScreen key={key} />;
  if (p.screen === "ask") return <AskScreen key={`${p.screen}-${p.variant}-${p.as}-${p.data}`} />;
  if (p.screen === "marks") return <MarksScreen key={`${p.screen}-${p.state === "forty"}-${p.data}`} />;
  if (p.screen === "talk") return <TalkScreen key={key} />;
  return <ActivityScreen key={key} />;
}

/**
 * Mounted by the story beside the app: everything the prototype draws, over the product's own page. Never in a
 * production build.
 */
export function ProtoTestingRoot() {
  const p = useProto();
  const [pages, setPages] = useState<Element | null>(null);
  useEffect(() => {
    if (!p.on) return;
    // The shell draws after its data arrives.
    const find = () => {
      const el = document.querySelector(".shell__pages");
      if (el) setPages(el);
      return Boolean(el);
    };
    if (find()) return;
    const seen = new MutationObserver(() => find() && seen.disconnect());
    seen.observe(document.body, { childList: true, subtree: true });
    return () => seen.disconnect();
  }, [p.on]);
  // A picture has no floating bar, so nothing keeps room for one.
  useEffect(() => {
    pages?.classList.toggle("pt-shot", p.shot);
  }, [pages, p.shot]);
  if (!p.on || import.meta.env.PROD) return null;
  return (
    <>
      {pages && createPortal(<ScreenOf />, pages)}
      {!p.shot && createPortal(<Switcher />, document.body)}
    </>
  );
}
