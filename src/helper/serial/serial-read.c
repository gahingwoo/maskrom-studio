/*
 * Reads a serial port and copies it to stdout, and sends what its stdin
 * tells it to. Nothing here sends a break or drives a line on purpose.
 *
 *   maskrom-studio-serial DEVICE SPEED [dtr]
 *
 * stderr gets "open" once the port is open, or the reason why it is not.
 * It ends when stdin closes: with the app, however that ends.
 *
 * stdin: 's', the length (1 to 255), so many bytes for the port, answered
 * on stderr with "sent" or "not sent: WHY"; 'q': nothing more for now.
 *
 * Linux and macOS: the port is open for reading only, so the system itself
 * refuses a write. The first 's' opens it a second time, for writing only,
 * and 'q' closes that. Neither is the first opening or the last closing, so
 * DTR and RTS stay as they are. Windows has one opening for a port and no
 * way to add a right to it; closing and opening it again could move DTR. So
 * there it is open for both from the start, and only an 's' writes.
 *
 * Opening and DTR/RTS (adapters wire them to a board's reset now and then):
 * - Windows: opened with both off. "dtr" turns DTR on, for adapters that
 *   pass nothing on without it (Raspberry Pi Debug Probe).
 * - Linux and macOS: the kernel turns both on when a port is opened, before
 *   a program has a say. They are left like that: turning them off would be
 *   one more edge. HUPCL is cleared, so closing does not turn them off, and
 *   on Linux opening the port again then changes nothing.
 * - Linux: a port that nobody has set up since it was plugged in echoes what
 *   it receives. Turning that off is the first thing done after open().
 *
 * SPDX-License-Identifier: GPL-2.0-only
 */
enum { ENDED = 0, USAGE = 2, BUSY = 10, DENIED = 11, NOT_THERE = 12, REFUSED = 13, LOST = 14 };

#ifdef _WIN32
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int fail(const char *what, int code)
{
	fprintf(stderr, "%s: error %lu\n", what, GetLastError());
	return code;
}

static HANDLE ready, taken;
static unsigned char order[257];
static DWORD order_size;

static int all_of(unsigned char *b, DWORD want)
{
	DWORD n;

	while (want) {
		if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), b, want, &n, NULL) || !n)
			return 0;
		b += n;
		want -= n;
	}
	return 1;
}

/* One order at a time; the main thread carries it out between two reads. */
static DWORD WINAPI until_stdin_ends(LPVOID unused)
{
	(void)unused;
	while (all_of(order, 1)) {
		if (order[0] == 'q')
			continue;
		if (order[0] != 's' || !all_of(order + 1, 1) || !order[1] || !all_of(order + 2, order[1]))
			break;
		order_size = order[1];
		SetEvent(ready);
		WaitForSingleObject(taken, INFINITE);
	}
	ExitProcess(ENDED);
	return 0;
}

int main(int argc, char **argv)
{
	static char buf[65536];
	HANDLE port, out = GetStdHandle(STD_OUTPUT_HANDLE);
	COMMTIMEOUTS wait;
	char path[64];
	DWORD n, done;
	DCB dcb;

	/* COM1 to COM255 and nothing else: no file and no pipe. */
	if (argc < 3 || strncmp(argv[1], "COM", 3) || strlen(argv[1]) > 6 ||
	    strspn(argv[1] + 3, "0123456789") != strlen(argv[1] + 3) || atoi(argv[2]) <= 0)
		return USAGE;
	snprintf(path, sizeof(path), "\\\\.\\%s", argv[1]);
	port = CreateFileA(path, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, 0, NULL);
	if (port == INVALID_HANDLE_VALUE) {
		DWORD e = GetLastError();

		/* A port somebody else has open answers "access denied". */
		return fail("open", e == ERROR_ACCESS_DENIED || e == ERROR_SHARING_VIOLATION ? BUSY :
			    e == ERROR_FILE_NOT_FOUND || e == ERROR_PATH_NOT_FOUND ? NOT_THERE : REFUSED);
	}
	memset(&dcb, 0, sizeof(dcb));
	dcb.DCBlength = sizeof(dcb);
	if (!GetCommState(port, &dcb))
		return fail("settings", REFUSED);
	dcb.BaudRate = (DWORD)atoi(argv[2]);
	dcb.ByteSize = 8;
	dcb.Parity = NOPARITY;
	dcb.StopBits = ONESTOPBIT;
	dcb.fBinary = TRUE;
	dcb.fParity = FALSE;
	dcb.fOutxCtsFlow = dcb.fOutxDsrFlow = dcb.fDsrSensitivity = FALSE;
	dcb.fOutX = dcb.fInX = dcb.fNull = dcb.fErrorChar = dcb.fAbortOnError = FALSE;
	dcb.fDtrControl = argc > 3 && !strcmp(argv[3], "dtr") ? DTR_CONTROL_ENABLE : DTR_CONTROL_DISABLE;
	dcb.fRtsControl = RTS_CONTROL_DISABLE;
	if (!SetCommState(port, &dcb))
		return fail("speed", REFUSED);
	SetupComm(port, 1 << 18, 4096);
	/* What is there at once, else wait up to 100 ms for a first byte. */
	memset(&wait, 0, sizeof(wait));
	wait.ReadIntervalTimeout = MAXDWORD;
	wait.ReadTotalTimeoutMultiplier = MAXDWORD;
	wait.ReadTotalTimeoutConstant = 100;
	/* A line is over in a second at 9600; flow control is off. */
	wait.WriteTotalTimeoutConstant = 2000;
	if (!SetCommTimeouts(port, &wait))
		return fail("settings", REFUSED);
	ready = CreateEventA(NULL, FALSE, FALSE, NULL);
	taken = CreateEventA(NULL, FALSE, FALSE, NULL);
	if (!ready || !taken || !CreateThread(NULL, 0, until_stdin_ends, NULL, 0, NULL))
		return fail("thread", REFUSED);
	fputs("open\n", stderr);
	fflush(stderr);
	for (;;) {
		if (WaitForSingleObject(ready, 0) == WAIT_OBJECT_0) {
			done = 0;
			if (WriteFile(port, order + 2, order_size, &done, NULL) && done == order_size)
				fputs("sent\n", stderr);
			else
				fprintf(stderr, "not sent: error %lu after %lu bytes\n", GetLastError(), done);
			fflush(stderr);
			SetEvent(taken);
		}
		if (!ReadFile(port, buf, sizeof(buf), &n, NULL))
			return fail("read", LOST);
		if (n && !WriteFile(out, buf, n, &done, NULL))
			return ENDED;
		/* A port that was pulled out may answer "nothing" for ever. */
		if (!n && !GetCommState(port, &dcb))
			return fail("read", LOST);
	}
}

#else
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/select.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#ifdef __linux__
#include <asm/termbits.h>
#else
#include <termios.h>
#include <IOKit/serial/ioss.h>
#endif

/* For others again. A real port forgets this with its last close, a pseudo terminal does not. */
static int let_go(int port, int code)
{
	ioctl(port, TIOCNXCL);
	return code;
}

static int fail(const char *what, int code)
{
	fprintf(stderr, "%s: %s\n", what, strerror(errno));
	return code;
}

/* 8 data bits, no parity, no flow control, nothing echoed, nothing translated. */
static int set_up(int port, long speed)
{
#ifdef __linux__
	struct termios2 t;

	if (ioctl(port, TCGETS2, &t))
		return -1;
#else
	struct termios t;

	if (tcgetattr(port, &t))
		return -1;
#endif
	t.c_iflag = 0;
	t.c_oflag = 0;
	t.c_lflag = 0;
	t.c_cflag = CS8 | CREAD | CLOCAL;
	t.c_cc[VMIN] = 1;
	t.c_cc[VTIME] = 0;
#ifdef __linux__
	t.c_cflag |= BOTHER;
	t.c_ispeed = t.c_ospeed = (unsigned int)speed;
	return ioctl(port, TCSETS2, &t);
#else
	speed_t s = (speed_t)speed;

	if (cfsetspeed(&t, B9600) || tcsetattr(port, TCSANOW, &t))
		return -1;
	/* A pseudo terminal has no speed and does not know the call. */
	return ioctl(port, IOSSIOSPEED, &s) && errno != ENOTTY ? -1 : 0;
#endif
}

/* The port a second time, for writing: the same device, or not at all. */
static int for_writing(int port, const char *path)
{
	struct stat a, b;
	int tx;

	/* Our own TIOCEXCL keeps us out too. */
	ioctl(port, TIOCNXCL);
	tx = open(path, O_WRONLY | O_NOCTTY | O_NONBLOCK | O_CLOEXEC);
	ioctl(port, TIOCEXCL);
	if (tx >= 0 && (fstat(port, &a) || fstat(tx, &b) || a.st_rdev != b.st_rdev || a.st_ino != b.st_ino)) {
		close(tx);
		errno = ENODEV;
		return -1;
	}
	return tx;
}

/* All of it within two seconds; NULL, or why not. */
static const char *give(int tx, const unsigned char *b, size_t size)
{
	time_t until = time(NULL) + 3;

	while (size) {
		struct timeval wait = { 0, 200000 };
		ssize_t n = write(tx, b, size);
		fd_set w;

		if (n > 0) {
			b += n;
			size -= (size_t)n;
			continue;
		}
		if (n < 0 && errno != EAGAIN && errno != EINTR)
			return strerror(errno);
		if (time(NULL) >= until)
			return "the port takes nothing";
		FD_ZERO(&w);
		FD_SET(tx, &w);
		select(tx + 1, NULL, &w, NULL, &wait);
	}
	return NULL;
}

int main(int argc, char **argv)
{
	static char buf[65536];
	static unsigned char orders[4096];
	size_t have = 0;
	int port, tx = -1;
	long speed;

	if (argc < 3 || strncmp(argv[1], "/dev/", 5) || (speed = atol(argv[2])) <= 0)
		return USAGE;
	port = open(argv[1], O_RDONLY | O_NOCTTY | O_NONBLOCK | O_CLOEXEC);
	if (port < 0)
		return fail("open", errno == EBUSY ? BUSY : errno == EACCES || errno == EPERM ? DENIED :
			    errno == ENOENT || errno == ENXIO || errno == ENODEV || errno == EIO ? NOT_THERE : REFUSED);
	if (set_up(port, speed))
		return fail("speed", errno == EIO || errno == ENODEV || errno == ENXIO ? NOT_THERE : REFUSED);
	/* From here on nobody else opens it, but for the administrator. */
	if (ioctl(port, TIOCEXCL))
		return fail("exclusive", REFUSED);
	fputs("open\n", stderr);
	for (;;) {
		fd_set r;
		ssize_t n, at, w;

		FD_ZERO(&r);
		FD_SET(0, &r);
		FD_SET(port, &r);
		if (select(port + 1, &r, NULL, NULL, NULL) < 0) {
			if (errno == EINTR)
				continue;
			return fail("select", LOST);
		}
		if (FD_ISSET(0, &r)) {
			size_t used = 0;

			n = read(0, orders + have, sizeof(orders) - have);
			if (n == 0 || (n < 0 && errno != EINTR && errno != EAGAIN))
				return let_go(port, ENDED);
			have += n > 0 ? (size_t)n : 0;
			while (used < have) {
				const unsigned char *o = orders + used;
				const char *why;

				if (o[0] == 'q') {
					if (tx >= 0)
						close(tx);
					tx = -1;
					used++;
					continue;
				}
				if (o[0] != 's' || (have - used > 1 && !o[1]))
					return let_go(port, USAGE);
				if (have - used < 2 || have - used < 2 + (size_t)o[1])
					break;
				if (tx < 0)
					tx = for_writing(port, argv[1]);
				why = tx < 0 ? strerror(errno) : give(tx, o + 2, o[1]);
				if (why)
					fprintf(stderr, "not sent: %s\n", why);
				else
					fputs("sent\n", stderr);
				used += 2 + (size_t)o[1];
			}
			memmove(orders, orders + used, have - used);
			have -= used;
		}
		if (!FD_ISSET(port, &r))
			continue;
		n = read(port, buf, sizeof(buf));
		if (n < 0 && (errno == EAGAIN || errno == EINTR))
			continue;
		if (n < 0)
			return fail("read", LOST);
		if (n == 0) {
			fputs("read: the port is gone\n", stderr);
			return LOST;
		}
		for (at = 0; at < n; at += w) {
			w = write(1, buf + at, (size_t)(n - at));
			if (w < 0 && errno == EINTR)
				w = 0;
			else if (w < 0)
				return let_go(port, ENDED);
		}
	}
}
#endif
