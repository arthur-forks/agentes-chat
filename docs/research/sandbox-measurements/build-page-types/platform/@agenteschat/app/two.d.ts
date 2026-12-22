// Form 2, Executor's: what is needed first, everything with a handler second. The second argument is typed from the
// first, so ctx knows Needs and accounts. It cannot know what the second argument itself declares.
import type { AccountDef, AccountHandle, AnyNeed, Ctx, DurableDef, DurableOptions, Fields, Auth, Host, ListenerDef, ListenerRun, NeedHandle, Returns, Step, Tool, ToolOptions, Words } from "./contract";
import { z } from "zod";
export { z };
export * from "./contract";
export type From<N, A> = { needs: { [K in keyof N]: NeedHandle<N[K]> }; accounts: { [K in keyof A]: AccountHandle<A[K]> }; listeners: {}; durable: {}; webhooks: {}; tools: {} };
type AnyShape = { needs: any; accounts: any; listeners: any; durable: any; webhooks: any; tools: any };
export type For<D> = { for?: (d: D) => void };
export type ToolFor<D, I, O, R> = Tool<"read" | "change", I, O, R> & For<D>;
export type TreeFor<D> = { [k: string]: ToolFor<D, any, any, any> | TreeFor<D> };
export declare function account<const S extends "app" | "person", F extends Fields, const M extends boolean = false>(options: { scope: S; many?: M; hosts: string[]; auth: Auth<F>; reconnectAt?: string }): AccountDef<S, M, F>;
export declare function query<D extends AnyShape, I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx<D>, I, O>, handler: (ctx: Ctx<D>, input: z.output<I>) => Promise<R> | R): ToolFor<D, I, O, R>;
export declare function mutation<D extends AnyShape, I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx<D>, I, O>, handler: (ctx: Ctx<D>, input: z.output<I>) => Promise<R> | R): ToolFor<D, I, O, R>;
export declare function router<D extends AnyShape, T extends TreeFor<D>>(tools: T & TreeFor<D>): T & For<D>;
export declare function durable<D extends AnyShape, I extends z.ZodType>(options: DurableOptions<D, I>, body: (step: Step<D>, input: z.output<I>) => Promise<unknown>): DurableDef<I> & For<D>;
export declare function listener<D extends AnyShape, const K extends boolean = false>(options: { keyed?: K }, run: (ctx: Ctx<D>, run: ListenerRun) => Promise<void>): ListenerDef<K> & For<D>;
export declare function defineApp<N extends { [k: string]: AnyNeed }, A extends { [k: string]: AccountDef<"app" | "person", boolean, Fields> }, const T extends TreeFor<From<N, A>>>(
  declares: Words & { needs: N; accounts: A; hosts?: Host[] },
  does: { tools?: T; durable?: { [k: string]: DurableDef<any> & For<From<N, A>> }; listeners?: { [k: string]: ListenerDef<boolean> & For<From<N, A>> } },
): { app: true; tools: T };
