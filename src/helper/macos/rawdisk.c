/*
 * maskrom-studio-rawdisk: write an image to a raw disk on macOS and read it
 * back, without running as root.
 *
 *   maskrom-studio-rawdisk /dev/rdiskN SIZE [PROMPT]
 *
 * stdin   SIZE bytes of image data
 * stdout  the same SIZE bytes, read back from the disk after writing
 * stderr  "opened BLOCKSIZE DISKSIZE", then "written", one per line, and
 *         any error message
 *
 * The disk is opened by Apple's /usr/libexec/authopen, which is allowed to
 * open raw disks once the user has granted the right
 * sys.openfile.readwrite.<device> in the system's password dialog (the same
 * way Raspberry Pi Imager and Armbian Imager do it). This program asks for
 * that right, starts authopen with it and receives the open file descriptor
 * over a socket. It then holds a descriptor for that one disk and nothing
 * else: it never has administrator rights itself. One descriptor, opened
 * for reading and writing, serves the write and the read-back, so the user
 * is asked once.
 *
 * A raw disk only takes whole blocks. The data is collected into 1 MiB
 * pieces, and the last piece is filled with zeros up to the next block
 * boundary.
 *
 * Exit status: 0 done, 2 bad arguments, 3 the right was not granted,
 * 4 the disk could not be opened, 5 write error, 6 read error, 7 the image
 * data ended early (or, with --regions, was not as described below), 8 the
 * disk is smaller than the image.
 *
 *   maskrom-studio-rawdisk --regions /dev/rdiskN END [PROMPT]
 *
 * Writes pieces at given places instead of one image from the start (the
 * staged Windows layout on an SD card or NVMe drive, src/woa/stage-layout.ts):
 *
 * stdin   for each region a header of two little-endian 64-bit numbers,
 *         its byte offset on the disk and its length, then that many bytes;
 *         a header with length 0 ends the list. Offsets and lengths are
 *         whole blocks, no region ends past END, and END must fit the disk
 *         (checked before anything is written).
 * stdout  after all are written, every region read back from the disk, in
 *         the same order, without headers
 * stderr  as above
 *
 *   maskrom-studio-rawdisk --session /dev/rdiskN SIZE [PROMPT]
 *
 * The board's storage while the board shows it as a USB disk: requests on
 * stdin, answers on stdout, each with its length (32 bits, little endian) in
 * front, as src/usbdisk/frames.ts describes them. SIZE is the size the disk
 * must have. Nothing is written before the firmware on the disk has answered
 * with the token and the board of this session (docs/USB-DISK-AUTO.md of
 * gahingwoo/edk2-extras), read through the same descriptor, and never into a
 * region that answer protects or past the end.
 *
 * Written for Maskrom Studio; GPL-2.0-or-later like the rest of it.
 */

#include <Security/Authorization.h>
#include <Security/AuthorizationTags.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/disk.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <unistd.h>

#define AUTHOPEN "/usr/libexec/authopen"
#define CHUNK ((size_t)1 << 20)
/* More than the staged layout ever has (WinPE's used ranges, the image, two tables). */
#define MAX_REGIONS 65536

enum {
	EXIT_ARGS = 2,
	EXIT_AUTH = 3,
	EXIT_OPEN = 4,
	EXIT_WRITE = 5,
	EXIT_READ = 6,
	EXIT_INPUT = 7,
	EXIT_SMALL = 8,
};

/* Only whole raw disks: /dev/rdisk followed by digits. */
static int valid_device(const char *s)
{
	static const char prefix[] = "/dev/rdisk";
	size_t n = sizeof(prefix) - 1;

	if (strncmp(s, prefix, n) != 0 || s[n] == '\0')
		return 0;
	for (s += n; *s; s++)
		if (*s < '0' || *s > '9')
			return 0;
	return 1;
}

/* Read until count bytes have arrived or the input ends. */
static ssize_t read_full(int fd, unsigned char *buf, size_t count)
{
	size_t done = 0;

	while (done < count) {
		ssize_t n = read(fd, buf + done, count - done);

		if (n < 0) {
			if (errno == EINTR)
				continue;
			return -1;
		}
		if (n == 0)
			break;
		done += (size_t)n;
	}
	return (ssize_t)done;
}

static int write_full(int fd, const unsigned char *buf, size_t count)
{
	size_t done = 0;

	while (done < count) {
		ssize_t n = write(fd, buf + done, count - done);

		if (n < 0) {
			if (errno == EINTR)
				continue;
			return -1;
		}
		if (n == 0) {
			errno = EIO;
			return -1;
		}
		done += (size_t)n;
	}
	return 0;
}

/*
 * Ask for the right to open the device for reading and writing. macOS shows
 * its password dialog (or Touch ID) unless the right is already held.
 */
static int authorize(const char *device, const char *prompt, AuthorizationExternalForm *ext)
{
	char right[256];
	AuthorizationRef ref = NULL;
	AuthorizationItem item = { right, 0, NULL, 0 };
	AuthorizationRights rights = { 1, &item };
	AuthorizationItem env_item = { kAuthorizationEnvironmentPrompt, 0, NULL, 0 };
	AuthorizationEnvironment env = { 0, &env_item };
	AuthorizationFlags flags = kAuthorizationFlagInteractionAllowed |
		kAuthorizationFlagExtendRights | kAuthorizationFlagPreAuthorize;
	OSStatus st;

	if (snprintf(right, sizeof(right), "sys.openfile.readwrite.%s", device) >= (int)sizeof(right))
		return EXIT_ARGS;
	if (prompt && *prompt) {
		env_item.valueLength = strlen(prompt);
		env_item.value = (void *)prompt;
		env.count = 1;
	}
	st = AuthorizationCreate(&rights, &env, flags, &ref);
	if (st != errAuthorizationSuccess) {
		fprintf(stderr, "authorization for %s not granted (%s, status %d)\n", right,
			st == errAuthorizationCanceled ? "cancelled" :
			st == errAuthorizationDenied ? "denied" :
			st == errAuthorizationInteractionNotAllowed ? "no dialog possible" : "error",
			(int)st);
		return EXIT_AUTH;
	}
	st = AuthorizationMakeExternalForm(ref, ext);
	if (st != errAuthorizationSuccess) {
		fprintf(stderr, "AuthorizationMakeExternalForm: status %d\n", (int)st);
		AuthorizationFree(ref, kAuthorizationFlagDestroyRights);
		return EXIT_AUTH;
	}
	/*
	 * The reference is kept until this process ends: authopen looks the
	 * right up through the external form.
	 */
	return 0;
}

/*
 * Start authopen with the authorization and take the descriptor it sends
 * back. Returns the descriptor, or -1.
 */
static int open_with_authopen(const char *device, const AuthorizationExternalForm *ext)
{
	int sock[2], in[2], fd = -1, status = 0;
	char flags[16];
	pid_t pid;
	struct msghdr msg;
	struct iovec iov;
	struct cmsghdr *c;
	char data[64];
	union {
		struct cmsghdr align;
		char buf[CMSG_SPACE(sizeof(int))];
	} control;
	ssize_t n;

	snprintf(flags, sizeof(flags), "%d", O_RDWR);
	if (socketpair(AF_UNIX, SOCK_STREAM, 0, sock) != 0 || pipe(in) != 0) {
		perror("socketpair/pipe");
		return -1;
	}
	pid = fork();
	if (pid < 0) {
		perror("fork");
		return -1;
	}
	if (pid == 0) {
		dup2(in[0], STDIN_FILENO);
		dup2(sock[1], STDOUT_FILENO);
		close(in[0]);
		close(in[1]);
		close(sock[0]);
		close(sock[1]);
		execl(AUTHOPEN, AUTHOPEN, "-stdoutpipe", "-extauth", "-o", flags, device, (char *)NULL);
		perror(AUTHOPEN);
		_exit(127);
	}
	close(in[0]);
	close(sock[1]);
	if (write_full(in[1], (const unsigned char *)ext->bytes, sizeof(ext->bytes)) != 0)
		perror("passing the authorization to authopen");
	close(in[1]);

	memset(&msg, 0, sizeof(msg));
	memset(&control, 0, sizeof(control));
	iov.iov_base = data;
	iov.iov_len = sizeof(data);
	msg.msg_iov = &iov;
	msg.msg_iovlen = 1;
	msg.msg_control = control.buf;
	msg.msg_controllen = sizeof(control.buf);
	do {
		n = recvmsg(sock[0], &msg, 0);
	} while (n < 0 && errno == EINTR);
	if (n < 0)
		perror("recvmsg from authopen");
	else
		for (c = CMSG_FIRSTHDR(&msg); c; c = CMSG_NXTHDR(&msg, c))
			if (c->cmsg_level == SOL_SOCKET && c->cmsg_type == SCM_RIGHTS &&
			    c->cmsg_len >= CMSG_LEN(sizeof(int)))
				memcpy(&fd, CMSG_DATA(c), sizeof(fd));
	close(sock[0]);
	while (waitpid(pid, &status, 0) < 0 && errno == EINTR)
		;
	if (fd < 0)
		fprintf(stderr, "authopen did not open %s (wait status %d)\n", device, status);
	return fd;
}

struct region {
	unsigned long long offset, length;
};

static unsigned long long le64(const unsigned char *b)
{
	unsigned long long v = 0;
	int i;

	for (i = 7; i >= 0; i--)
		v = (v << 8) | b[i];
	return v;
}

/*
 * --regions: read the regions from stdin and write each where it belongs,
 * then read them all back to stdout: first the ones that begin in the first
 * HEAD_BYTES, then the others, each time in the order they came. The app ends
 * this program there when the person skips the rest of the check; by then
 * everything is on the disk.
 */
#define HEAD_BYTES (32ULL << 20)

static int write_regions(int fd, uint32_t block, unsigned long long end, unsigned char *buf)
{
	struct region *list = NULL;
	size_t count = 0, i;
	unsigned long long left;
	unsigned char head[16];
	int behind;

	for (;;) {
		struct region r;
		ssize_t got = read_full(STDIN_FILENO, head, sizeof(head));

		if (got != (ssize_t)sizeof(head)) {
			fprintf(stderr, "the region list ended early, after %zu regions\n", count);
			return EXIT_INPUT;
		}
		r.offset = le64(head);
		r.length = le64(head + 8);
		if (r.length == 0)
			break;
		if (r.offset % block || r.length % block || r.offset > end || r.length > end - r.offset) {
			fprintf(stderr, "region %zu (offset %llu, length %llu) is not whole blocks of %u inside %llu bytes\n",
				count, r.offset, r.length, (unsigned)block, end);
			return EXIT_INPUT;
		}
		if (count == MAX_REGIONS) {
			fprintf(stderr, "more than %d regions\n", MAX_REGIONS);
			return EXIT_INPUT;
		}
		if (count % 256 == 0) {
			struct region *more = realloc(list, (count + 256) * sizeof(*list));

			if (!more) {
				fprintf(stderr, "out of memory\n");
				return EXIT_INPUT;
			}
			list = more;
		}
		list[count++] = r;
		if (lseek(fd, (off_t)r.offset, SEEK_SET) != (off_t)r.offset) {
			fprintf(stderr, "seek to byte %llu: %s\n", r.offset, strerror(errno));
			return EXIT_WRITE;
		}
		for (left = r.length; left > 0;) {
			size_t want = left < CHUNK ? (size_t)left : CHUNK;

			got = read_full(STDIN_FILENO, buf, want);
			if (got < 0 || (size_t)got < want) {
				fprintf(stderr, "the data of region %zu ended after %llu of %llu bytes%s%s\n", count - 1,
					r.length - left + (got > 0 ? (unsigned long long)got : 0), r.length,
					got < 0 ? ": " : "", got < 0 ? strerror(errno) : "");
				return EXIT_INPUT;
			}
			if (write_full(fd, buf, want) != 0) {
				fprintf(stderr, "write at byte %llu: %s\n", r.offset + (r.length - left), strerror(errno));
				return EXIT_WRITE;
			}
			left -= want;
		}
	}
	if (ioctl(fd, DKIOCSYNCHRONIZECACHE) != 0 && errno == EIO) {
		fprintf(stderr, "flushing the drive: %s\n", strerror(errno));
		return EXIT_WRITE;
	}
	fprintf(stderr, "written\n");

	for (behind = 0; behind < 2; behind++)
	for (i = 0; i < count; i++) {
		if ((list[i].offset >= HEAD_BYTES) != behind)
			continue;
		if (lseek(fd, (off_t)list[i].offset, SEEK_SET) != (off_t)list[i].offset) {
			fprintf(stderr, "seek to byte %llu: %s\n", list[i].offset, strerror(errno));
			return EXIT_READ;
		}
		for (left = list[i].length; left > 0;) {
			size_t want = left < CHUNK ? (size_t)left : CHUNK;
			ssize_t got = read_full(fd, buf, want);

			if (got < 0 || (size_t)got < want) {
				fprintf(stderr, "read at byte %llu: %s\n", list[i].offset + (list[i].length - left),
					got < 0 ? strerror(errno) : "the disk ended");
				return EXIT_READ;
			}
			if (write_full(STDOUT_FILENO, buf, want) != 0) {
				fprintf(stderr, "passing the read-back on: %s\n", strerror(errno));
				return EXIT_READ;
			}
			left -= want;
		}
	}
	free(list);
	return 0;
}

/* --session ---------------------------------------------------------------- */

#define FRAME_MAX (CHUNK + 64)
#define SPANS_MAX 4
#define PLACE 0x7000
#define PLACE_BYTES 4096

struct session {
	int fd, proven;
	unsigned long long size;
	struct { unsigned long long start, end; } span[SPANS_MAX];
	size_t spans;
	unsigned char token[16];
	unsigned char *buf;	/* CHUNK bytes, for the raw disk */
	unsigned char *out;	/* an answer: length, status, data */
};

static uint32_t le32(const unsigned char *b)
{
	return b[0] | ((uint32_t)b[1] << 8) | ((uint32_t)b[2] << 16) | ((uint32_t)b[3] << 24);
}

static void put32(unsigned char *b, uint32_t v)
{
	int i;

	for (i = 0; i < 4; i++)
		b[i] = (unsigned char)(v >> (8 * i));
}

/* `length` bytes of data are at out + 5 already. */
static int answer_ok(struct session *s, size_t length)
{
	put32(s->out, (uint32_t)(length + 1));
	s->out[4] = 0;
	return write_full(STDOUT_FILENO, s->out, length + 5);
}

static int answer_fail(struct session *s, const char *step, int code)
{
	size_t n = strlen(step);

	put32(s->out, (uint32_t)(n + 9));
	s->out[4] = 1;
	put32(s->out + 5, (uint32_t)code);
	put32(s->out + 9, 0);
	memcpy(s->out + 13, step, n);
	return write_full(STDOUT_FILENO, s->out, n + 13);
}

static int read_at(struct session *s, unsigned long long offset, size_t length)
{
	size_t done = 0;

	while (done < length) {
		ssize_t n = pread(s->fd, s->buf + done, length - done, (off_t)(offset + done));

		if (n < 0 && errno == EINTR)
			continue;
		if (n <= 0) {
			if (n == 0)
				errno = EIO;
			return -1;
		}
		done += (size_t)n;
	}
	return 0;
}

static uint32_t crc32_of(const unsigned char *p, size_t n)
{
	uint32_t c = 0xffffffffu;
	int k;

	while (n--) {
		c ^= *p++;
		for (k = 0; k < 8; k++)
			c = (c >> 1) ^ (c & 1 ? 0xedb88320u : 0);
	}
	return ~c;
}

/* An open request: 0, 1 (whole disk) or 2 (only look) (8), size (64), board (32), token (16 bytes), /dev/diskN. */
static int session_open(struct session *s, const unsigned char *f, size_t n, const char *device)
{
	static const unsigned char none[16];
	const unsigned char *b = s->buf;
	uint32_t i;
	int ok = 0, tried;

	s->proven = 0;
	s->spans = 0;
	if (n <= 30 || f[1] > 2 || (f[1] < 2 && memcmp(f + 14, none, 16) == 0))
		return answer_fail(s, "open: too short, or no token", EINVAL);
	/* The app names /dev/diskN; this program was given and authorized for /dev/rdiskN. */
	if (n - 30 != strlen(device) - 1 || memcmp(f + 30, "/dev/disk", 9) != 0 ||
	    memcmp(f + 39, device + 10, n - 39) != 0)
		return answer_fail(s, "open: another disk than the one authorized", EINVAL);
	if (s->fd < 0 || le64(f + 2) != s->size)
		return answer_fail(s, "not the disk of this session", 0);
	for (tried = 0; !ok && tried < 3; tried++) {
		/* Something else first: a read that goes on where the last one ended gives what is stored there. */
		if (read_at(s, 0, 4096) != 0 || read_at(s, PLACE, PLACE_BYTES) != 0)
			return answer_fail(s, "open: read the disk", errno);
		if (memcmp(b, "USBDINFO", 8) == 0 && le32(b + 508) == crc32_of(b, 508))
			ok = 1;
	}
	if (ok && f[1] == 2) {
		memcpy(s->out + 5, b, 512);
		return answer_ok(s, 512);
	}
	if (!ok || le32(b + 8) != 1 || le32(b + 12) != le32(f + 10) || (le32(b + 20) & 3) != 3 ||
	    ((le32(b + 20) >> 2) & 1) != f[1] || le64(b + 32) != s->size || le32(b + 40) != 512 ||
	    le32(b + 44) > SPANS_MAX || memcmp(b + 112, f + 14, 16) != 0)
		return answer_fail(s, "not the disk of this session", 0);
	s->spans = le32(b + 44);
	for (i = 0; i < s->spans; i++) {
		s->span[i].start = le64(b + 48 + 16 * i);
		s->span[i].end = le64(b + 56 + 16 * i);
	}
	memcpy(s->token, f + 14, 16);
	s->proven = 1;
	memcpy(s->out + 5, b, 512);
	return answer_ok(s, 512);
}

/* The command that ends the session: 1 restart, 2 restart into MaskROM. */
static int session_end(struct session *s, unsigned char how)
{
	memset(s->buf, 0, PLACE_BYTES);
	memcpy(s->buf, "USBDCMD", 7);
	s->buf[8] = 1;
	s->buf[12] = how;
	memcpy(s->buf + 16, s->token, 16);
	put32(s->buf + 508, crc32_of(s->buf, 508));
	ioctl(s->fd, DKIOCSYNCHRONIZECACHE);
	if (pwrite(s->fd, s->buf, PLACE_BYTES, PLACE) != PLACE_BYTES)
		return answer_fail(s, "end", errno);
	return answer_ok(s, 0);
}

static const char *outside(const struct session *s, unsigned long long offset, unsigned long long length)
{
	if (!s->proven)
		return "refused: no disk is open";
	if (length == 0 || length > CHUNK || offset % 512 || length % 512)
		return "refused: not whole sectors, or too much at once";
	if (offset > s->size || length > s->size - offset)
		return "refused: past the end of the disk";
	return NULL;
}

static int serve(struct session *s, const char *device)
{
	unsigned char *f = malloc(FRAME_MAX), head[4];

	if (!f)
		return EXIT_INPUT;
	for (;;) {
		ssize_t got = read_full(STDIN_FILENO, head, sizeof(head));
		uint32_t n = got == (ssize_t)sizeof(head) ? le32(head) : 0;
		int rc;

		if (got != (ssize_t)sizeof(head))
			return 0;	/* the app is done, or gone */
		if (n < 1 || n > FRAME_MAX || read_full(STDIN_FILENO, f, n) != (ssize_t)n)
			return EXIT_INPUT;
		if (f[0] == 'O') {
			rc = session_open(s, f, n, device);
		} else if (f[0] == 'W' && n > 9) {
			unsigned long long offset = le64(f + 1);
			size_t length = n - 9, done = 0, i;
			const char *bad = outside(s, offset, length);

			for (i = 0; !bad && i < s->spans; i++)
				if (offset < s->span[i].end && offset + length > s->span[i].start)
					bad = "refused: a region the firmware protects";
			if (!bad)
				memcpy(s->buf, f + 9, length);
			while (!bad && done < length) {
				ssize_t k = pwrite(s->fd, s->buf + done, length - done, (off_t)(offset + done));

				if (k < 0 && errno == EINTR)
					continue;
				if (k <= 0)
					break;
				done += (size_t)k;
			}
			rc = bad ? answer_fail(s, bad, EINVAL) : done < length ? answer_fail(s, "write", errno) : answer_ok(s, 0);
		} else if (f[0] == 'R' && n == 13) {
			unsigned long long offset = le64(f + 1);
			uint32_t length = le32(f + 9);
			const char *bad = outside(s, offset, length);

			if (bad) {
				rc = answer_fail(s, bad, EINVAL);
			} else if (read_at(s, offset, length) != 0) {
				rc = answer_fail(s, "read", errno);
			} else {
				memcpy(s->out + 5, s->buf, length);
				rc = answer_ok(s, length);
			}
		} else if (f[0] == 'F') {
			/* A raw disk has no cache of the computer in between. */
			rc = ioctl(s->fd, DKIOCSYNCHRONIZECACHE) != 0 && errno == EIO ? answer_fail(s, "flush", errno) : answer_ok(s, 0);
		} else if (f[0] == 'E' && n == 2 && (f[1] == 1 || f[1] == 2)) {
			/* The disk stays open: macOS shall not mount the new partitions before the board has left. */
			rc = s->proven ? session_end(s, f[1]) : answer_fail(s, "end: no disk is open", EINVAL);
		} else {
			rc = answer_fail(s, "unknown operation", EINVAL);
		}
		if (rc != 0)
			return 0;
	}
}

int main(int argc, char **argv)
{
	const char *device, *prompt;
	char *end;
	unsigned long long size, left, disk_size = 0;
	uint32_t block = 0;
	uint64_t blocks = 0;
	unsigned char *buf;
	void *mem = NULL;
	AuthorizationExternalForm ext;
	int fd, rc, regions, session;

	regions = argc > 1 && strcmp(argv[1], "--regions") == 0;
	session = argc > 1 && strcmp(argv[1], "--session") == 0;
	if (argc - regions - session < 3 || argc - regions - session > 4) {
		fprintf(stderr, "usage: %s /dev/rdiskN SIZE [PROMPT]\n"
			"       %s --regions /dev/rdiskN END [PROMPT]\n"
			"       %s --session /dev/rdiskN SIZE [PROMPT]\n", argv[0], argv[0], argv[0]);
		return EXIT_ARGS;
	}
	argv += regions + session;
	argc -= regions + session;
	device = argv[1];
	prompt = argc > 3 ? argv[3] : NULL;
	errno = 0;
	size = strtoull(argv[2], &end, 10);
	if (!valid_device(device) || errno || *end || end == argv[2] || size == 0) {
		fprintf(stderr, "bad device or size\n");
		return EXIT_ARGS;
	}
	signal(SIGPIPE, SIG_IGN);

	rc = authorize(device, prompt, &ext);
	if (rc)
		return rc;
	fd = open_with_authopen(device, &ext);
	if (fd < 0)
		return EXIT_OPEN;

	if (ioctl(fd, DKIOCGETBLOCKSIZE, &block) != 0 || block == 0)
		block = 512;
	if (ioctl(fd, DKIOCGETBLOCKCOUNT, &blocks) == 0)
		disk_size = (unsigned long long)blocks * block;
	if (CHUNK % block != 0) {
		fprintf(stderr, "unsupported block size %u\n", (unsigned)block);
		return EXIT_OPEN;
	}
	if (disk_size && size > disk_size) {
		fprintf(stderr, "the disk holds %llu bytes, the image is %llu\n", disk_size, size);
		return EXIT_SMALL;
	}
	if (posix_memalign(&mem, 4096, CHUNK) != 0) {
		fprintf(stderr, "out of memory\n");
		return EXIT_OPEN;
	}
	buf = mem;
	fprintf(stderr, "opened %u %llu\n", (unsigned)block, disk_size);
	if (session) {
		struct session s;

		memset(&s, 0, sizeof(s));
		s.fd = fd;
		s.size = size;
		s.buf = buf;
		s.out = malloc(CHUNK + 64);
		if (!s.out || block != 512 || disk_size != size) {
			fprintf(stderr, "not a disk of %llu bytes in blocks of 512\n", size);
			return EXIT_SMALL;
		}
		return serve(&s, device);
	}
	if (regions) {
		rc = write_regions(fd, block, size, buf);
		close(fd);
		return rc;
	}

	for (left = size; left > 0;) {
		size_t want = left < CHUNK ? (size_t)left : CHUNK;
		ssize_t got = read_full(STDIN_FILENO, buf, want);
		size_t padded;

		if (got < 0 || (size_t)got < want) {
			fprintf(stderr, "the image data ended after %llu of %llu bytes%s%s\n",
				size - left + (got > 0 ? (unsigned long long)got : 0), size,
				got < 0 ? ": " : "", got < 0 ? strerror(errno) : "");
			return EXIT_INPUT;
		}
		padded = (want + block - 1) / block * block;
		memset(buf + want, 0, padded - want);
		if (write_full(fd, buf, padded) != 0) {
			fprintf(stderr, "write at byte %llu: %s\n", size - left, strerror(errno));
			return EXIT_WRITE;
		}
		left -= want;
	}
	/* Ask the drive to finish; not every device knows the request. */
	if (ioctl(fd, DKIOCSYNCHRONIZECACHE) != 0 && errno == EIO) {
		fprintf(stderr, "flushing the drive: %s\n", strerror(errno));
		return EXIT_WRITE;
	}
	fprintf(stderr, "written\n");

	if (lseek(fd, 0, SEEK_SET) != 0) {
		fprintf(stderr, "seek to the start: %s\n", strerror(errno));
		return EXIT_READ;
	}
	for (left = size; left > 0;) {
		size_t want = left < CHUNK ? (size_t)left : CHUNK;
		size_t padded = (want + block - 1) / block * block;
		ssize_t got = read_full(fd, buf, padded);

		if (got < 0 || (size_t)got < want) {
			fprintf(stderr, "read at byte %llu: %s\n", size - left,
				got < 0 ? strerror(errno) : "the disk ended");
			return EXIT_READ;
		}
		if (write_full(STDOUT_FILENO, buf, want) != 0) {
			fprintf(stderr, "passing the read-back on: %s\n", strerror(errno));
			return EXIT_READ;
		}
		left -= want;
	}
	close(fd);
	return 0;
}
