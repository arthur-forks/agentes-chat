# A stand-in for an outside service that takes a file as a multipart form, over TLS. It reads the socket itself, so what
# it says it received is what came: whether the length was told, the bytes, the file's checksum, and whether the message
# was whole. PACE in the address (bytes a second) makes it slow. Throwaway.
import hashlib, json, re, socket, ssl, sys, threading, time, urllib.parse
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain("/certs/service.crt", "/certs/service.key")
last = {}
class Conn:
    def __init__(s, c): s.c, s.b = c, b""
    def more(s):
        d = s.c.recv(262144)
        if not d: raise EOFError
        return d
    def until(s, m):
        while m not in s.b: s.b += s.more()
        i = s.b.index(m) + len(m); r, s.b = s.b[:i], s.b[i:]; return r
    def some(s, n):
        if not s.b: s.b = s.more()
        r, s.b = s.b[:n], s.b[n:]; return r
def body(c, h):
    n = h.get("content-length")
    if n is not None:
        left = int(n)
        while left: d = c.some(left); left -= len(d); yield d
    elif "chunked" in h.get("transfer-encoding", ""):
        while True:
            left = int(c.until(b"\r\n").split(b";")[0], 16)
            if not left: c.until(b"\r\n"); return
            while left: d = c.some(left); left -= len(d); yield d
            c.until(b"\r\n")
def serve(sock):
    global last
    try:
        c = Conn(ctx.wrap_socket(sock, server_side=True))
        while True:
            head = c.until(b"\r\n\r\n").decode().split("\r\n"); method, target, _ = head[0].split(" "); h = {k.lower(): v.strip() for k, v in (x.split(":", 1) for x in head[1:] if x)}
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(target).query))
            if target.startswith("/last"): out = json.dumps(last).encode()
            elif target.startswith("/file"):
                n, cut, told = int(q["bytes"]), int(q.get("cut", 0)), q.get("told") != "0"; c.c.sendall(f"HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\n{'content-length: %d' % n if told else 'transfer-encoding: chunked'}\r\n\r\n".encode()); block = hashlib.sha256(b"x").digest() * 32768
                for i in range(0, n, len(block)):
                    if cut and i >= cut: time.sleep(0.2); sock.close(); c.c.close(); return
                    d = block[:n - i]; c.c.sendall(d if told else b"%x\r\n" % len(d) + d + b"\r\n")
                if not told: c.c.sendall(b"0\r\n\r\n")
                continue
            else:
                if method == "POST" and q.get("length") == "must" and "content-length" not in h: c.c.sendall(b"HTTP/1.1 411 Length Required\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"); last = {"whole": False, "refused": "no length"}; return
                last = {"whole": False, "bytes": 0, "length": h.get("content-length"), "chunked": "chunked" in h.get("transfer-encoding", "")}
                m = re.search("boundary=(.*)", h.get("content-type", "")); end = len(("\r\n--" + m.group(1).strip('"') + "--\r\n").encode()) if m else 0
                sha, held, started, n, size, pace, t0 = hashlib.sha256(), b"", False, 0, 0, int(q.get("pace", 0)), time.time()
                for d in body(c, h):
                    n += len(d); last["bytes"] = n; held += d
                    if not started:
                        i = held.find(b"filename=")
                        if i < 0 or b"\r\n\r\n" not in held[i:]: continue
                        held = held[held.index(b"\r\n\r\n", i) + 4:]; started = True
                    if len(held) > end: sha.update(held[:len(held) - end]); size += len(held) - end; held = held[len(held) - end:]
                    if pace: time.sleep(max(0, n / pace - (time.time() - t0)))
                last.update(whole=True, file=size, sha256=sha.hexdigest(), ended=held.endswith(b"--\r\n"), s=round(time.time() - t0, 3)); out = json.dumps(last).encode()
            c.c.sendall(f"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {len(out)}\r\n\r\n".encode() + out)
    except (EOFError, OSError, ssl.SSLError) as e: last["broke"] = type(e).__name__
    finally:
        try: sock.close()
        except OSError: pass
s = socket.create_server(("0.0.0.0", 443), backlog=64); print("service up", flush=True)
while True: threading.Thread(target=serve, args=(s.accept()[0],), daemon=True).start()
