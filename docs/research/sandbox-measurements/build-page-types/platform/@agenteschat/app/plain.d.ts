// Form 3: one object, with every handler a plain property of it and no builder's call around a handler. The type
// checker reads everything that is not a handler first, then types every handler from it, so ctx knows all of it.
import type { AccountDef, AccountHandle, AccountState, AnyNeed, Auth, Ctx, DurableHandle, Fields, FieldValues, ListenerDef, ListenerHandle, ListenerRun, ManyAccounts, NeedHandle, OneAccount, Step, Wire, Words, InputArgs } from "./contract";
import { z } from "zod";
export { z };
export * from "./contract";
type Schemas = { [k: string]: z.ZodType };
export type Calls<I, O> = { [K in keyof I]: (...input: InputArgs<z.input<I[K] & z.ZodType>>) => Promise<K extends keyof O ? Wire<z.output<O[K] & z.ZodType>> : unknown> };
export type Of<N, A, L, F, I, O> = {
  needs: { [K in keyof N]: NeedHandle<N[K]> };
  accounts: { [K in keyof A]: ManyAccounts<FieldValues<A[K]>> };
  listeners: { [K in keyof L]: ListenerHandle<ListenerDef<L[K] extends true ? true : false>> };
  durable: { [K in keyof F]: DurableHandle<z.input<F[K] & z.ZodType>> };
  webhooks: {};
  tools: Calls<I, O>;
};
export declare function defineApp<N extends { [k: string]: AnyNeed }, A extends { [k: string]: Fields }, L extends { [k: string]: boolean }, F extends Schemas, I extends Schemas, O extends Schemas>(definition: Words & {
  needs?: N;
  accounts?: { [K in keyof A]: { scope: "app"; many: true; hosts: string[]; auth: Auth<A[K]>; onChange?: (ctx: Ctx<Of<N, A, L, F, I, O>>, change: { key: string; state: AccountState }) => Promise<void> } };
  listeners?: { [K in keyof L]: { keyed: L[K]; run: (ctx: Ctx<Of<N, A, L, F, I, O>>, run: ListenerRun) => Promise<void> } };
  durable?: { [K in keyof F]: { input: F[K]; body: (step: Step<Of<N, A, L, F, I, O>>, input: z.output<F[K]>) => Promise<unknown> } };
  tools?: { [K in keyof I]: { kind: "read" | "change"; description: string; input: I[K]; run: (ctx: Ctx<Of<N, A, L, F, I, O>>, input: z.output<I[K]>) => Promise<K extends keyof O ? z.input<O[K]> : unknown> } } & { [K in keyof O]: { output: O[K] } };
}): { app: true; inputs: I; outputs: O; is: Of<N, A, L, F, I, O> };
export type { AccountDef, AccountHandle, OneAccount };
