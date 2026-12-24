import "i18next";
import type { en } from "@agenteschat/i18n";
import type { DefaultNamespace, Namespace, ParseKeys } from "i18next";

/** The keys of the English source, worked out once. */
type Key = ParseKeys;

/** A sentence's values, `count` and `context` among them. */
type Values = { returnObjects?: never; returnDetails?: never; [value: string]: unknown };

// Makes `t("shell.approvals")` type-checked against the English source.
declare module "i18next" {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
  }
  /**
   * What nearly every call is: a key and the values of its sentence, or any key with the words to fall back on. i18next's
   * own signature works the whole list of keys out again for each shape of options, which passes TypeScript's limit for
   * one expression (TS2589) from about 22,500 keys on; it still takes what these refuse (a key that exists only with a
   * context, `returnObjects`).
   */
  interface TFunction<Ns extends Namespace = DefaultNamespace, KPrefix = undefined> {
    (key: Key | Key[], options?: Values): string;
    (key: string | string[], options: Values & { defaultValue: string }): string;
  }
}
