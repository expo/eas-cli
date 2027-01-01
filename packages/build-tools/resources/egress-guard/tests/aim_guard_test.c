// Exercise the required dylib through a fresh environment on the host.
#include <arpa/inet.h>
#include <dlfcn.h>
#include <errno.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <unistd.h>

static void check(int ok, const char *description) {
  if (!ok) {
    fprintf(stderr, "%s (errno %d)\n", description, errno);
    exit(EXIT_FAILURE);
  }
}

static struct sockaddr_in v4(uint32_t address, int port) {
  struct sockaddr_in addr = {0};
  addr.sin_len = sizeof addr;
  addr.sin_family = AF_INET;
  addr.sin_port = htons(port);
  addr.sin_addr.s_addr = htonl(address);
  return addr;
}

static int listen_on_loopback(int port) {
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  check(fd >= 0, "could not create fixture socket");
  struct sockaddr_in addr = v4(INADDR_LOOPBACK, port);
  check(bind(fd, (struct sockaddr *)&addr, sizeof addr) == 0, "could not bind fixture socket");
  check(listen(fd, 8) == 0, "could not start fixture listener");
  return fd;
}

static void verify_guard(int unlisted_port) {
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  check(fd >= 0, "could not create guarded TCP socket");
  struct sockaddr_in proxy = v4(INADDR_LOOPBACK, 8898);
  check(connect(fd, (struct sockaddr *)&proxy, sizeof proxy) == 0, "relay TCP was blocked");
  close(fd);

  fd = socket(AF_INET6, SOCK_STREAM, 0);
  check(fd >= 0, "could not create guarded IPv6 socket");
  struct sockaddr_in6 mapped = {0};
  mapped.sin6_len = sizeof mapped;
  mapped.sin6_family = AF_INET6;
  mapped.sin6_port = htons(8898);
  check(inet_pton(AF_INET6, "::ffff:127.0.0.1", &mapped.sin6_addr) == 1, "bad fixture address");
  check(connect(fd, (struct sockaddr *)&mapped, sizeof mapped) == 0, "mapped relay TCP was blocked");
  close(fd);

  fd = socket(AF_INET, SOCK_STREAM, 0);
  check(fd >= 0, "could not create guarded TCP socket");
  struct sockaddr_in unlisted = v4(INADDR_LOOPBACK, unlisted_port);
  check(connect(fd, (struct sockaddr *)&unlisted, sizeof unlisted) == -1 && errno == ECONNREFUSED,
        "unlisted loopback TCP escaped the guard");
  struct sockaddr_in upstream = v4(INADDR_ANY, 8899);
  check(bind(fd, (struct sockaddr *)&upstream, sizeof upstream) == -1 && errno == EACCES,
        "guest bound the upstream port");
  close(fd);

  fd = socket(AF_INET6, SOCK_STREAM, 0);
  check(fd >= 0, "could not create guarded IPv6 socket");
  check(bind(fd, (struct sockaddr *)&mapped, sizeof mapped) == -1 && errno == EACCES,
        "guest bound the mapped relay port");
  close(fd);

  fd = socket(AF_INET, SOCK_DGRAM, 0);
  check(fd >= 0, "could not create guarded UDP socket");
  check(sendto(fd, "probe", 5, 0, (struct sockaddr *)&proxy, sizeof proxy) == -1 &&
            errno == ECONNREFUSED,
        "UDP escaped through the relay port");

  struct sockaddr_in queue = v4(INADDR_LOOPBACK, 0);
  socklen_t len = sizeof queue;
  check(bind(fd, (struct sockaddr *)&queue, sizeof queue) == 0, "could not bind a DHCP queue");
  check(getsockname(fd, (struct sockaddr *)&queue, &len) == 0, "missing DHCP queue port");
  struct timeval timeout = {.tv_sec = 1};
  check(setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout) == 0,
        "could not set the DHCP receive timeout");
  int sender = socket(AF_INET, SOCK_DGRAM, 0);
  check(sender >= 0, "could not create fixture DHCP sender");
  uint8_t reply[16 + 240] = {0};
  reply[16] = 2;
  check(sendto(sender, reply, sizeof reply, 0, (struct sockaddr *)&queue, sizeof queue) == -1 &&
            errno == ECONNREFUSED,
        "guest DHCP payload escaped the guard");
  typedef ssize_t (*deliver_dhcp_fn)(int, uint16_t, const uint8_t *, size_t);
  deliver_dhcp_fn deliver_dhcp = (deliver_dhcp_fn)dlsym(RTLD_DEFAULT, "eg_aim_deliver_dhcp");
  check(deliver_dhcp != NULL, "missing host DHCP queue function");
  check(deliver_dhcp(sender, 8899, reply, sizeof reply) == -1 && errno == EINVAL,
        "host DHCP reply reached a reserved port");
  check(deliver_dhcp(sender, ntohs(queue.sin_port), reply, sizeof reply) == sizeof reply,
        "host DHCP reply was blocked");
  uint8_t received[sizeof reply];
  check(recv(fd, received, sizeof received, 0) == sizeof received &&
            memcmp(reply, received, sizeof reply) == 0,
        "host DHCP reply did not reach the queue");
  close(sender);
  close(fd);
}

int main(int argc, char **argv) {
  check(argc == 3, "expected test mode and argument");
  if (strcmp(argv[1], "host") == 0) {
    int proxy = listen_on_loopback(8898);
    int unlisted = listen_on_loopback(0);
    struct sockaddr_in addr;
    socklen_t len = sizeof addr;
    check(getsockname(unlisted, (struct sockaddr *)&addr, &len) == 0, "missing fixture port");
    char port[16];
    snprintf(port, sizeof port, "%d", ntohs(addr.sin_port));
    pid_t pid = fork();
    check(pid >= 0, "could not start guarded test");
    if (pid == 0) {
      close(proxy);
      close(unlisted);
      char *args[] = {argv[2], "guarded", port, NULL};
      char *env[] = {"EAS_EGRESS_GUARD_MODE=log", NULL};
      execve(argv[2], args, env);
      _exit(EXIT_FAILURE);
    }
    int status;
    check(waitpid(pid, &status, 0) == pid && WIFEXITED(status) && WEXITSTATUS(status) == 0,
          "guarded test failed");
    return 0;
  }
  verify_guard(atoi(argv[2]));
  if (strcmp(argv[1], "guarded") == 0) {
    char *args[] = {argv[0], "reexec", argv[2], NULL};
    char *env[] = {NULL};
    execve(argv[0], args, env);
    check(0, "fresh-environment exec failed");
  }
  return 0;
}
