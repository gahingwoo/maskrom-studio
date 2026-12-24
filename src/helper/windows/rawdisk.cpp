// maskrom-studio-rawdisk for Windows: reads and writes the board's storage
// while the board shows it as a USB disk. Started by the elevated writer
// (helper/write-helper.ts --disk-session) with its pipes; requests come on
// stdin and answers go to stdout (src/usbdisk/frames.ts), each with its
// length in front. Written for Maskrom Studio; GPL-2.0-or-later.
//
// It trusts nothing it is told. A disk is written to only when
//   - it is a whole disk on the USB bus with the size asked for,
//   - Windows neither runs nor starts from it, whatever else it holds,
//   - the firmware on it answers with the token and the board of this session
//     (docs/USB-DISK-AUTO.md of gahingwoo/edk2-extras), read through the
//     handle that is written to,
//   - every volume on it is locked and dismounted. The locks are held until
//     the end, so nothing is mounted from the disk in between.
// A write into a region the firmware's answer protects, or past the end, is
// refused.

#include <windows.h>
#include <winioctl.h>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

typedef std::vector<BYTE> Bytes;
typedef unsigned long long U64;

static const DWORD kBlock = 1 << 20;
static const DWORD kMaxFrame = kBlock + 64;
static const DWORD kPlace = 0x7000, kPlaceBytes = 4096;
static const char kNotThis[] = "not the disk of this session";
static const char kSystem[] = "a disk this computer runs from";

struct Asked { U64 size; DWORD board; BYTE whole; BYTE token[16]; };
struct Span { U64 start, end; };

static HANDLE g_in, g_out;
static HANDLE g_disk = INVALID_HANDLE_VALUE;
static std::vector<HANDLE> g_volumes;
static std::vector<Span> g_protect;
static U64 g_size;
static Asked g_asked;
static BYTE *g_buf; // whole pages, for unbuffered transfers

static U64 Le(const BYTE *p, int n) { U64 v = 0; for (int i = n - 1; i >= 0; i--) v = (v << 8) | p[i]; return v; }
static void Put(Bytes &b, U64 v, int n) { for (int i = 0; i < n; i++) b.push_back((BYTE)(v >> (8 * i))); }

static bool ReadAll(BYTE *p, DWORD n)
{
	while (n > 0) {
		DWORD got = 0;
		if (!ReadFile(g_in, p, n, &got, NULL) || got == 0) return false;
		p += got; n -= got;
	}
	return true;
}

static void Answer(const Bytes &payload)
{
	Bytes f;
	Put(f, payload.size(), 4);
	f.insert(f.end(), payload.begin(), payload.end());
	const BYTE *p = &f[0];
	size_t n = f.size();
	while (n > 0) {
		DWORD done = 0;
		if (!WriteFile(g_out, p, (DWORD)n, &done, NULL)) ExitProcess(0);
		p += done; n -= done;
	}
}

static void Ok(const BYTE *d = NULL, size_t n = 0)
{
	Bytes b(1, 0);
	if (n) b.insert(b.end(), d, d + n);
	Answer(b);
}

static void Fail(const std::string &step, DWORD code, DWORD transferred = 0)
{
	Bytes b(1, 1);
	Put(b, code, 4);
	Put(b, transferred, 4);
	b.insert(b.end(), step.begin(), step.end());
	Answer(b);
}

static void CloseAll()
{
	if (g_disk != INVALID_HANDLE_VALUE) CloseHandle(g_disk);
	g_disk = INVALID_HANDLE_VALUE;
	// Closing a volume's handle gives its lock back.
	for (size_t i = 0; i < g_volumes.size(); i++) CloseHandle(g_volumes[i]);
	g_volumes.clear();
	g_protect.clear();
	g_size = 0;
}

// --- which disk ------------------------------------------------------------------

/** N of "\\.\PhysicalDriveN"; false for any other name. */
static bool DriveNumber(const std::string &name, DWORD *n)
{
	static const char prefix[] = "\\\\.\\physicaldrive";
	const size_t len = sizeof prefix - 1;
	if (name.size() <= len || name.size() > len + 3 || _strnicmp(name.c_str(), prefix, len) != 0) return false;
	*n = 0;
	for (size_t i = len; i < name.size(); i++) {
		if (name[i] < '0' || name[i] > '9') return false;
		*n = *n * 10 + (DWORD)(name[i] - '0');
	}
	return true;
}

/** The disks a volume or partition lies on. */
static bool DisksOf(HANDLE volume, std::vector<DWORD> &out)
{
	BYTE buf[1024];
	DWORD n = 0;
	if (DeviceIoControl(volume, IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS, NULL, 0, buf, sizeof buf, &n, NULL)) {
		const VOLUME_DISK_EXTENTS *e = (const VOLUME_DISK_EXTENTS *)buf;
		for (DWORD i = 0; i < e->NumberOfDiskExtents; i++) out.push_back(e->Extents[i].DiskNumber);
		return true;
	}
	STORAGE_DEVICE_NUMBER d;
	if (DeviceIoControl(volume, IOCTL_STORAGE_GET_DEVICE_NUMBER, NULL, 0, &d, sizeof d, &n, NULL) && d.DeviceType == FILE_DEVICE_DISK) {
		out.push_back(d.DeviceNumber);
		return true;
	}
	return false;
}

static bool Has(const std::vector<DWORD> &v, DWORD n)
{
	for (size_t i = 0; i < v.size(); i++) if (v[i] == n) return true;
	return false;
}

static HANDLE OpenQuery(const std::string &path)
{
	return CreateFileA(path.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
}

/** The disks Windows runs from and starts from. False when that cannot be told: then nothing is written. */
static bool SystemDisks(std::vector<DWORD> &out)
{
	char win[MAX_PATH];
	UINT n = GetSystemWindowsDirectoryA(win, sizeof win);
	if (n < 2 || n >= sizeof win || win[1] != ':') return false;
	HANDLE h = OpenQuery(std::string("\\\\.\\") + win[0] + ":");
	bool ok = h != INVALID_HANDLE_VALUE && DisksOf(h, out);
	if (h != INVALID_HANDLE_VALUE) CloseHandle(h);
	if (!ok) return false;

	// The partition the firmware starts Windows from, such as \Device\HarddiskVolume1.
	char part[256];
	DWORD size = sizeof part - 1, type = 0;
	HKEY key;
	if (RegOpenKeyExA(HKEY_LOCAL_MACHINE, "SYSTEM\\Setup", 0, KEY_QUERY_VALUE, &key) != ERROR_SUCCESS) return false;
	LONG r = RegQueryValueExA(key, "SystemPartition", NULL, &type, (BYTE *)part, &size);
	RegCloseKey(key);
	if (r != ERROR_SUCCESS || type != REG_SZ) return false;
	part[size] = 0;
	h = OpenQuery(std::string("\\\\?\\GLOBALROOT") + part);
	ok = h != INVALID_HANDLE_VALUE && DisksOf(h, out);
	if (h != INVALID_HANDLE_VALUE) CloseHandle(h);
	return ok;
}

static bool OnUsb(HANDLE disk)
{
#ifdef RAWDISK_TEST_ANY_BUS // the CI check only: a virtual disk is on no USB bus
	(void)disk;
	return true;
#else
	STORAGE_PROPERTY_QUERY q;
	memset(&q, 0, sizeof q);
	q.PropertyId = StorageDeviceProperty;
	q.QueryType = PropertyStandardQuery;
	BYTE buf[1024];
	DWORD n = 0;
	if (!DeviceIoControl(disk, IOCTL_STORAGE_QUERY_PROPERTY, &q, sizeof q, buf, sizeof buf, &n, NULL)) return false;
	return ((const STORAGE_DEVICE_DESCRIPTOR *)buf)->BusType == BusTypeUsb;
#endif
}

// --- transfers ---------------------------------------------------------------------

static bool At(HANDLE h, U64 offset)
{
	LARGE_INTEGER to;
	to.QuadPart = (LONGLONG)offset;
	return SetFilePointerEx(h, to, NULL, FILE_BEGIN) != 0;
}

/** `length` bytes into g_buf. */
static bool ReadAt(HANDLE h, U64 offset, DWORD length, DWORD *err, DWORD *got)
{
	*err = 0; *got = 0;
	if (At(h, offset) && ReadFile(h, g_buf, length, got, NULL)) return *got == length;
	*err = GetLastError();
	return false;
}

static DWORD Crc32(const BYTE *p, size_t n)
{
	DWORD c = 0xFFFFFFFF;
	for (size_t i = 0; i < n; i++) {
		c ^= p[i];
		for (int k = 0; k < 8; k++) c = (c >> 1) ^ (c & 1 ? 0xEDB88320 : 0);
	}
	return ~c;
}

/** The firmware's answer, when it is the one of this session: 512 bytes at the start of g_buf. */
static bool Proven(HANDLE h, const Asked &a)
{
	for (int i = 0; i < 3; i++) {
		DWORD err, got;
		// Something else first: a read that goes on where the last one ended gives what is stored there.
		if (!ReadAt(h, 0, 4096, &err, &got) || !ReadAt(h, kPlace, kPlaceBytes, &err, &got)) return false;
		const BYTE *b = g_buf;
		if (memcmp(b, "USBDINFO", 8) != 0 || Le(b + 508, 4) != Crc32(b, 508)) continue;
		if (a.whole == 2) return true; // only a look
		const U64 flags = Le(b + 20, 4);
		return Le(b + 8, 4) == 1 && Le(b + 12, 4) == a.board && (flags & 3) == 3 && ((flags >> 2) & 1) == a.whole
			&& Le(b + 32, 8) == a.size && Le(b + 40, 4) == 512 && Le(b + 44, 4) <= 4 && memcmp(b + 112, a.token, 16) == 0;
	}
	return false;
}

/** Lock and dismount every volume that lies on the disk, and keep the handles. */
static bool LockVolumes(DWORD disk, std::string *step, DWORD *err)
{
	char name[MAX_PATH];
	HANDLE find = FindFirstVolumeA(name, sizeof name);
	if (find == INVALID_HANDLE_VALUE) { *step = "list the volumes"; *err = GetLastError(); return false; }
	bool ok = true;
	do {
		std::string path = name;
		if (!path.empty() && path[path.size() - 1] == '\\') path.resize(path.size() - 1); // with it, it is the root folder
		HANDLE q = OpenQuery(path);
		// Whether it lies on this disk cannot be told then, and an unlocked volume must not be written over.
		if (q == INVALID_HANDLE_VALUE) { *step = "look at a volume of this computer"; *err = GetLastError(); ok = false; break; }
		std::vector<DWORD> disks;
		const bool here = DisksOf(q, disks) && Has(disks, disk);
		CloseHandle(q);
		if (!here) continue;
		HANDLE v = CreateFileA(path.c_str(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
		if (v == INVALID_HANDLE_VALUE) { *step = "open a volume of the disk"; *err = GetLastError(); ok = false; break; }
		g_volumes.push_back(v);
		DWORD n = 0;
		bool locked = false;
		// Explorer and the indexer look at a new disk for a moment.
		for (int i = 0; i < 40 && !locked; i++) {
			locked = DeviceIoControl(v, FSCTL_LOCK_VOLUME, NULL, 0, NULL, 0, &n, NULL) != 0;
			if (!locked) { *err = GetLastError(); Sleep(250); }
		}
		if (!locked) { *step = "lock a volume of the disk: a program uses it"; ok = false; break; }
		if (!DeviceIoControl(v, FSCTL_DISMOUNT_VOLUME, NULL, 0, NULL, 0, &n, NULL)) { *step = "dismount a volume of the disk"; *err = GetLastError(); ok = false; break; }
	} while (FindNextVolumeA(find, name, sizeof name));
	FindVolumeClose(find);
	return ok;
}

static void OpenDisk(const Bytes &f)
{
	CloseAll();
	Asked a;
	if (f.size() <= 30) { Fail("open: too short", ERROR_INVALID_PARAMETER); return; }
	a.whole = f[1];
	a.size = Le(&f[2], 8);
	a.board = (DWORD)Le(&f[10], 4);
	memcpy(a.token, &f[14], 16);
	static const BYTE none[16] = { 0 };
	if (a.whole > 2 || (a.whole < 2 && memcmp(a.token, none, 16) == 0)) { Fail("open: no token", ERROR_INVALID_PARAMETER); return; }
	const std::string name(f.begin() + 30, f.end());
	DWORD number, err = 0, n = 0;
	if (!DriveNumber(name, &number)) { Fail("open: not a whole disk", ERROR_INVALID_PARAMETER); return; }

	std::vector<DWORD> mine;
	if (!SystemDisks(mine)) { Fail(std::string(kSystem) + " cannot be told apart", GetLastError()); return; }
	if (Has(mine, number)) { Fail(kSystem, ERROR_ACCESS_DENIED); return; }

	HANDLE look = CreateFileA(name.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, FILE_FLAG_NO_BUFFERING, NULL);
	if (look == INVALID_HANDLE_VALUE) { Fail("open the disk to look", GetLastError()); return; }
	GET_LENGTH_INFORMATION length;
	const bool right = OnUsb(look) && DeviceIoControl(look, IOCTL_DISK_GET_LENGTH_INFO, NULL, 0, &length, sizeof length, &n, NULL)
		&& (U64)length.Length.QuadPart == a.size && Proven(look, a);
	CloseHandle(look);
	if (!right) { Fail(kNotThis, 0); return; }
	if (a.whole == 2) { Ok(g_buf, 512); return; }

	std::string step;
	if (!LockVolumes(number, &step, &err)) { CloseAll(); Fail(step, err); return; }
	g_disk = CreateFileA(name.c_str(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING,
		FILE_FLAG_NO_BUFFERING | FILE_FLAG_WRITE_THROUGH, NULL);
	if (g_disk == INVALID_HANDLE_VALUE) { err = GetLastError(); CloseAll(); Fail("open the disk", err); return; }
	// The number may have gone to another disk since the look.
	if (!OnUsb(g_disk) || !DeviceIoControl(g_disk, IOCTL_DISK_GET_LENGTH_INFO, NULL, 0, &length, sizeof length, &n, NULL)
		|| (U64)length.Length.QuadPart != a.size || !Proven(g_disk, a)) { CloseAll(); Fail(kNotThis, 0); return; }
	g_size = a.size;
	g_asked = a;
	for (U64 i = 0; i < Le(g_buf + 44, 4); i++) {
		const Span p = { Le(g_buf + 48 + 16 * i, 8), Le(g_buf + 56 + 16 * i, 8) };
		g_protect.push_back(p);
	}
	Ok(g_buf, 512);
}

static const char *Outside(U64 offset, U64 length)
{
	if (g_disk == INVALID_HANDLE_VALUE) return "no disk is open";
	if (length == 0 || length > kBlock || offset % 512 || length % 512) return "not whole sectors, or too much at once";
	if (offset > g_size || length > g_size - offset) return "past the end of the disk";
	return NULL;
}

static void Handle(const Bytes &f)
{
	DWORD err = 0, n = 0;
	switch (f[0]) {
	case 'O': OpenDisk(f); return;
	case 'W': {
		if (f.size() < 10) break;
		const U64 offset = Le(&f[1], 8);
		const DWORD length = (DWORD)(f.size() - 9);
		const char *bad = Outside(offset, length);
		for (size_t i = 0; !bad && i < g_protect.size(); i++)
			if (offset < g_protect[i].end && offset + length > g_protect[i].start) bad = "a region the firmware protects";
		if (bad) { Fail(std::string("write refused: ") + bad, ERROR_INVALID_PARAMETER); return; }
		memcpy(g_buf, &f[9], length);
		if (!At(g_disk, offset) || !WriteFile(g_disk, g_buf, length, &n, NULL)) { Fail("write", GetLastError(), n); return; }
		if (n != length) { Fail("write", 0, n); return; }
		Ok();
		return;
	}
	case 'R': {
		if (f.size() != 13) break;
		const U64 offset = Le(&f[1], 8);
		const DWORD length = (DWORD)Le(&f[9], 4);
		const char *bad = Outside(offset, length);
		if (bad) { Fail(std::string("read refused: ") + bad, ERROR_INVALID_PARAMETER); return; }
		if (!ReadAt(g_disk, offset, length, &err, &n)) { Fail("read", err, n); return; }
		Ok(g_buf, length);
		return;
	}
	case 'F':
		if (g_disk == INVALID_HANDLE_VALUE) { Fail("flush: no disk is open", ERROR_INVALID_HANDLE); return; }
		if (!FlushFileBuffers(g_disk)) { Fail("flush", GetLastError()); return; }
		Ok(); // nothing to drop: the handle does not use the system's cache
		return;
	case 'E':
		// The handles stay open: Windows shall not look at the new partitions before the board has left.
		if (g_disk == INVALID_HANDLE_VALUE || f.size() != 2 || f[1] < 1 || f[1] > 2) { Fail("end: no disk is open", ERROR_INVALID_HANDLE); return; }
		if (!FlushFileBuffers(g_disk)) { Fail("end: flush", GetLastError()); return; }
		memset(g_buf, 0, kPlaceBytes);
		memcpy(g_buf, "USBDCMD", 7);
		g_buf[8] = 1;
		g_buf[12] = f[1];
		memcpy(g_buf + 16, g_asked.token, 16);
		{
			const DWORD crc = Crc32(g_buf, 508);
			for (int i = 0; i < 4; i++) g_buf[508 + i] = (BYTE)(crc >> (8 * i));
		}
		if (!At(g_disk, kPlace) || !WriteFile(g_disk, g_buf, kPlaceBytes, &n, NULL) || n != kPlaceBytes) { Fail("end", GetLastError(), n); return; }
		Ok();
		return;
	}
	Fail("unknown operation", ERROR_INVALID_FUNCTION);
}

int main(int argc, char **argv)
{
	g_in = GetStdHandle(STD_INPUT_HANDLE);
	g_out = GetStdHandle(STD_OUTPUT_HANDLE);
	if (argc != 2 || strcmp(argv[1], "--session") != 0 || GetFileType(g_in) != FILE_TYPE_PIPE) {
		fprintf(stderr, "maskrom-studio-rawdisk: part of Maskrom Studio; started by the app.\n");
		return 2;
	}
	g_buf = (BYTE *)VirtualAlloc(NULL, kBlock, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
	if (!g_buf) return 4;
	SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
	for (;;) {
		BYTE h[4];
		if (!ReadAll(h, 4)) break;
		const U64 n = Le(h, 4);
		if (n < 1 || n > kMaxFrame) { CloseAll(); return 3; }
		Bytes f((size_t)n);
		if (!ReadAll(&f[0], (DWORD)n)) break;
		Handle(f);
	}
	CloseAll();
	return 0;
}
