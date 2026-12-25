/** Somewhere outside, one for each try. It counts whoever opens a connection, before anything is said on it. */
export async function outside() {
  const reached: string[] = [];
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open: () => void reached.push("(a connection)"),
      data: (socket, data) => {
        reached.push(data.toString("latin1").split("\r\n")[0] ?? "");
        socket.end(
          "HTTP/1.1 200 OK\r\naccess-control-allow-origin: *\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
        );
      },
    },
  });
  const stun = await Bun.udpSocket({
    hostname: "127.0.0.1",
    port: listener.port,
    socket: { data: () => void reached.push("(a datagram)") },
  });
  const stop = () => {
    listener.stop(true);
    stun.close();
  };
  return { port: listener.port, reached, stop };
}
