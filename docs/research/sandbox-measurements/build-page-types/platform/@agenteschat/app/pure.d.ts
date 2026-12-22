// Form 1 with nothing written by the build: one object, handlers inside the builders, ctx to be inferred from the
// sibling keys. `D` stands for what the app declares and can only come from the call around it.
import type { AccountDef, AccountHandle, AccountOptions, AnyNeed, Auth, Ctx, DurableDef, DurableHandle, DurableOptions, Fields, ListenerDef, ListenerHandle, ListenerRun, NeedHandle, Returns, Step, Tool, ToolCalls, ToolOptions, Words } from "./contract";
import { z } from "zod";
export { z };
export * from "./contract";
/** What each declared kind becomes on ctx. */
export type Of<N, A, L, F, T> = {
  needs: { [K in keyof N]: NeedHandle<N[K]> };
  accounts: { [K in keyof A]: AccountHandle<A[K]> };
  listeners: { [K in keyof L]: ListenerHandle<L[K]> };
  durable: { [K in keyof F]: F[K] extends DurableDef<infer I extends z.ZodType> ? DurableHandle<z.input<I>> : never };
  webhooks: {};
  tools: ToolCalls<T>;
};
type Any = Of<any, any, any, any, any>;
export type For<D> = { for?: (d: D) => void };
export type ToolFor<D, I, O, R> = Tool<"read" | "change", I, O, R> & For<D>;
export type TreeFor<D> = { [k: string]: ToolFor<D, z.ZodType, z.ZodType, unknown> | TreeFor<D> };
export declare function query<D extends Any, I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx<D>, I, O>, handler: (ctx: Ctx<D>, input: z.output<I>) => Promise<R> | R): ToolFor<D, I, O, R>;
export declare function mutation<D extends Any, I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx<D>, I, O>, handler: (ctx: Ctx<D>, input: z.output<I>) => Promise<R> | R): ToolFor<D, I, O, R>;
export declare function router<T>(tools: T): T;
export declare function account<D extends Any, const S extends "app" | "person", F extends Fields, const M extends boolean = false>(options: AccountOptions<Ctx<D>, S, M, F>): AccountDef<S, M, F> & For<D>;
export declare function durable<D extends Any, I extends z.ZodType>(options: DurableOptions<D, I>, body: (step: Step<D>, input: z.output<I>) => Promise<unknown>): DurableDef<I> & For<D>;
export declare function listener<D extends Any, const K extends boolean = false>(options: { keyed?: K }, run: (ctx: Ctx<D>, run: ListenerRun) => Promise<void>): ListenerDef<K> & For<D>;
export declare function defineApp<N extends { [k: string]: AnyNeed }, A extends { [k: string]: AccountDef<"app" | "person", boolean, Fields> & For<Of<N, A, L, F, T>> }, L extends { [k: string]: ListenerDef<boolean> & For<Of<N, A, L, F, T>> }, F extends { [k: string]: DurableDef<z.ZodType> & For<Of<N, A, L, F, T>> }, T extends TreeFor<Of<N, A, L, F, T>>>(definition: Words & { needs?: N; accounts?: A; listeners?: L; durable?: F; tools?: T }): { app: true; tools: T };
export type { Auth };
