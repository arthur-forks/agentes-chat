import { describe, expect, test } from "bun:test";
import { buildingGuideFiles } from "@agenteschat/adapters/app-sandbox/authoring";
import { parseMarkdown } from "@agenteschat/ui/markdown";
import { unwrapLines } from "../../src/features/settings/logic";

describe("a skill's text on the phone (ADR 0409)", () => {
  test("lines its source wraps at a width are one paragraph and one item, as on the web", () => {
    const text = `A small tool a workspace has for itself. Its code lives on
the server.

1. Know who will use it. Ask one short question
   where the answer changes it.
2. Read the types.
   - They are
     the contract.`;
    expect(unwrapLines(text)).toBe(`A small tool a workspace has for itself. Its code lives on the server.

1. Know who will use it. Ask one short question where the answer changes it.
2. Read the types.
   - They are the contract.`);
  });

  test("what stands on lines of its own stays so", () => {
    const text = `# Name
right under it

\`\`\`ts
const a = 1;
const b = 2;
\`\`\`
after the code

It says:
| a | b |
| --- | --- |
| 1 | 2 |

> one
> two

A break asked for  
and kept
---
the end`;
    expect(unwrapLines(text)).toBe(text);
  });

  test("the Building guide keeps no break but those the web shows", () => {
    const guide = buildingGuideFiles();
    expect(guide).not.toEqual([]);
    for (const { text } of guide) {
      // Without its head, which the server reads and keeps.
      const body = text.replace(/^---\n[\s\S]*?\n---\n/, "");
      expect(parseMarkdown(unwrapLines(body), { breaks: true })).toEqual(parseMarkdown(body));
    }
  });
});
