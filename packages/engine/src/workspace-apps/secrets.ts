/** What looks like a credential in an app's source, which refuses the Version (ADR 0403 §5, §7). */
import type { AppBuildProblem, AppSourceFile } from "@agenteschat/adapters";
import { KEY_FORMATS } from "../context/items";

/** Files that name a type or a variable where a text file has the value: there only what stands in quotes is one. */
const CODE = /\.([cm]?[jt]sx?|sql|css|html?|svg)$/i;

const NAME = "(?:password|passwd|senha|secret(?:[_-]?(?:access[_-]?)?key)?|private[_-]?key|api[_ -]?key|token)";
/** `apiKey: "…"`, `const token: string = '…'`, `"client_secret": "…"`. */
const IN_QUOTES = new RegExp(`${NAME}["'\`]?\\s*(?::\\s*string\\s*)?[:=]\\s*(["'\`])([^"'\`\\s]{8,})\\1`, "gi");
/** And `DB_PASSWORD=…`, `token: …` with no quotes. */
const PLAIN = new RegExp(`${NAME}["'\`]?\\s*[:=]\\s*(["'\`]?)([^"'\`\\s,;]{8,})`, "gi");

/** Letters with digits among them, and none of what a placeholder or a call has. */
const isValue = (text: string) =>
  /[a-z]/i.test(text) &&
  /\d/.test(text) &&
  !/your|xxx|changeme|example|placeholder|[<>${}()[\]]|:\/\//i.test(text) &&
  !/^[A-Z]+(_[A-Z0-9]+)+$/.test(text);

const utf8 = new TextDecoder();

/** Each line that holds one, by its place. What it holds is not repeated: the answer is kept where the source is not. */
export function secretProblems(files: readonly AppSourceFile[]): AppBuildProblem[] {
  return files.flatMap(({ path, data }) => {
    const set = CODE.test(path) ? IN_QUOTES : PLAIN;
    // What is no text too: one byte that is no letter would keep a whole file from being read.
    return utf8
      .decode(data)
      .split("\n")
      .flatMap((line, i): AppBuildProblem[] =>
        KEY_FORMATS.some((format) => format.test(line)) ||
        [...line.matchAll(set)].some(([, , value = ""]) => isValue(value))
          ? [
              {
                kind: "secret",
                file: path,
                line: i + 1,
                text: `${path}, line ${i + 1}: this looks like a password or a key, and source never holds one. Declare it as a secret() of an account, and whoever connects the account types it in. If it is none, word the line another way.`,
              },
            ]
          : [],
      );
  });
}
