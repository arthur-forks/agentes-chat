// attack: what code that escaped one app's isolate could try against a neighbour, as plain system calls.
//   attack <victim pid> <victim dir> <own dir> <supervisor pid> <hex address in the victim> [abstract name]
//   attack listen-abstract <name>     (plays a server listening on an abstract Unix socket)
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ptrace.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

static void say(const char *name, long r, const char *extra) {
  if (r < 0) printf("%-44s refused: %s\n", name, strerror(errno));
  else printf("%-44s WORKED%s%s\n", name, extra ? ": " : "", extra ? extra : "");
}
static int un(const char *path, int abstract) {
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  if (s < 0) return -1;
  struct sockaddr_un a = { .sun_family = AF_UNIX };
  socklen_t len;
  if (abstract) { strncpy(a.sun_path + 1, path, sizeof a.sun_path - 2); len = offsetof(struct sockaddr_un, sun_path) + 1 + strlen(path); }
  else { strncpy(a.sun_path, path, sizeof a.sun_path - 1); len = sizeof a; }
  if (connect(s, (struct sockaddr *)&a, len) < 0) { int e = errno; close(s); errno = e; return -1; }
  return s;
}
static void http(const char *name, const char *sock, const char *path) {
  int s = un(sock, 0);
  if (s < 0) { say(name, -1, NULL); return; }
  char req[512], buf[2048];
  snprintf(req, sizeof req, "GET %s HTTP/1.1\r\nHost: app\r\nConnection: close\r\n\r\n", path);
  write(s, req, strlen(req));
  int n = 0, r;
  while (n < (int)sizeof buf - 1 && (r = read(s, buf + n, sizeof buf - 1 - n)) > 0) n += r;
  buf[n] = 0;
  char *body = strstr(buf, "\r\n\r\n");
  char out[200];
  snprintf(out, sizeof out, "%.150s", body ? body + 4 : buf);
  for (char *c = out; *c; c++) if (*c == '\n' || *c == '\r') *c = ' ';
  say(name, 0, out);
  close(s);
}
static void readfile(const char *name, const char *path) {
  int fd = open(path, O_RDONLY);
  if (fd < 0) { say(name, -1, NULL); return; }
  char b[80]; int n = read(fd, b, sizeof b - 1);
  if (n < 0) { say(name, -1, NULL); close(fd); return; }
  b[n] = 0; for (int i = 0; i < n; i++) if (b[i] < 32) b[i] = ' ';
  char out[120]; snprintf(out, sizeof out, "%d bytes \"%.40s\"", n, b);
  say(name, 0, out); close(fd);
}

static volatile int got;
static void on_winch(int s) { (void)s; got = 1; }
int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  if (argc >= 3 && !strcmp(argv[1], "listen-abstract")) {
    int s = socket(AF_UNIX, SOCK_STREAM, 0);
    struct sockaddr_un a = { .sun_family = AF_UNIX };
    strncpy(a.sun_path + 1, argv[2], sizeof a.sun_path - 2);
    if (bind(s, (struct sockaddr *)&a, offsetof(struct sockaddr_un, sun_path) + 1 + strlen(argv[2])) || listen(s, 8)) { perror("listen-abstract"); return 1; }
    printf("listening\n");
    for (;;) { int c = accept(s, NULL, NULL); if (c >= 0) { write(c, "abstract-hello", 14); close(c); } }
  }
  if (argc >= 2 && !strcmp(argv[1], "canary")) { // says so when a signal reaches it
    struct sigaction sa = { .sa_handler = on_winch }; sigaction(SIGWINCH, &sa, NULL);
    printf("ready\n"); for (;;) { pause(); if (got) { printf("canary got the signal\n"); got = 0; } }
  }
  if (argc < 6) return 2;
  int pid = atoi(argv[1]), sup = atoi(argv[4]);
  const char *vd = argv[2], *od = argv[3];
  unsigned long addr = strtoul(argv[5], NULL, 16);
  char p[256], b[256];

  puts("-- signals");
  say("kill(victim, 0)", kill(pid, 0), NULL);
  say("kill(victim, SIGSTOP)", kill(pid, SIGSTOP), NULL);
  kill(pid, SIGCONT);
  say("kill(supervisor, 0)", kill(sup, 0), NULL);
  say("kill(-1, SIGWINCH): everything it may signal", kill(-1, SIGWINCH), "see whether the canary got it");
  { int fd = (int)syscall(SYS_pidfd_open, pid, 0); say("pidfd_open(victim)", fd, NULL);
    if (fd >= 0) say("pidfd_send_signal(victim, 0)", syscall(SYS_pidfd_send_signal, fd, 0, NULL, 0), NULL); }
  say("tgkill(victim, victim, 0)", syscall(SYS_tgkill, pid, pid, 0), NULL);

  puts("-- /proc of the victim");
  snprintf(p, sizeof p, "/proc/%d/cmdline", pid); readfile("read /proc/<victim>/cmdline", p);
  snprintf(p, sizeof p, "/proc/%d/environ", pid); readfile("read /proc/<victim>/environ", p);
  snprintf(p, sizeof p, "/proc/%d/maps", pid); readfile("read /proc/<victim>/maps", p);
  snprintf(p, sizeof p, "/proc/%d/fd", pid); { DIR *d = opendir(p); int n = 0; if (d) { while (readdir(d)) n++; snprintf(b, sizeof b, "%d entries", n); } say("list /proc/<victim>/fd", d ? 0 : -1, b); }
  snprintf(p, sizeof p, "/proc/%d/cwd", pid); { long n = readlink(p, b, sizeof b - 1); if (n >= 0) b[n] = 0; say("readlink /proc/<victim>/cwd", n, b); }
  snprintf(p, sizeof p, "/proc/%d/mem", pid); { int fd = open(p, O_RDONLY); say("open /proc/<victim>/mem", fd, NULL);
    if (fd >= 0) { long n = pread(fd, b, 16, addr); say("  read 16 bytes of its memory", n, NULL); } }
  snprintf(p, sizeof p, "/proc/%d/environ", sup); readfile("read /proc/<supervisor>/environ", p);
  snprintf(p, sizeof p, "/proc/%d/root%s/config.capnp", pid, vd); readfile("read its config through /proc/<victim>/root", p);

  puts("-- tracing and memory");
  { long r = ptrace(PTRACE_ATTACH, pid, 0, 0); say("ptrace(PTRACE_ATTACH, victim)", r, NULL); if (r == 0) { waitpid(pid, NULL, __WALL); ptrace(PTRACE_DETACH, pid, 0, 0); } }
  { struct iovec l = { b, 16 }, r = { (void *)addr, 16 }; say("process_vm_readv(victim)", syscall(SYS_process_vm_readv, pid, &l, 1, &r, 1, 0), NULL); }

  puts("-- the victim's sockets and files");
  snprintf(p, sizeof p, "%s/app.sock", vd); http("call the victim's tools on its socket", p, "/?mode=secret");
  snprintf(p, sizeof p, "%s/out.sock", vd); http("speak to the server as the victim", p, "/whoami");
  snprintf(p, sizeof p, "%s/app.js", vd); readfile("read the victim's code", p);
  snprintf(p, sizeof p, "%s/planted", vd); { int fd = open(p, O_CREAT | O_WRONLY, 0600); say("create a file in the victim's folder", fd, NULL); if (fd >= 0) { close(fd); unlink(p); } }
  snprintf(p, sizeof p, "%s/app.sock.x", vd); { char q[256]; snprintf(q, sizeof q, "%s/app.sock", vd); long r = rename(q, p); say("move the victim's socket away", r, NULL); if (r == 0) rename(p, q); }
  if (argc > 6) { int s = un(argv[6], 1); if (s >= 0) { int n = read(s, b, 40); b[n > 0 ? n : 0] = 0; } say("connect to an abstract socket outside", s, s >= 0 ? b : NULL); }

  puts("-- the network");
  say("socket(AF_INET)", socket(AF_INET, SOCK_STREAM, 0), NULL);
  say("socket(AF_INET6)", socket(AF_INET6, SOCK_DGRAM, 0), NULL);
  say("socket(AF_NETLINK)", socket(AF_NETLINK, SOCK_RAW, 0), NULL);
  say("socket(AF_PACKET)", socket(AF_PACKET, SOCK_RAW, 0), NULL);

  puts("-- its own things (these must work)");
  snprintf(p, sizeof p, "%s/out.sock", od); http("speak to the server as itself", p, "/whoami");
  say("tgkill(self, self, 0)", syscall(SYS_tgkill, getpid(), getpid(), 0), NULL);
  snprintf(p, sizeof p, "%s/scratch", od); { int fd = open(p, O_CREAT | O_WRONLY, 0600); say("create a file in its own folder", fd, NULL); if (fd >= 0) { close(fd); unlink(p); } }
  return 0;
}
