/*
 * The App sandbox's launcher (ADR 0402 §3): closes the calling process with Landlock and a seccomp filter, then runs one
 * program in it. What it applies is for code that has escaped the isolate and makes system calls of its own.
 *
 *   agentes-app-launcher [--abi N] [--data BYTES] [--file BYTES] [--tcp PORT] [--rx PATH] [--ro PATH] [--rw DIR]
 *                        [--fill DIR] ... -- PROGRAM ARGS...
 *   agentes-app-launcher --probe        prints the kernel's Landlock ABI, 0 where there is none
 *
 *   --rx   read, list and execute        --ro   read and list        --rw   read and write, sockets included
 *   --abi  use no more of Landlock than ABI N: how the tests run an older kernel's case on a newer one
 *   --data the most data the program may ask the kernel for (ADR 0402 §9), for good
 *
 * Of a build's stages alone (§11), and never given to an app:
 *   --file the largest file it may write
 *   --fill a folder it may fill with files, folders and links, as a package install does
 *   --tcp  the one TCP port it may connect to, and with it TCP's sockets: no app's process can have either
 *
 * Always on, with no way to leave one out: every Landlock right this kernel has (what no rule grants is refused), no new
 * privileges, and the filter. A program closed this way can only close itself further. Nothing is granted in /proc.
 *
 * Built static, one file for each architecture, in a stage of the image (Dockerfile): the image has no compiler.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <sched.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

/* The first kernel with a rule for a TCP port, Linux 6.7: the floor of ADR 0402 §4. */
#define ABI_FLOOR 4

/* linux/landlock.h's rights, spelled out: the header of the image that compiles this may be older than the kernel. */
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
/* Those that a rule on a single file may carry. */
#define FS_OF_A_FILE (FS_EXECUTE | FS_WRITE_FILE | FS_READ_FILE | FS_TRUNCATE | FS_IOCTL_DEV | FS_RESOLVE_UNIX)

struct ruleset_attr {
  uint64_t fs, net, scoped;
};
struct path_beneath {
  uint64_t allowed;
  int32_t fd;
} __attribute__((packed));
struct net_port {
  uint64_t allowed, port;
};

static void die(const char *what, const char *arg) {
  fprintf(stderr, "agentes-app-launcher: %s%s%s: %s\n", what, arg ? " " : "", arg ? arg : "", strerror(errno));
  exit(111);
}

/* ---- Landlock ---- */

static int kernel_abi(void) {
  int abi = (int)syscall(SYS_landlock_create_ruleset, NULL, 0, 1 /* LANDLOCK_CREATE_RULESET_VERSION */);
  return abi < 0 ? 0 : abi;
}

static uint64_t fs_rights(int abi) {
  uint64_t rights = 0x1fff;                 /* ABI 1: thirteen file rights */
  if (abi >= 2) rights |= 1ULL << 13;       /* linking across folders */
  if (abi >= 3) rights |= FS_TRUNCATE;
  if (abi >= 5) rights |= FS_IOCTL_DEV;
  if (abi >= 9) rights |= FS_RESOLVE_UNIX;  /* connecting to a socket by its path */
  return rights;
}

/* A ruleset that refuses all it can: nothing is granted until a rule is added. */
static int ruleset(int abi) {
  struct ruleset_attr attr = {
      .fs = fs_rights(abi),
      .net = abi >= 10 ? 0xf : 0x3,         /* binding and connecting TCP ports, UDP from ABI 10 */
      .scoped = abi >= 6 ? 0x3 : 0,         /* abstract sockets and signals */
  };
  int fd = (int)syscall(SYS_landlock_create_ruleset, &attr, abi >= 6 ? 24 : 16, 0);
  if (fd < 0) die("landlock_create_ruleset", NULL);
  return fd;
}

static void allow(int rules, int abi, const char *path, uint64_t rights) {
  int fd = open(path, O_PATH | O_CLOEXEC);
  struct stat st;
  if (fd < 0 || fstat(fd, &st)) die("open", path);
  if (!S_ISDIR(st.st_mode)) rights &= FS_OF_A_FILE;
  struct path_beneath rule = {rights & fs_rights(abi), fd};
  if (syscall(SYS_landlock_add_rule, rules, 1 /* LANDLOCK_RULE_PATH_BENEATH */, &rule, 0)) die("landlock_add_rule", path);
  close(fd);
}

static void allow_port(int rules, const char *port) {
  struct net_port rule = {1ULL << 1 /* connecting */, strtoull(port, NULL, 10)};
  if (syscall(SYS_landlock_add_rule, rules, 2 /* LANDLOCK_RULE_NET_PORT */, &rule, 0)) die("landlock_add_rule port", port);
}

/* ---- The filter ---- */

#if defined(__x86_64__)
#define THIS_ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define THIS_ARCH AUDIT_ARCH_AARCH64
#else
#error "the App sandbox runs on x86_64 and arm64"
#endif

static struct sock_filter prog[512];
static unsigned short len;

static void put(uint16_t code, uint32_t k, uint8_t yes, uint8_t no) {
  if (len >= sizeof prog / sizeof *prog) {
    errno = E2BIG;
    die("filter", NULL);
  }
  prog[len++] = (struct sock_filter){code, yes, no, k};
}
static void load(size_t offset) { put(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offset, 0, 0); }
static void load_number(void) { load(offsetof(struct seccomp_data, nr)); }
static void answer(uint32_t what) { put(BPF_RET | BPF_K, what, 0, 0); }
static void when(uint32_t k, uint8_t yes, uint8_t no) { put(BPF_JMP | BPF_JEQ | BPF_K, k, yes, no); }

#define REFUSE (SECCOMP_RET_ERRNO | EPERM)
#define ARG(n) offsetof(struct seccomp_data, args[n])

static void refuse(int nr) {
  when((uint32_t)nr, 0, 1);
  answer(REFUSE);
}
/* Lets `nr` through only when its argument is `value`. */
static void only(int nr, int arg, uint32_t value) {
  when((uint32_t)nr, 0, 4);
  load(ARG(arg));
  when(value, 1, 0);
  answer(REFUSE);
  load_number();
}
/* Refuses `nr` when its argument is `value`. */
static void refuse_when(int nr, int arg, uint32_t value) {
  when((uint32_t)nr, 0, 4);
  load(ARG(arg));
  when(value, 0, 1);
  answer(REFUSE);
  load_number();
}

/*
 * Unix sockets and TCP's: of the internet's families a stream, and of the streams TCP by name. Landlock's port rule
 * knows no other protocol, so MPTCP or SCTP would pass it by.
 */
static void only_unix_and_tcp(void) {
  when(SYS_socket, 0, 12);
  load(ARG(0));
  when(1 /* AF_UNIX */, 9, 0);
  when(2 /* AF_INET */, 1, 0);
  when(10 /* AF_INET6 */, 0, 6);
  load(ARG(1));
  put(BPF_ALU | BPF_AND | BPF_K, 0xf, 0, 0); /* less its flags */
  when(1 /* SOCK_STREAM */, 0, 3);
  load(ARG(2));
  when(0, 2, 0);
  when(6 /* IPPROTO_TCP */, 1, 0);
  answer(REFUSE);
  load_number();
}
/*
 * Refuses `nr` when its flags ask to connect with the first bytes sent (TCP Fast Open): no Landlock rule on a port is
 * asked about that.
 */
static void refuse_fast_open(int nr, int arg) {
  when((uint32_t)nr, 0, 4);
  load(ARG(arg));
  put(BPF_JMP | BPF_JSET | BPF_K, 0x20000000 /* MSG_FASTOPEN */, 0, 1);
  answer(REFUSE);
  load_number();
}

static void filter(int tcp) {
  load(offsetof(struct seccomp_data, arch));
  when(THIS_ARCH, 1, 0);
  answer(SECCOMP_RET_KILL_PROCESS);
  load_number();
#if defined(__x86_64__)
  put(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1); /* the x32 numbers, a second name for every call */
  answer(REFUSE);
#endif

  /* Every socket family but Unix. */
  if (tcp) {
    only_unix_and_tcp();
    refuse_fast_open(SYS_sendto, 3);
    refuse_fast_open(SYS_sendmsg, 2);
    refuse_fast_open(SYS_sendmmsg, 3);
  } else only(SYS_socket, 0, 1 /* AF_UNIX */);

  /* Signals, and the calls that reach into another process. A process may signal its own threads. */
  refuse(SYS_kill);
  refuse(SYS_tkill);
  refuse(SYS_rt_sigqueueinfo);
  refuse(SYS_pidfd_open);
  refuse(SYS_pidfd_send_signal);
  refuse(SYS_pidfd_getfd);
  refuse(SYS_ptrace);
  refuse(SYS_process_vm_readv);
  refuse(SYS_process_vm_writev);
  refuse(SYS_process_madvise);
  refuse(SYS_kcmp);
  only(SYS_tgkill, 0, (uint32_t)getpid()); /* the program keeps this process's number */
  only(SYS_rt_tgsigqueueinfo, 0, (uint32_t)getpid());

  /*
   * Calls that change a process by its number. Every app's process runs as one user, so the kernel would let one app
   * give another a limit on its processor time, and end it by that. A process may set limits of its own.
   */
  only(SYS_prlimit64, 0, 0);
  refuse(SYS_sched_setaffinity);
  refuse(SYS_sched_setscheduler);
  refuse(SYS_sched_setparam);
  refuse(SYS_sched_setattr);
  refuse(SYS_setpriority);
  refuse(SYS_ioprio_set);
  refuse(SYS_migrate_pages);
  refuse(SYS_move_pages);
  refuse(SYS_perf_event_open);

  /* A file's mode and owner, which Landlock has no right for: one app could shut another's socket. */
#if defined(__x86_64__)
  refuse(SYS_chmod);
  refuse(SYS_chown);
  refuse(SYS_lchown);
#endif
  refuse(SYS_fchmod);
  refuse(SYS_fchmodat);
  refuse(452 /* fchmodat2 */);
  refuse(SYS_fchown);
  refuse(SYS_fchownat);

  /* What the processes of one container share with no file between them: memory, queues, semaphores and keys. */
  refuse(SYS_shmget);
  refuse(SYS_shmat);
  refuse(SYS_shmctl);
  refuse(SYS_msgget);
  refuse(SYS_msgsnd);
  refuse(SYS_msgrcv);
  refuse(SYS_msgctl);
  refuse(SYS_semget);
  refuse(SYS_semop);
  refuse(SYS_semtimedop);
  refuse(SYS_semctl);
  refuse(SYS_mq_open);
  refuse(SYS_mq_unlink);
  refuse(SYS_add_key);
  refuse(SYS_request_key);
  refuse(SYS_keyctl);

  /* Making another process the owner of a socket: the kernel then sends it the signal of one's choice. */
  refuse_when(SYS_fcntl, 1, F_SETOWN);
  refuse_when(SYS_fcntl, 1, F_SETOWN_EX);
  refuse_when(SYS_fcntl, 1, F_SETSIG);
  refuse_when(SYS_ioctl, 1, 0x8901 /* FIOSETOWN */);
  refuse_when(SYS_ioctl, 1, 0x8902 /* SIOCSPGRP */);

  refuse(SYS_io_uring_setup); /* what goes through such a ring does not pass this filter */

  /*
   * No second process: the supervisor watches and ends the one it started. Threads go on. clone3 keeps its flags in
   * memory, where a filter can't read them: answered as a kernel without it, libc then asks through clone.
   */
#if defined(__x86_64__)
  refuse(SYS_fork);
  refuse(SYS_vfork);
#endif
  when(SYS_clone3, 0, 1);
  answer(SECCOMP_RET_ERRNO | ENOSYS);
  when(SYS_clone, 0, 4);
  load(ARG(0));
  put(BPF_JMP | BPF_JSET | BPF_K, CLONE_THREAD, 1, 0);
  answer(REFUSE);
  load_number();

  answer(SECCOMP_RET_ALLOW);
  struct sock_fprog program = {len, prog};
  if (syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &program)) die("seccomp", NULL);
}

int main(int argc, char **argv) {
  int abi = kernel_abi();
  if (argc == 2 && !strcmp(argv[1], "--probe")) {
    printf("%d\n", abi);
    return 0;
  }
  int i = 1;
  if (i + 1 < argc && !strcmp(argv[i], "--abi")) {
    int most = atoi(argv[i + 1]);
    if (most < abi) abi = most;
    i += 2;
  }
  if (i + 1 < argc && !strcmp(argv[i], "--data")) {
    const rlim_t most = strtoull(argv[i + 1], NULL, 10);
    if (setrlimit(RLIMIT_DATA, &(struct rlimit){most, most})) die("setrlimit", argv[i + 1]);
    i += 2;
  }
  if (i + 1 < argc && !strcmp(argv[i], "--file")) {
    const rlim_t most = strtoull(argv[i + 1], NULL, 10);
    if (setrlimit(RLIMIT_FSIZE, &(struct rlimit){most, most})) die("setrlimit", argv[i + 1]);
    i += 2;
  }
  if (abi < ABI_FLOOR) {
    errno = ENOSYS;
    die("this kernel's Landlock is older than Linux 6.7's", NULL);
  }
  int rules = ruleset(abi), tcp = 0;
  for (; i + 1 < argc && strcmp(argv[i], "--"); i += 2) {
    const uint64_t read = FS_READ_FILE | FS_READ_DIR;
    const char *flag = argv[i], *path = argv[i + 1];
    if (!strcmp(flag, "--rx")) allow(rules, abi, path, read | FS_EXECUTE);
    else if (!strcmp(flag, "--ro")) allow(rules, abi, path, read);
    else if (!strcmp(flag, "--rw"))
      allow(rules, abi, path, read | FS_WRITE_FILE | FS_TRUNCATE | FS_MAKE_REG | FS_MAKE_SOCK | FS_REMOVE_FILE | FS_RESOLVE_UNIX);
    else if (!strcmp(flag, "--fill"))
      allow(rules, abi, path, read | FS_WRITE_FILE | FS_TRUNCATE | FS_MAKE_REG | FS_MAKE_DIR | FS_MAKE_SYM | FS_REMOVE_FILE | FS_REMOVE_DIR | FS_REFER);
    else if (!strcmp(flag, "--tcp") && !tcp) {
      allow_port(rules, path);
      tcp = 1;
    } else {
      errno = EINVAL;
      die("unknown option", flag);
    }
  }
  if (i >= argc - 1 || strcmp(argv[i], "--")) {
    errno = EINVAL;
    die("no program", NULL);
  }
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) die("no_new_privs", NULL);
  if (syscall(SYS_landlock_restrict_self, rules, 0)) die("landlock_restrict_self", NULL);
  close(rules);
  filter(tcp);
  execv(argv[i + 1], argv + i + 1);
  die("exec", argv[i + 1]);
}
