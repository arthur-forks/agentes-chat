// Shared by every form: a line that must hold for ctx to be typed. `known` refuses `any` and `unknown` alike.
type IsAny<T> = 0 extends 1 & T ? true : false;
export declare function known<T>(value: IsAny<T> extends true ? never : unknown extends T ? never : T): void;
