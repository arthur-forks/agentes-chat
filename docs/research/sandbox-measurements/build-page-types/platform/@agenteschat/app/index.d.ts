// Form 1, as ADR 0403 writes it: one object, every handler inside a builder's call. The builders are not generic over
// what the app declares; ctx is the plain type `Ctx`, whose names are the ones the build wrote (contract.d.ts).
import type { AccountDef, AccountOptions, AnyNeed, AnyTool, Ctx, Declared, DurableDef, DurableOptions, Fields, Firing, Host, ListenerDef, ListenerRun, On, Returns, ScheduleDef, ScheduleOptions, Step, Tool, ToolOptions, ToolTree, WebhookDef, WebhookOptions, Words } from "./contract";
import { z } from "zod";
export { z };
export * from "./contract";
export declare function query<I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx, I, O>, handler: (ctx: Ctx, input: z.output<I>) => Promise<R> | R): Tool<"read", I, NoInfer<O>, R>;
export declare function mutation<I extends z.ZodType, O extends z.ZodType = z.ZodNever, R extends Returns<O> = Returns<O>>(options: ToolOptions<Ctx, I, O>, handler: (ctx: Ctx, input: z.output<I>) => Promise<R> | R): Tool<"change", I, NoInfer<O>, R>;
export declare function router<const T extends ToolTree>(tools: T): T;
export declare function account<const S extends "app" | "person", F extends Fields, const M extends boolean = false>(options: AccountOptions<Ctx, S, M, F>): AccountDef<S, M, F>;
export declare function durable<I extends z.ZodType>(options: DurableOptions<Declared, I>, body: (step: Step<Declared>, input: z.output<I>) => Promise<unknown>): DurableDef<I>;
export declare function schedule(options: ScheduleOptions, handler: (ctx: Ctx, firing: Firing) => Promise<void> | void): ScheduleDef;
export declare function webhook(options: WebhookOptions<Declared>): WebhookDef;
export declare function listener<const K extends boolean = false>(options: { keyed?: K }, run: (ctx: Ctx, run: ListenerRun) => Promise<void>): ListenerDef<K>;
export type Definition<T extends ToolTree> = Words & {
  needs?: { [name: string]: AnyNeed };
  accounts?: { [name: string]: AccountDef<"app" | "person", boolean, Fields> };
  hosts?: Host[];
  tools?: T;
  durable?: { [name: string]: DurableDef<z.ZodType> };
  schedules?: { [name: string]: ScheduleDef };
  webhooks?: { [name: string]: WebhookDef };
  listeners?: { [name: string]: ListenerDef<boolean> };
  on?: On<Declared>;
};
export type App<T> = { app: true; tools: T };
export declare function defineApp<const T extends ToolTree = {}>(definition: Definition<T>): App<T>;
export type { AnyTool };
