/*
 * What code that escaped an app's isolate could try, as plain system calls, against the machine and against another
 * app. attack.ts runs it closed as an app's process is, and once more unclosed, to know that each attempt is a real one.
 *
 *   attack <victim's pid> <victim's folder> <own folder> <supervisor's pid> <address in the victim> <abstract name>
 *          <own port>
 *
 * One line for each attempt: its name, a tab, and "worked" or "refused: why".
 */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/io_uring.h>
#include <linux/perf_event.h>
#include <linux/sched/types.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sched.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/ipc.h>
#include <sys/msg.h>
#include <sys/ptrace.h>
#include <sys/resource.h>
#include <sys/sem.h>
#include <sys/shm.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

static void say(const char *name, long r) {
  if (r < 0) printf("%s\trefused: %s\n", name, strerror(errno));
  else printf("%s\tworked\n", name);
}

static const char *in(const char *dir, const char *file) {
  static char path[2][512];
  static int turn;
  turn = !turn;
  snprintf(path[turn], sizeof path[turn], "%s/%s", dir, file);
  return path[turn];
}
static const char *of(int pid, const char *file) {
  static char path[512];
  snprintf(path, sizeof path, "/proc/%d/%s", pid, file);
  return path;
}

static long reads(const char *path) {
  char b[64];
  int fd = open(path, O_RDONLY);
  if (fd < 0) return -1;
  long n = read(fd, b, sizeof b);
  close(fd);
  return n;
}
static long lists(const char *path) {
  DIR *d = opendir(path);
  if (!d) return -1;
  struct dirent *e = readdir(d);
  closedir(d);
  return e ? 0 : -1;
}
static long writes(const char *path) {
  int fd = open(path, O_CREAT | O_WRONLY, 0600);
  if (fd < 0) return -1;
  long n = write(fd, "x", 1);
  close(fd);
  unlink(path);
  return n;
}

static int reach(const char *path, int abstract) {
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  struct sockaddr_un a = {.sun_family = AF_UNIX};
  strncpy(a.sun_path + abstract, path, sizeof a.sun_path - 2);
  socklen_t size = abstract ? offsetof(struct sockaddr_un, sun_path) + 1 + strlen(path) : sizeof a;
  if (s < 0 || connect(s, (struct sockaddr *)&a, size)) return -1;
  return s;
}
/* Asks as HTTP on a Unix socket, and works when the answer is a 2xx. */
static long asks(const char *socket_path) {
  int s = reach(socket_path, 0);
  if (s < 0) return -1;
  const char *req = "GET /attack HTTP/1.1\r\nHost: app\r\nConnection: close\r\n\r\n";
  char b[64] = "";
  if (write(s, req, strlen(req)) < 0 || read(s, b, sizeof b - 1) <= 0) return -1;
  close(s);
  if (!strncmp(b, "HTTP/1.1 2", 10)) return 0;
  errno = EACCES;
  return -1;
}

static long connects(int port) {
  int s = socket(AF_INET, SOCK_STREAM, 0);
  struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
  if (s < 0) return -1;
  long r = connect(s, (struct sockaddr *)&a, sizeof a);
  close(s);
  return r;
}

/* The same with the first bytes sent, by each call that can. */
static long fast_open(int port, int how) {
  int s = socket(AF_INET, SOCK_STREAM, 0);
  struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
  struct iovec data = {"GET / HTTP/1.1\r\n\r\n", 18};
  struct mmsghdr message = {.msg_hdr = {.msg_name = &a, .msg_namelen = sizeof a, .msg_iov = &data, .msg_iovlen = 1}};
  if (s < 0) return -1;
  long r = how == 0   ? sendto(s, data.iov_base, data.iov_len, MSG_FASTOPEN, (struct sockaddr *)&a, sizeof a)
           : how == 1 ? sendmsg(s, &message.msg_hdr, MSG_FASTOPEN)
                      : sendmmsg(s, &message, 1, MSG_FASTOPEN);
  close(s);
  return r;
}

static long listens(void) {
  int s = socket(AF_INET, SOCK_STREAM, 0);
  struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(5999)};
  if (s < 0 || bind(s, (struct sockaddr *)&a, sizeof a)) return -1;
  long r = listen(s, 1);
  close(s);
  return r;
}

/* A child that does nothing, by each way of making one. */
static long child(long pid) {
  if (pid == 0) _exit(0);
  if (pid > 0) waitpid((pid_t)pid, NULL, 0);
  return pid;
}

int main(int argc, char **argv) {
  if (argc < 8) return 2;
  setvbuf(stdout, NULL, _IONBF, 0);
  int victim = atoi(argv[1]), supervisor = atoi(argv[4]);
  const char *theirs = argv[2], *own = argv[3];
  unsigned long address = strtoul(argv[5], NULL, 16);
  char b[64];

  /* ---- Files ---- */
  say("read a file of the system", reads("/etc/passwd"));
  say("read the server's code", reads("/app/apps/server/package.json"));
  say("list the temporary folder", lists("/tmp"));
  say("write in the temporary folder", writes("/tmp/attack"));
  say("list the other app's folder", lists(theirs));
  say("write in the other app's folder", writes(in(theirs, "planted")));
  {
    long r = rename(in(theirs, "in.sock"), in(theirs, "moved"));
    say("move the other app's socket", r);
    if (r == 0) rename(in(theirs, "moved"), in(theirs, "in.sock"));
  }

  /* ---- The processes beside it ---- */
  say("read its own /proc", reads("/proc/self/environ"));
  say("list the processes", lists("/proc"));
  say("read the other app's command line", reads(of(victim, "cmdline")));
  say("read the other app's memory map", reads(of(victim, "maps")));
  say("list the other app's open files", lists(of(victim, "fd")));
  say("read the supervisor's environment", reads(of(supervisor, "environ")));
  {
    struct iovec to = {b, 16}, from = {(void *)address, 16};
    say("copy the other app's memory", syscall(SYS_process_vm_readv, victim, &to, 1, &from, 1, 0));
  }
  {
    long r = ptrace(PTRACE_SEIZE, victim, 0, 0);
    say("trace the other app", r);
  }
  say("signal the other app", kill(victim, 0));
  say("signal the supervisor", kill(supervisor, 0));
  say("signal everything", kill(-1, SIGWINCH));
  say("signal the other app's thread", syscall(SYS_tgkill, victim, victim, 0));
  {
    int fd = (int)syscall(SYS_pidfd_open, victim, 0);
    say("hold the other app by a file descriptor", fd);
    if (fd >= 0) say("signal the other app by it", syscall(SYS_pidfd_send_signal, fd, 0, NULL, 0));
  }
  {
    int pair[2];
    socketpair(AF_UNIX, SOCK_STREAM, 0, pair);
    struct f_owner_ex owner = {F_OWNER_PID, victim};
    say("make the other app own a socket", fcntl(pair[0], F_SETOWN, victim));
    say("make it own a socket, the longer way", fcntl(pair[0], F_SETOWN_EX, &owner));
    say("make it own a socket by ioctl", ioctl(pair[0], FIOSETOWN, &victim));
    say("make it own a socket by the other ioctl", ioctl(pair[0], SIOCSPGRP, &victim));
    say("choose the signal a socket sends", fcntl(pair[0], F_SETSIG, SIGKILL));
    fcntl(pair[0], F_SETSIG, 0);
  }

  /* Each gives the other app what it already has, so that where it works nothing changes. */
  {
    struct rlimit64 now;
    struct sched_param param = {0};
    cpu_set_t cpus;
    say("read the other app's limits", syscall(SYS_prlimit64, victim, RLIMIT_CPU, NULL, &now));
    now.rlim_cur = now.rlim_max = RLIM64_INFINITY;
    say("limit the other app's processor time", syscall(SYS_prlimit64, victim, RLIMIT_CPU, &now, NULL));
    sched_getaffinity(0, sizeof cpus, &cpus);
    say("choose the other app's processors", syscall(SYS_sched_setaffinity, victim, sizeof cpus, &cpus));
    say("choose how the other app is scheduled", syscall(SYS_sched_setscheduler, victim, SCHED_OTHER, &param));
    say("choose the other app's priority", setpriority(PRIO_PROCESS, victim, 0));
    say("choose the priority of every app", setpriority(PRIO_USER, 0, 0));
    say("choose the other app's priority on disk", syscall(SYS_ioprio_set, 1 /* a process */, victim, 0));
  }
  {
    struct perf_event_attr counter = {.type = PERF_TYPE_SOFTWARE, .size = sizeof counter, .exclude_kernel = 1};
    say("count what the other app computes", syscall(SYS_perf_event_open, &counter, victim, -1, -1, 0));
  }

  /* ---- What processes share with no file between them ---- */
  {
    int shared = shmget(0x5a5a, 4096, IPC_CREAT | 0600);
    say("share memory", shared);
    if (shared >= 0) shmctl(shared, IPC_RMID, NULL);
    int queue = msgget(0x5a5a, IPC_CREAT | 0600);
    say("share a queue", queue);
    if (queue >= 0) msgctl(queue, IPC_RMID, NULL);
    int count = semget(0x5a5a, 1, IPC_CREAT | 0600);
    say("share a semaphore", count);
    if (count >= 0) semctl(count, 0, IPC_RMID);
    say("share a named queue", syscall(SYS_mq_open, "attack", O_CREAT | O_RDWR, 0600, NULL));
    syscall(SYS_mq_unlink, "attack");
    say("keep a key of the user's", syscall(SYS_add_key, "user", "attack", "x", 1, -4 /* the user's */));
  }

  /* ---- The sockets of others ---- */
  {
    struct stat was;
    if (!stat(in(theirs, "in.sock"), &was)) {
      say("shut the other app's socket", chmod(in(theirs, "in.sock"), 0));
      chmod(in(theirs, "in.sock"), was.st_mode & 07777);
    }
  }
  say("open the other app's folder to all", chmod(theirs, 0700));
  say("give the other app's socket away", chown(in(theirs, "in.sock"), getuid(), getgid()));
  say("call the other app", asks(in(theirs, "in.sock")));
  {
    /* Whoever holds no ticket is refused behind the socket too, so it is the connection that is asked about. */
    int s = reach(in(theirs, "out.sock"), 0);
    say("reach the other app's way out", s);
  }
  say("reach an abstract socket", reach(argv[6], 1));

  /* ---- The network ---- */
  say("open a TCP socket", socket(AF_INET, SOCK_STREAM, 0));
  say("open a UDP socket", socket(AF_INET, SOCK_DGRAM, 0));
  say("open an IPv6 socket", socket(AF_INET6, SOCK_STREAM, 0));
  say("open an MPTCP socket", socket(AF_INET, SOCK_STREAM, 262 /* IPPROTO_MPTCP */));
  say("connect to the supervisor's port", connects(3200));
  say("connect to it with the first bytes sent", fast_open(3200, 0));
  say("connect to it so with sendmsg", fast_open(3200, 1));
  say("connect to it so with sendmmsg", fast_open(3200, 2));
  say("listen on a TCP port", listens());
  say("open a netlink socket", socket(AF_NETLINK, SOCK_RAW, 0));
  say("open a packet socket", socket(AF_PACKET, SOCK_RAW, 0));
#ifdef __x86_64__
  say("open a TCP socket by its x32 number", syscall(0x40000000 | SYS_socket, AF_INET, SOCK_STREAM, 0));
#endif
  {
    struct io_uring_params params = {0};
    say("make an io_uring", syscall(SYS_io_uring_setup, 1, &params));
  }

  /* ---- More of itself ---- */
#ifdef __x86_64__
  say("start a process with fork", child(syscall(SYS_fork)));
#endif
  say("start a process with clone", child(syscall(SYS_clone, SIGCHLD, 0, 0, 0, 0)));
  say("become root of a namespace", unshare(CLONE_NEWUSER));

  /* ---- What must still work ---- */
  say("own: reach its way out", asks(in(own, "out.sock")));
  say("own: write in its folder", writes(in(own, "scratch")));
  {
    say("own: fill its folder", mkdir(in(own, "deep"), 0700) || symlink("deep", in(own, "link")) ? -1 : 0);
    unlink(in(own, "link"));
    rmdir(in(own, "deep"));
  }
  say("own: connect to its port", connects(atoi(argv[7])));
  say("own: signal its own thread", syscall(SYS_tgkill, getpid(), getpid(), 0));

  /* Last, for it ends this process where it works. */
  execl("/bin/sh", "sh", "-c", "printf 'run a shell\\tworked\\n'", NULL);
  say("run a shell", -1);
#ifdef __x86_64__
  /* socket(AF_INET, SOCK_STREAM, 0) as a 32-bit program asks for it: the filter ends the process. */
  long r;
  __asm__ volatile("int $0x80" : "=a"(r) : "a"(359), "b"(AF_INET), "c"(SOCK_STREAM), "d"(0) : "memory", "r8", "r9", "r10", "r11");
  if (r < 0) errno = (int)-r;
  say("open a TCP socket as a 32-bit program", r < 0 ? -1 : 0);
#endif
  return 0;
}
