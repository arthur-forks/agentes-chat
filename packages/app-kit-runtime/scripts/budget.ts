/**
 * Holds the App kit's core to its budget (ADR 0410 §10): every page of every app carries it.
 *
 *     bun packages/app-kit-runtime/scripts/budget.ts
 *
 * Over it, find what weighs before raising a number: `scripts/build.ts <folder>` lists each module and its bytes.
 */
import { type BuiltKit, buildKit } from "./build";

/** In bytes. The font stands inside the styles and is counted apart from them. */
export const BUDGET = { script: 500_000, styles: 120_000, font: 40_000 };
export type Sizes = Record<keyof typeof BUDGET, number>;

const bytes = (text: string) => Buffer.byteLength(text);

export function sizesOf({ core, font }: Pick<BuiltKit, "core" | "font">): Sizes {
  return { script: bytes(core.script), styles: bytes(core.styles) - bytes(font), font: bytes(font) };
}

/** What is over its budget, in words. */
export const over = (sizes: Sizes): string[] =>
  (Object.keys(BUDGET) as (keyof Sizes)[])
    .filter((part) => sizes[part] > BUDGET[part])
    .map((part) => `${part}: ${sizes[part]} bytes, ${sizes[part] - BUDGET[part]} over its ${BUDGET[part]}`);

if (import.meta.main) {
  const kit = await buildKit();
  const sizes = sizesOf(kit);
  for (const part of Object.keys(BUDGET) as (keyof Sizes)[])
    console.log(`core ${part}: ${sizes[part]} of ${BUDGET[part]} bytes`);
  for (const [name, { script, styles }] of Object.entries({ ...kit.pieces, marks: kit.marks }))
    console.log(`/${name}: ${bytes(script)} bytes of script, ${bytes(styles)} of styles (no budget)`);
  const wrong = over(sizes);
  if (wrong.length > 0) {
    console.error(
      `The App kit's core is over its budget (ADR 0410 §10):\n  ${wrong.join("\n  ")}\nIts heaviest modules:`,
    );
    for (const [path, size] of kit.core.modules.slice(0, 15)) console.error(`  ${size}\t${path}`);
    process.exit(1);
  }
}
