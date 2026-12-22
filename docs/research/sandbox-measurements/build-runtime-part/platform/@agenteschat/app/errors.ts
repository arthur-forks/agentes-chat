// The two error classes an app imports. `PlatformError` is what a refused call throws. Which class it extends is a
// question of this measurement, so the build chooses it: `Error`, or `TypeError`, which is what a failed `fetch` is
// everywhere else.
declare const __PLATFORM_ERROR_IS_A_TYPE_ERROR__: boolean;
const Base: ErrorConstructor = __PLATFORM_ERROR_IS_A_TYPE_ERROR__ ? (TypeError as unknown as ErrorConstructor) : Error;
export type Refusal = { what?: string; reason?: string; status?: number; retryable?: boolean; message?: string };
export class PlatformError extends Base {
  readonly code: string; readonly what?: string; readonly reason?: string; readonly status?: number; readonly retryable: boolean;
  constructor(code: string, r: Refusal = {}) {
    super(r.message ?? `${code}${r.what ? `: ${r.what}` : ""}`);
    this.code = code; this.what = r.what; this.reason = r.reason; this.status = r.status; this.retryable = r.retryable ?? false;
  }
}
Object.defineProperty(PlatformError.prototype, "name", { value: "PlatformError", configurable: true, writable: true });
export class AppError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) { super(message ?? code); this.code = code; }
}
Object.defineProperty(AppError.prototype, "name", { value: "AppError", configurable: true, writable: true });
