// A made-up CommonJS package that opens a socket the way Node's own constructor takes it, as real ones do.
exports.kept = globalThis.fetch;
exports.dial = (url, headers, protocols) => new Promise((done) => {
  const seen = []; const ws = new WebSocket(url, { headers, protocols });
  ws.addEventListener("open", () => seen.push(`open, protocol ${ws.protocol}`));
  ws.addEventListener("message", (e) => { seen.push(`message ${e.data}`); ws.close(1000); });
  ws.addEventListener("error", (e) => { seen.push("error"); exports.last = e.error; });
  ws.addEventListener("close", (e) => done(seen.concat(`close ${e.code}`).join(" > ")));
});
