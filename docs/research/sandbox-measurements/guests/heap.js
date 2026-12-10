const kind = (globalThis.Deno?.args ?? process.argv.slice(2))[0]; const a = []; let n = 0;
try { for (;;) { a.push(kind === "typed" ? new Uint8Array(16 << 20).fill(1) : new Array(1e6).fill({ n })); n++; if (n % 16 === 0) console.log(kind + " " + n); if (n >= 400) break; } console.log("held all " + n); }
catch (e) { console.log("threw at " + n + ": " + e); }
