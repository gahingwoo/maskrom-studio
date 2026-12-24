/*
 * Reads a serial port and copies it to stdout. It cannot send: the port is
 * opened for reading only, so the system itself refuses every write, and
 * nothing here writes, sends a break or drives a line on purpose.
 *
 *   maskrom-studio-serial DEVICE SPEED [dtr]
 *
 * stderr gets "open" once the port is open, or the reason why it is not.
 * It ends when stdin closes: with the app, however that ends.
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

static DWORD WINAPI until_stdin_ends(LPVOID unused)
{
	char b[64];
	DWORD n;

	(void)unused;
	while (ReadFile(GetStdHandle(STD_INPUT_HANDLE), b, sizeof(b), &n, NULL) && n)
		;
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
	port = CreateFileA(path, GENERIC_READ, 0, NULL, OPEN_EXISTING, 0, NULL);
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
	/* What is there at once, else wait up to 200 ms for a first byte. */
	memset(&wait, 0, sizeof(wait));
	wait.ReadIntervalTimeout = MAXDWORD;
	wait.ReadTotalTimeoutMultiplier = MAXDWORD;
	wait.ReadTotalTimeoutConstant = 200;
	if (!SetCommTimeouts(port, &wait))
		return fail("settings", REFUSED);
	if (!CreateThread(NULL, 0, until_stdin_ends, NULL, 0, NULL))
		return fail("thread", REFUSED);
	fputs("open\n", stderr);
	fflush(stderr);
	for (;;) {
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

int main(int argc, char **argv)
{
	static char buf[65536];
	int port;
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
			n = read(0, buf, sizeof(buf));
			if (n == 0 || (n < 0 && errno != EINTR && errno != EAGAIN))
				return let_go(port, ENDED);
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
