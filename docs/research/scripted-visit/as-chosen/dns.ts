// Throwaway: names looked up for the agents' OS users inside a container. Not product code. Docker answers names
// at 127.0.0.11, moved by its own rules to a port that changes; the runner's guard lets an agent's user reach a
// loopback service on port 53 and nothing else, so that answer never arrives. This listens on port 53 as root and
// passes each question on to Docker's. A real computer needs none of it (its resolver is on port 53 already).
const waiting = new Map<number, { port: number; addr: string }>();
const up = await Bun.udpSocket({
  socket: {
    // A question nobody is left to hear the answer of: not this program's end.
    error() {},
    data(_s, buf) {
      const asked = waiting.get(buf.readUInt16BE(0));
      if (asked) server.send(buf, asked.port, asked.addr);
    },
  },
});
const server = await Bun.udpSocket({
  port: 53,
  // The address the question went to is the one the answer must come from.
  hostname: "127.0.0.53",
  socket: {
    error() {},
    data(_s, buf, port, addr) {
      waiting.set(buf.readUInt16BE(0), { port, addr });
      up.send(buf, 53, "127.0.0.11");
    },
  },
});
console.log(`names on port ${server.port}`);
