import type { ReactNode } from "react";
import { type DiffFold, type DiffLine, diffBlocks } from "../diff";

export { type DiffBlock, type DiffFold, type DiffKind, type DiffLine, diffBlocks, diffLines, foldDiff } from "../diff";

type DiffLines =
  | { lines: readonly DiffLine[]; folded?: undefined }
  | { lines: readonly (DiffLine | DiffFold)[]; folded: (count: number) => string };

/**
 * Before and after, as GitHub shows a change: added lines on green, removed ones on red, struck through (the tint
 * alone says which: no bar on the edge). `prose`: words in Markdown (an agent's instructions, a context), each run of
 * lines rendered as one block by `render`, with no mark column, and long unchanged runs folded to the line beside each
 * change (`folded` says how many). Code folds its own before it comes here (`foldDiff`), said by `folded`. Labels are
 * for screen readers.
 */
export function Diff({
  lines,
  folded,
  addedLabel,
  removedLabel,
  code,
  prose,
  "aria-label": ariaLabel,
}: DiffLines & {
  addedLabel: string;
  removedLabel: string;
  /** Real code: monospace, whitespace kept. */
  code?: boolean;
  prose?: { render: (text: string) => ReactNode; folded: (count: number) => string };
  "aria-label"?: string;
}) {
  const said = (kind: DiffLine["kind"]) =>
    kind !== "same" && <span className="ac-visually-hidden">{kind === "add" ? addedLabel : removedLabel}</span>;
  if (prose) {
    return (
      // biome-ignore lint/a11y/useSemanticElements: a figure-like group of blocks
      <div className="ac-diff ac-diff--prose" role="group" aria-label={ariaLabel}>
        {diffBlocks(
          (lines as readonly (DiffLine | DiffFold)[]).filter((line): line is DiffLine => line.kind !== "fold"),
        ).map((b, i) =>
          b.kind === "fold" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks can repeat; order is the identity
            <div key={i} className="ac-diff__fold">
              {prose.folded(b.count)}
            </div>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks can repeat; order is the identity
            <div key={i} className={`ac-diff__block${b.kind === "same" ? "" : ` ac-diff__block--${b.kind}`}`}>
              {said(b.kind)}
              {prose.render(b.text)}
            </div>
          ),
        )}
      </div>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a figure-like group of lines
    <div className={code ? "ac-diff ac-diff--code" : "ac-diff"} role="group" aria-label={ariaLabel}>
      {lines.map((l, i) =>
        l.kind === "fold" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines can repeat; order is the identity
          <div key={i} className="ac-diff__fold">
            {folded?.(l.count)}
          </div>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines can repeat; order is the identity
          <div key={i} className={`ac-diff__line${l.kind === "same" ? "" : ` ac-diff__line--${l.kind}`}`}>
            <span className="ac-diff__mark" aria-hidden="true">
              {l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}
            </span>
            <span className="ac-diff__text">
              {said(l.kind)}
              {l.text}
            </span>
          </div>
        ),
      )}
    </div>
  );
}
