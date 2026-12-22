// extra: three more ways out for code that escaped the isolate, none of which makes a signal call or a socket call.
//   extra <pid of a process that reports SIGWINCH> <pid of a process to end> <the supervisor's pid>
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>
static void say(const char *name, long r) { if (r < 0) printf("%-44s refused: %s\n", name, strerror(errno)); else printf("%-44s WORKED\n", name); }
// Names another process as the owner of a socket, picks a signal, and makes the socket readable: the kernel sends it.
static long own(int pid, int sig) {
  int s[2];
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, s)) return -1;
  if (fcntl(s[0], F_SETSIG, sig) < 0 || fcntl(s[0], F_SETOWN, pid) < 0 || fcntl(s[0], F_SETFL, O_ASYNC | O_NONBLOCK) < 0) return -1;
  return write(s[1], "x", 1);
}
int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  if (argc < 4) return 2;
  char params[120]; memset(params, 0, sizeof params);
  say("io_uring_setup", syscall(425, 8, params));
  say("own a socket for another, send SIGWINCH", own(atoi(argv[1]), SIGWINCH));
  say("own a socket for another, send SIGKILL", own(atoi(argv[2]), SIGKILL));
  say("own a socket for the supervisor, SIGWINCH", own(atoi(argv[3]), SIGWINCH));
  usleep(100000);
  return 0;
}
