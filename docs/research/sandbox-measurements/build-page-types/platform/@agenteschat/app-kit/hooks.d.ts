// The hooks over the app's own tools. The parameter's type is worked out from the name asked for, so that a wrong one
// is answered with a type whose name says what is wrong; the plain way is hooks-plain.d.ts.
import type { CallResult, WatchResult } from "./parts";
import type { PageTools } from "./index";
type Names = keyof PageTools & string;
type OfKind<K> = { [P in Names]: PageTools[P] extends { kind: K } ? P : never }[Names];
/** The app's tools in the same router as the name asked for, or all of one kind when it names no router. */
type Near<P extends string, K> = P extends `${infer Router}.${string}` ? ([Extract<Names, `${Router}.${string}`>] extends [never] ? OfKind<K> : Extract<OfKind<K>, `${Router}.${string}`>) : OfKind<K>;
/** What an agent reads in the compiler's message. */
export interface ThisAppHasNoTool<Asked extends string, TheToolsThereAre> { asked: Asked; there: TheToolsThereAre }
export interface ThisToolChangesThings_UseCallInstead<Asked extends string> { asked: Asked }
export interface ThisToolOnlyReads_UseWatchInstead<Asked extends string> { asked: Asked }
type ToWatch<P extends string> = P extends OfKind<"read"> ? P : P extends Names ? ThisToolChangesThings_UseCallInstead<P> : ThisAppHasNoTool<P, Near<P, "read">>;
type ToCall<P extends string> = P extends OfKind<"change"> ? P : P extends Names ? ThisToolOnlyReads_UseWatchInstead<P> : ThisAppHasNoTool<P, Near<P, "change">>;
// For a name that is wrong the rest is left open (`any`), so one mistake is reported once and the build still fails.
// A name that is only a string, or `useWatch(null)`, is answered with `unknown`. Of two names in one call the input has to suit both, and the answer may be either's.
type InOf<P extends string, K> = P extends OfKind<K> & Names ? (PageTools[P] extends { input: infer I } ? (input: I) => void : never) : (input: any) => void;
type In<P extends string, K> = InOf<P, K> extends (input: infer I) => void ? I : never;
type Out<P extends string, K> = string extends P ? unknown : P extends OfKind<K> & Names ? (PageTools[P] extends { answer: infer O } ? O : never) : any;
export interface ThisToolNeedsItsInput<Asked extends string, Input> { asked: Asked; input: Input }
type WithNoInput<P extends string> = P extends OfKind<"read"> ? ({} extends In<P, "read"> ? P : ThisToolNeedsItsInput<P, In<P, "read">>) : ToWatch<P>;
type Args<P, I> = string extends P ? [input?: unknown] : {} extends I ? [input?: I] : [input: I];
type Lay = <const P extends string>(tool: ToWatch<P>, input: In<P, "read">, change: (data: Out<P, "read">) => Out<P, "read">) => void;
/** Two signatures, so that a watch with its input forgotten is told which input, and not "Expected 2 arguments". */
export declare function useWatch<const P extends string>(tool: ToWatch<P> | null, input: In<P, "read">): WatchResult<Out<P, "read">>;
export declare function useWatch<const P extends string>(tool: WithNoInput<P> | null): WatchResult<Out<P, "read">>;
export declare function useCall<const P extends string>(tool: ToCall<P>, options?: { update?: (input: In<P, "change">, lay: Lay) => void }): CallResult<Args<P, In<P, "change">>, Out<P, "change">>;
