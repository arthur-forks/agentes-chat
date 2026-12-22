// cage: closes the calling process with Landlock and a seccomp filter, then runs a command in it.
// A throwaway stand-in for the helper the App sandbox would use to start one app's process.
//   cage [--best | --scope --unix --net] [--ptracer-any] [--seccomp inet|strict|tcp]
//        [--rx DIR] [--ro DIR] [--rf FILE] [--rw DIR] [--rwd DIR] [--connect PATH] [--tcp PORT] [--self-proc] -- cmd args...
// Added for the arm64 measurements: --more, which also refuses the ways round the filter that take no signal call and
// no socket call: a file descriptor's owner (fcntl F_SETOWN, F_SETOWN_EX, F_SETSIG, ioctl FIOSETOWN, SIOCSPGRP), which
// has the kernel send a signal of one's choice, and io_uring, which opens sockets of its own.
// Added for the build measurements: --rwd (a folder the process may fill with folders, links and renames, as a
// package install does), --tcp PORT (the one TCP port it may connect to) and the seccomp level "tcp" (Unix sockets
// and TCP streams only).
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#define FS_EXECUTE (1ULL << 0)
#define FS_WRITE_FILE (1ULL << 1)
#define FS_READ_FILE (1ULL << 2)
#define FS_READ_DIR (1ULL << 3)
#define FS_REMOVE_DIR (1ULL << 4)
#define FS_REMOVE_FILE (1ULL << 5)
#define FS_MAKE_DIR (1ULL << 7)
#define FS_MAKE_REG (1ULL << 8)
#define FS_MAKE_SOCK (1ULL << 9)
#define FS_MAKE_SYM (1ULL << 12)
#define FS_REFER (1ULL << 13)
#define FS_TRUNCATE (1ULL << 14)
#define FS_IOCTL_DEV (1ULL << 15)
#define FS_RESOLVE_UNIX (1ULL << 16)
#define FILE_RIGHTS (FS_EXECUTE | FS_WRITE_FILE | FS_READ_FILE | FS_TRUNCATE | FS_IOCTL_DEV | FS_RESOLVE_UNIX)

struct ruleset_attr { uint64_t fs, net, scoped; };
struct path_beneath { uint64_t allowed; int32_t fd; } __attribute__((packed));
struct net_port { uint64_t allowed; uint64_t port; };

static int abi, rs = -1, want_scope, want_unix, want_net, best, off, more;
static uint64_t handled;

static void die(const char *what, const char *arg) { fprintf(stderr, "cage: %s %s: %s\n", what, arg ? arg : "", strerror(errno)); exit(111); }

static void ruleset(void) {
  if (rs >= 0 || off) return;
  abi = (int)syscall(SYS_landlock_create_ruleset, NULL, 0, 1);
  if (abi < 1 && best) { off = 1; fprintf(stderr, "cage: no Landlock here (%s): going on without it\n", strerror(errno)); return; }
  if (abi < 1) die("landlock", "not available");
  if (best) { want_scope = abi >= 6; want_unix = abi >= 9; want_net = abi >= 4; } // --best: whatever this kernel has
  if (getenv("CAGE_REPORT")) fprintf(stderr, "cage: Landlock ABI %d, scopes %s, Unix socket paths %s, network %s\n", abi, want_scope ? "on" : "off", want_unix ? "on" : "off", want_net ? "on" : "off");
  handled = abi >= 5 ? 0xffff : abi >= 3 ? 0x7fff : abi >= 2 ? 0x3fff : 0x1fff;
  if (want_unix) { if (abi < 9) { errno = ENOSYS; die("landlock", "--unix needs ABI 9"); } handled |= FS_RESOLVE_UNIX; }
  struct ruleset_attr a = { handled, 0, 0 };
  if (want_net) a.net = abi >= 10 ? 0xf : abi >= 4 ? 0x3 : 0;
  if (want_scope) { if (abi < 6) { errno = ENOSYS; die("landlock", "--scope needs ABI 6"); } a.scoped = 3; }
  rs = (int)syscall(SYS_landlock_create_ruleset, &a, abi >= 6 ? 24 : abi >= 4 ? 16 : 8, 0);
  if (rs < 0) die("landlock_create_ruleset", NULL);
}

static void rule(const char *path, uint64_t acc) {
  ruleset();
  if (off) return;
  int fd = open(path, O_PATH | O_CLOEXEC);
  if (fd < 0) die("open", path);
  struct stat st;
  fstat(fd, &st);
  if (!S_ISDIR(st.st_mode)) acc &= FILE_RIGHTS;
  struct path_beneath pb = { acc & handled, fd };
  if (syscall(SYS_landlock_add_rule, rs, 1, &pb, 0)) die("landlock_add_rule", path);
  close(fd);
}

static void tcp_rule(const char *port) {
  want_net = 1;
  ruleset();
  if (off) return;
  if (abi < 4) { errno = ENOSYS; die("landlock", "--tcp needs ABI 4"); }
  struct net_port np = { 1ULL << 1, (uint64_t)atoi(port) }; // connect only
  if (syscall(SYS_landlock_add_rule, rs, 2, &np, 0)) die("landlock_add_rule port", port);
}

#define LD(off) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, (off))
#define JEQ(k, jt, jf) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (k), (jt), (jf))
#define RET(v) BPF_STMT(BPF_RET | BPF_K, (v))
#define NR offsetof(struct seccomp_data, nr)
#define ARG0 offsetof(struct seccomp_data, args[0])
#define EPERM_ (SECCOMP_RET_ERRNO | 1)
#if defined(__x86_64__)
#define ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define ARCH AUDIT_ARCH_AARCH64
#endif

static void seccomp(const char *level) {
  struct sock_filter f[160];
  int n = 0;
  int tcp = !strcmp(level, "tcp");
  int strict = !strcmp(level, "strict") || tcp;
  f[n++] = (struct sock_filter)LD(offsetof(struct seccomp_data, arch));
  f[n++] = (struct sock_filter)JEQ(ARCH, 1, 0);
  f[n++] = (struct sock_filter)RET(SECCOMP_RET_KILL_PROCESS);
  f[n++] = (struct sock_filter)LD(NR);
#if defined(__x86_64__)
  f[n++] = (struct sock_filter)BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1); // the x32 numbers
  f[n++] = (struct sock_filter)RET(EPERM_);
#endif
  if (!strict) { // no internet sockets
    f[n++] = (struct sock_filter)JEQ(SYS_socket, 0, 5);
    f[n++] = (struct sock_filter)LD(ARG0);
    f[n++] = (struct sock_filter)JEQ(2, 1, 0);
    f[n++] = (struct sock_filter)JEQ(10, 0, 1);
    f[n++] = (struct sock_filter)RET(EPERM_);
    f[n++] = (struct sock_filter)LD(NR);
  } else { // only Unix sockets (and, for "tcp", TCP streams), no reaching another process
    if (tcp) {
      f[n++] = (struct sock_filter)JEQ(SYS_socket, 0, 9);
      f[n++] = (struct sock_filter)LD(ARG0);
      f[n++] = (struct sock_filter)JEQ(1, 6, 0);  // Unix
      f[n++] = (struct sock_filter)JEQ(2, 1, 0);  // IPv4: look at the type
      f[n++] = (struct sock_filter)JEQ(10, 0, 3); // IPv6: look at the type; anything else is refused
      f[n++] = (struct sock_filter)LD(offsetof(struct seccomp_data, args[1]));
      f[n++] = (struct sock_filter)BPF_STMT(BPF_ALU | BPF_AND | BPF_K, 0xf);
      f[n++] = (struct sock_filter)JEQ(1, 1, 0);  // a stream
      f[n++] = (struct sock_filter)RET(EPERM_);
      f[n++] = (struct sock_filter)LD(NR);
    } else {
      f[n++] = (struct sock_filter)JEQ(SYS_socket, 0, 4);
      f[n++] = (struct sock_filter)LD(ARG0);
      f[n++] = (struct sock_filter)JEQ(1, 1, 0);
      f[n++] = (struct sock_filter)RET(EPERM_);
      f[n++] = (struct sock_filter)LD(NR);
    }
    int deny[] = { SYS_ptrace, SYS_process_vm_readv, SYS_process_vm_writev, SYS_kill, SYS_tkill, SYS_rt_sigqueueinfo,
                   SYS_pidfd_open, SYS_pidfd_send_signal, SYS_pidfd_getfd, SYS_kcmp, SYS_process_madvise, -1 };
    for (int i = 0; deny[i] >= 0; i++) { f[n++] = (struct sock_filter)JEQ(deny[i], 0, 1); f[n++] = (struct sock_filter)RET(EPERM_); }
    int own[] = { SYS_tgkill, SYS_rt_tgsigqueueinfo, -1 }; // a process may signal its own threads
    for (int i = 0; own[i] >= 0; i++) {
      f[n++] = (struct sock_filter)JEQ(own[i], 0, 4);
      f[n++] = (struct sock_filter)LD(ARG0);
      f[n++] = (struct sock_filter)JEQ(getpid(), 1, 0);
      f[n++] = (struct sock_filter)RET(EPERM_);
      f[n++] = (struct sock_filter)LD(NR);
    }
  }
  if (more) {
    static const struct { int nr; int n; uint32_t v[3]; } by[] = { { SYS_fcntl, 3, { 8, 10, 15 } }, { SYS_ioctl, 2, { 0x8901, 0x8902, 0 } } };
    for (int i = 0; i < 2; i++) {
      f[n++] = (struct sock_filter)JEQ(by[i].nr, 0, by[i].n + 3);
      f[n++] = (struct sock_filter)LD(offsetof(struct seccomp_data, args[1]));
      for (int k = 0; k < by[i].n; k++) f[n++] = (struct sock_filter)JEQ(by[i].v[k], by[i].n - 1 - k, k == by[i].n - 1 ? 1 : 0);
      f[n++] = (struct sock_filter)RET(EPERM_);
      f[n++] = (struct sock_filter)LD(NR);
    }
    f[n++] = (struct sock_filter)JEQ(425, 0, 1); // io_uring_setup
    f[n++] = (struct sock_filter)RET(EPERM_);
  }
  f[n++] = (struct sock_filter)RET(SECCOMP_RET_ALLOW);
  struct sock_fprog prog = { (unsigned short)n, f };
  if (syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &prog)) die("seccomp", level);
}

int main(int argc, char **argv) {
  const char *sec = NULL;
  int i = 1, ptracer = 0;
  for (; i < argc && strcmp(argv[i], "--"); i++) {
    const char *o = argv[i];
    if (!strcmp(o, "--best")) best = 1;
    else if (!strcmp(o, "--more")) more = 1;
    else if (!strcmp(o, "--scope")) want_scope = 1;
    else if (!strcmp(o, "--unix")) want_unix = 1;
    else if (!strcmp(o, "--net")) want_net = 1;
    else if (!strcmp(o, "--ptracer-any")) ptracer = 1;
    else if (!strcmp(o, "--self-proc")) { char p[64]; snprintf(p, sizeof p, "/proc/%d", getpid()); rule(p, FS_READ_FILE | FS_READ_DIR); }
    else if (i + 1 >= argc) { errno = EINVAL; die("missing value for", o); }
    else if (!strcmp(o, "--seccomp")) sec = argv[++i];
    else if (!strcmp(o, "--rx")) rule(argv[++i], FS_EXECUTE | FS_READ_FILE | FS_READ_DIR);
    else if (!strcmp(o, "--ro")) rule(argv[++i], FS_READ_FILE | FS_READ_DIR);
    else if (!strcmp(o, "--rf")) rule(argv[++i], FS_READ_FILE);
    else if (!strcmp(o, "--rw")) rule(argv[++i], FS_READ_FILE | FS_READ_DIR | FS_WRITE_FILE | FS_MAKE_REG | FS_MAKE_SOCK | FS_REMOVE_FILE | FS_TRUNCATE | FS_RESOLVE_UNIX);
    else if (!strcmp(o, "--connect")) rule(argv[++i], FS_RESOLVE_UNIX);
    else if (!strcmp(o, "--rwd")) rule(argv[++i], FS_READ_FILE | FS_READ_DIR | FS_WRITE_FILE | FS_MAKE_REG | FS_MAKE_DIR | FS_REMOVE_FILE | FS_REMOVE_DIR | FS_MAKE_SYM | FS_REFER | FS_TRUNCATE);
    else if (!strcmp(o, "--tcp")) tcp_rule(argv[++i]);
    else { errno = EINVAL; die("unknown option", o); }
  }
  if (i >= argc - 1) { fprintf(stderr, "cage: no command\n"); return 111; }
  if (ptracer && prctl(PR_SET_PTRACER, PR_SET_PTRACER_ANY, 0, 0, 0)) { /* no Yama: nothing to open */ }
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) die("no_new_privs", NULL);
  if (rs >= 0 || want_scope || want_net || best) { ruleset(); if (!off && syscall(SYS_landlock_restrict_self, rs, 0)) die("landlock_restrict_self", NULL); }
  if (sec) seccomp(sec);
  execvp(argv[i + 1], argv + i + 1);
  die("exec", argv[i + 1]);
}
