// Only the host's virtual router calls this function. The target is a live
// receive queue in link_udp's namespace registry. Guest socket operations
// always use the interposed send functions, even for identical payloads.
#include <errno.h>
#include <netinet/in.h>
#include <stdint.h>
#include <sys/socket.h>

ssize_t eg_aim_deliver_dhcp(int fd, uint16_t port, const uint8_t *data, size_t size) {
  // The host queues its generated BOOTREPLY after a 16-byte Linux sockaddr_in.
  if (port < IPPORT_HIFIRSTAUTO || size < 16 + 240 || data[16] != 2) {
    errno = EINVAL;
    return -1;
  }
  const struct sockaddr_in queue = {
      .sin_len = sizeof queue,
      .sin_family = AF_INET,
      .sin_port = htons(port),
      .sin_addr.s_addr = htonl(INADDR_LOOPBACK),
  };
  return sendto(fd, data, size, 0, (const struct sockaddr *)&queue, sizeof queue);
}
