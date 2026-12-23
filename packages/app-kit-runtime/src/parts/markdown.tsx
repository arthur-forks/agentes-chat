import type * as Kit from "@agenteschat/app-kit";
import { cx } from "@agenteschat/ui";
import { INLINE, type MdBlock, parseMarkdown, SAFE_URL, TASK_ITEM } from "@agenteschat/ui/markdown";
import { type ReactNode, useMemo } from "react";
import { type PageState, usePage } from "../page";

/**
 * Markdown as React elements: HTML in it is text. A link to a route of the app moves there. The frame opens nothing
 * outside (ADR 0410 §1), so an outside link is its words and its address, to be read and copied.
 */
class Writer {
  private n = 0;
  constructor(private readonly host: PageState["host"]) {}

  private key = () => `${this.n++}`;

  private link(words: string, href: string): ReactNode {
    if (/^\/(?!\/)/.test(href)) {
      return (
        // biome-ignore lint/a11y/useSemanticElements: an <a> would leave the frame on a middle click
        <button key={this.key()} type="button" role="link" className="ac-link" onClick={() => this.host.go(href)}>
          {this.inline(words)}
        </button>
      );
    }
    if (!SAFE_URL.test(href)) return words;
    const address = href.replace(/^mailto:/i, "");
    return (
      <span key={this.key()}>
        {words === address || words === href ? null : <>{this.inline(words)} </>}
        <span className="app-md__address">{address}</span>
      </span>
    );
  }

  inline(text: string): ReactNode[] {
    const out: ReactNode[] = [];
    let rest = text;
    for (let m = rest.match(INLINE); m; m = rest.match(INLINE)) {
      const [token] = m;
      const at = m.index ?? 0;
      if (at > 0) out.push(rest.slice(0, at));
      rest = rest.slice(at + token.length);
      if (m[1])
        out.push(
          <code key={this.key()} className="ac-inlinecode">
            {token.slice(1, -1)}
          </code>,
        );
      else if (m[2]) out.push(<strong key={this.key()}>{this.inline(token.slice(2, -2))}</strong>);
      else if (m[3]) out.push(<em key={this.key()}>{this.inline(token.slice(1, -1))}</em>);
      else if (m[7]) out.push(<del key={this.key()}>{this.inline(token.slice(2, -2))}</del>);
      else if (m[4]) {
        const [, words = "", href = ""] = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/) ?? [];
        out.push(this.link(words, href));
      } else if (m[5]) out.push(this.link(token, token));
      // A wiki's own brackets mean nothing here.
      else out.push(token);
    }
    if (rest) out.push(rest);
    return out;
  }

  private items(b: Extract<MdBlock, { type: "list" }>, from: number, to: number, depth: number): ReactNode[] {
    const level = (i: number) => b.nest?.[i]?.level ?? 0;
    const out: ReactNode[] = [];
    for (let i = from; i < to; ) {
      let end = i + 1;
      while (end < to && level(end) > depth) end++;
      const text = b.items[i] ?? "";
      const task = text.match(TASK_ITEM);
      const Inner = b.nest?.[i + 1]?.ordered ? "ol" : "ul";
      out.push(
        <li key={this.key()} className={task ? "app-md__task" : undefined}>
          {task && <input type="checkbox" checked={task[1] !== " "} readOnly tabIndex={-1} />}
          <span>{this.inline(task?.[2] ?? text)}</span>
          {end > i + 1 && <Inner>{this.items(b, i + 1, end, depth + 1)}</Inner>}
        </li>,
      );
      i = end;
    }
    return out;
  }

  block = (b: MdBlock): ReactNode => {
    const key = this.key();
    switch (b.type) {
      case "heading": {
        // The page's title is its first heading, a section's its second.
        const Heading = `h${Math.min(6, b.level + 2)}` as "h3";
        return <Heading key={key}>{this.inline(b.text)}</Heading>;
      }
      case "paragraph":
        return <p key={key}>{this.inline(b.text)}</p>;
      case "code":
        return (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a long line scrolls sideways, by the keys too
          <pre key={key} tabIndex={0}>
            <code>{b.text}</code>
          </pre>
        );
      case "list": {
        const Outer = b.ordered ? "ol" : "ul";
        return (
          <Outer key={key} start={b.start}>
            {this.items(b, 0, b.items.length, 0)}
          </Outer>
        );
      }
      case "quote":
        return <blockquote key={key}>{this.inline(b.text)}</blockquote>;
      case "rule":
        return <hr key={key} />;
      case "table":
        return (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, by the keys too
          <div key={key} className="app-md__table" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {b.header.map((h, i) => (
                    <th key={this.key()} data-align={b.align[i]}>
                      {this.inline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row) => (
                  <tr key={this.key()}>
                    {row.map((c, i) => (
                      <td key={this.key()} data-align={b.align[i]}>
                        {this.inline(c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      default:
        return null;
    }
  };
}

export const Markdown: typeof Kit.Markdown = ({ text, className }) => {
  const { host } = usePage();
  const blocks = useMemo(() => parseMarkdown(text).map(new Writer(host).block), [text, host]);
  return <div className={cx("app-md", className)}>{blocks}</div>;
};
