// The hooks typed the plain way: a union of names and a conditional rest argument. Kept to show what an agent reads.
import type { CallResult, WatchResult } from "./parts";
import type { PageTools } from "./index";
type Named<K> = { [P in keyof PageTools]: PageTools[P] extends { kind: K } ? P : never }[keyof PageTools];
type In<P extends keyof PageTools> = PageTools[P] extends { input: infer I } ? I : never;
type Out<P extends keyof PageTools> = PageTools[P] extends { answer: infer O } ? O : never;
type Args<I> = {} extends I ? [input?: I] : [input: I];
type Lay = <P extends Named<"read">>(tool: P, input: In<P>, change: (data: Out<P>) => Out<P>) => void;
export declare function useWatch<P extends Named<"read">>(tool: P | null, ...input: Args<In<P>>): WatchResult<Out<P>>;
export declare function useCall<P extends Named<"change">>(tool: P, options?: { update?: (input: In<P>, lay: Lay) => void }): CallResult<Args<In<P>>, Out<P>>;
