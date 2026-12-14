// peak: runs a command and, when it ends, writes its peak memory and CPU time to stderr.
// A child's high-water mark starts at its parent's size, so a small parent is what makes the number the child's own.
#define _GNU_SOURCE
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>
static pid_t child;
static void pass(int s) { if (child > 0) kill(child, s); }
int main(int argc, char **argv) {
  if (argc < 2) return 111;
  child = fork();
  if (child == 0) { execvp(argv[1], argv + 1); perror("peak: exec"); _exit(127); }
  signal(SIGTERM, pass); signal(SIGINT, pass);
  int st = 0; struct rusage ru;
  while (wait4(child, &st, 0, &ru) < 0) {}
  dprintf(2, "\nPEAK_KB=%ld USER_MS=%ld SYS_MS=%ld\n", ru.ru_maxrss, ru.ru_utime.tv_sec * 1000 + ru.ru_utime.tv_usec / 1000, ru.ru_stime.tv_sec * 1000 + ru.ru_stime.tv_usec / 1000);
  if (WIFSIGNALED(st)) { signal(WTERMSIG(st), SIG_DFL); kill(getpid(), WTERMSIG(st)); }
  return WEXITSTATUS(st);
}
