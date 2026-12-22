// Where each fix writes down what it changed in this runtime, so a build that loads the bundle once can read it.
export const acted: Record<string, unknown> = ((globalThis as Record<symbol, unknown>)[Symbol.for("agenteschat.fixes")] ??= {}) as Record<string, unknown>;
