// Form 4: a first call takes what the app needs and hands back builders that know it. Each later call adds what it
// declares, so a handler knows everything declared before it and nothing declared after it.
import type { AccountDef, AccountHandle, AnyNeed, Auth, Ctx, DurableDef, DurableHandle, DurableOptions, Fields, Host, ListenerDef, ListenerHandle, ListenerRun, NeedHandle, Returns, Shape, Step, Tool, ToolCalls, ToolOptions, ToolTree, Words } from "./contract";
import { z } from "zod";
export { z };
export * from "./contract";
export declare function account<const S extends "app" | "person", F extends Fields, const M extends boolean = false>(options: { scope: S; many?: M; hosts: string[]; auth: Auth<F>; reconnectAt?: string }): AccountDef<S, M, F>;
export interface Builder<D extends Shape> {
  query<I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx<D>, I, O>, handler: (ctx: Ctx<D>, input: z.output<I>) => Promise<R> | R): Tool<"read", I, O, R>;
  mutation<I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx<D>, I, O>, handler: (ctx: Ctx<D>, input: z.output<I>) => Promise<R> | R): Tool<"change", I, O, R>;
  durable<I extends z.ZodType>(options: DurableOptions<D, I>, body: (step: Step<D>, input: z.output<I>) => Promise<unknown>): DurableDef<I>;
  listener<const K extends boolean = false>(options: { keyed?: K }, run: (ctx: Ctx<D>, run: ListenerRun) => Promise<void>): ListenerDef<K>;
  withListeners<L extends { [k: string]: ListenerDef<boolean> }>(listeners: L): Builder<Omit<D, "listeners"> & { listeners: { [K in keyof L]: ListenerHandle<L[K]> } }>;
  withDurable<F extends { [k: string]: DurableDef<z.ZodType> }>(durable: F): Builder<Omit<D, "durable"> & { durable: { [K in keyof F]: F[K] extends DurableDef<infer I extends z.ZodType> ? DurableHandle<z.input<I>> : never } }>;
  withTools<const T extends ToolTree>(tools: T): Builder<Omit<D, "tools"> & { tools: ToolCalls<T> }> & { app: true; tools: T };
}
export declare function declare<N extends { [k: string]: AnyNeed }, A extends { [k: string]: AccountDef<"app" | "person", boolean, Fields> }>(first: Words & { needs: N; accounts: A; hosts?: Host[] }): Builder<{ needs: { [K in keyof N]: NeedHandle<N[K]> }; accounts: { [K in keyof A]: AccountHandle<A[K]> }; listeners: {}; durable: {}; webhooks: {}; tools: {} }>;
