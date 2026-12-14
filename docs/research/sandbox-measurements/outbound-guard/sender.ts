// The app's side in its own process: sends <count> messages of 1 MB (a million bytes) at once, then says each second how much of it
// is still waiting to leave this process.
const [url, count = "100", seconds = "8"] = process.argv.slice(2);
const ws = new WebSocket(url!);
ws.onopen = async () => {
  const chunk = new Uint8Array(1_000_000).fill(7);
  for (let i = 0; i < Number(count); i++) ws.send(chunk);
  for (let s = 0; s <= Number(seconds); s++) { console.log(JSON.stringify({ s, waiting: ws.bufferedAmount })); await Bun.sleep(1000); }
  process.exit(0);
};
ws.onerror = (e: any) => { console.log(JSON.stringify({ error: String(e?.message) })); process.exit(1); };
