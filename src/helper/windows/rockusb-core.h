// Maskrom Studio's USB helper for Windows: carries single requests to a
// Rockchip board through Rockchip's own Rockusb driver (rockusb.sys).
//
// The device listing, the three handles, the control codes and the timed
// bulk transfer come from rkflash,
// https://github.com/BuildSoftwareBetter/rkflash at commit
// eabd01370bf4c93f34d4510d0bedf115a9b7cbcf (rkdeveloptool/RKScan.cpp and
// RKComm.cpp):
//   (C) Copyright 2017 Fuzhou Rockchip Electronics Co., Ltd
//   Seth Liu 2017.03.01
//   SPDX-License-Identifier: GPL-2.0+
// Changed for Maskrom Studio, 2026.
//
// This file is the part that knows the driver: handle(request) gives one
// answer, as src/rockusb/frames.ts describes both. How requests come in is
// the front's matter (rockusb-helper.cpp: stdin and stdout). It opens only a
// device it lists itself: USB vendor ID 2207, bound to Rockusb.

#pragma once
#include <windows.h>
#include <setupapi.h>
#include <cfgmgr32.h>
#include <winioctl.h>
#include <usbioctl.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>

typedef std::vector<BYTE> Bytes;

static const char kHello[] = "maskrom-studio-rockusb 1";
static const DWORD kMaxBlock = 1 << 20;
static const DWORD kMaxFrame = kMaxBlock + 64;
static const DWORD kMaxTimeout = 120000;
// METHOD_BUFFERED control codes of rockusb.sys: the vendor requests 0x471 and 0x472.
static const DWORD kVendor471 = 0x8000A000;
static const DWORD kVendor472 = 0x8000A004;
static const DWORD kResetPipes = 0x8000A008; // resets both, whatever pipe it is given (rkflash, Reset_Usb_Device)
// One program at a time drives a board; also for other programs built on this file.
static const char kMutex[] = "Global\\MaskromStudioRockusb";
static const GUID kUsbDevice = { 0xA5DCBF10, 0x6530, 0x11D2, { 0x90, 0x1F, 0x00, 0xC0, 0x4F, 0xB9, 0x51, 0xED } };

enum { EXIT_FRONT_CLOSED = 0, EXIT_ARGUMENTS = 2, EXIT_PROTOCOL = 3, EXIT_STUCK = 4 };

/** Set by the front: takes one whole answer (without a length). */
static void (*g_answer)(const Bytes &payload);
/** The open board is in MaskROM: no bulk command may go to it (rockusb/runner.ts serialOf). */
static bool g_maskrom;
static HANDLE g_device = INVALID_HANDLE_VALUE, g_pipeIn = INVALID_HANDLE_VALUE, g_pipeOut = INVALID_HANDLE_VALUE;

static DWORD Le32(const BYTE *p) { return p[0] | (p[1] << 8) | (p[2] << 16) | ((DWORD)p[3] << 24); }
static void PutLe32(Bytes &b, DWORD v) { for (int i = 0; i < 4; i++) b.push_back((BYTE)(v >> (8 * i))); }

static void CancelAll()
{
	HANDLE all[] = { g_pipeIn, g_pipeOut, g_device };
	for (int i = 0; i < 3; i++)
		if (all[i] != INVALID_HANDLE_VALUE) CancelIoEx(all[i], NULL);
}

// Not ExitProcess: that waits for the other thread's locks.
static void End(UINT code) { TerminateProcess(GetCurrentProcess(), code); Sleep(INFINITE); }

static void Ok(const BYTE *data = NULL, size_t n = 0)
{
	Bytes b(1, 0);
	if (n) b.insert(b.end(), data, data + n);
	g_answer(b);
}

static void Fail(const char *step, DWORD code, DWORD transferred = 0)
{
	Bytes b(1, 1);
	PutLe32(b, code);
	PutLe32(b, transferred);
	b.insert(b.end(), step, step + strlen(step));
	g_answer(b);
}

// --- devices -------------------------------------------------------------------

struct Device { std::string path, service, instance, location, details; };

static std::string Lower(std::string s)
{
	for (size_t i = 0; i < s.size(); i++) if (s[i] >= 'A' && s[i] <= 'Z') s[i] = (char)(s[i] + 32);
	return s;
}

static std::string Property(HDEVINFO info, SP_DEVINFO_DATA *dev, DWORD prop)
{
	char buf[512];
	memset(buf, 0, sizeof buf);
	if (!SetupDiGetDeviceRegistryPropertyA(info, dev, prop, NULL, (PBYTE)buf, sizeof buf - 2, NULL)) return "";
	for (char *c = buf; *c; c++) if (*c == '\t' || *c == '\n' || *c == '\r') *c = ' ';
	return buf;
}

static std::string Hex4(DWORD n) { char b[16]; snprintf(b, sizeof b, "%04lx", (unsigned long)n); return b; }

/** Version, date, maker and INF of the bound driver, from the registry. */
static std::string DriverOf(HDEVINFO info, SP_DEVINFO_DATA *dev)
{
	std::string key = Property(info, dev, SPDRP_DRIVER), out = "driver";
	if (key.empty()) return "no driver";
	static const char *const names[] = { "ProviderName", "DriverVersion", "DriverDate", "InfPath" };
	for (int i = 0; i < 4; i++) {
		char v[256];
		DWORD size = sizeof v - 1, type = 0;
		HKEY k;
		if (RegOpenKeyExA(HKEY_LOCAL_MACHINE, ("SYSTEM\\CurrentControlSet\\Control\\Class\\" + key).c_str(), 0, KEY_QUERY_VALUE, &k) != ERROR_SUCCESS) break;
		if (RegQueryValueExA(k, names[i], NULL, &type, (BYTE *)v, &size) == ERROR_SUCCESS && type == REG_SZ) { v[size] = 0; out += std::string(" ") + v; }
		RegCloseKey(k);
	}
	return out;
}

/** The device descriptor as the hub read it when the board was connected: asks the hub, nothing goes to the board. */
static std::string DescriptorOf(HDEVINFO info, SP_DEVINFO_DATA *dev)
{
	DWORD port = 0;
	DEVINST parent;
	char id[512];
	if (!SetupDiGetDeviceRegistryPropertyA(info, dev, SPDRP_ADDRESS, NULL, (PBYTE)&port, sizeof port, NULL) || port == 0) return "";
	if (CM_Get_Parent(&parent, dev->DevInst, 0) != CR_SUCCESS || CM_Get_Device_IDA(parent, id, sizeof id, 0) != CR_SUCCESS) return "";
	static const GUID hubs = { 0xF18A0E88, 0xC30C, 0x11D0, { 0x88, 0x15, 0x00, 0xA0, 0xC9, 0x06, 0xBE, 0xD8 } };
	std::string path = "\\\\?\\";
	for (char *c = id; *c; c++) path += *c == '\\' ? '#' : *c;
	char guid[64];
	snprintf(guid, sizeof guid, "#{%08lx-%04x-%04x-%02x%02x-%02x%02x%02x%02x%02x%02x}", (unsigned long)hubs.Data1, hubs.Data2, hubs.Data3,
		hubs.Data4[0], hubs.Data4[1], hubs.Data4[2], hubs.Data4[3], hubs.Data4[4], hubs.Data4[5], hubs.Data4[6], hubs.Data4[7]);
	HANDLE h = CreateFileA((path + guid).c_str(), GENERIC_WRITE, FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
	if (h == INVALID_HANDLE_VALUE) return "";
	Bytes buf(sizeof(USB_NODE_CONNECTION_INFORMATION_EX) + 32 * sizeof(USB_PIPE_INFO), 0);
	USB_NODE_CONNECTION_INFORMATION_EX *n = (USB_NODE_CONNECTION_INFORMATION_EX *)&buf[0];
	n->ConnectionIndex = port;
	DWORD got = 0;
	BOOL ok = DeviceIoControl(h, IOCTL_USB_GET_NODE_CONNECTION_INFORMATION_EX, n, (DWORD)buf.size(), n, (DWORD)buf.size(), &got, NULL);
	CloseHandle(h);
	if (!ok) return "";
	const USB_DEVICE_DESCRIPTOR &d = n->DeviceDescriptor;
	return "descriptor bcdUSB " + Hex4(d.bcdUSB) + " bcdDevice " + Hex4(d.bcdDevice) + " " + Hex4(d.idVendor) + ":" + Hex4(d.idProduct)
		+ " iSerialNumber " + std::to_string(d.iSerialNumber) + " iProduct " + std::to_string(d.iProduct) + " bMaxPacketSize0 " + std::to_string(d.bMaxPacketSize0)
		+ ", speed " + std::to_string(n->Speed) + ", open pipes " + std::to_string(n->NumberOfOpenPipes);
}

/**
 * For the log, and for LoaderMode. The driver is kept per device path: the list is asked for twice a second. The
 * descriptor is not kept: a board that goes from Loader to MaskROM mode may come back under the same path.
 */
static std::string DetailsOf(HDEVINFO info, SP_DEVINFO_DATA *dev, const std::string &instance)
{
	static std::map<std::string, std::string> known;
	std::map<std::string, std::string>::iterator it = known.find(instance);
	if (it == known.end()) {
		std::string s = DriverOf(info, dev);
		char hw[512] = "";
		if (SetupDiGetDeviceRegistryPropertyA(info, dev, SPDRP_HARDWAREID, NULL, (PBYTE)hw, sizeof hw - 2, NULL)) s += std::string(", ") + hw;
		it = known.insert(std::make_pair(instance, s)).first;
	}
	const std::string d = DescriptorOf(info, dev);
	return d.empty() ? it->second : it->second + ", " + d;
}

/** An odd USB version in the descriptor is Rockchip's Loader mode, never the boot ROM (rockusb/runner.ts inLoaderMode). */
static bool LoaderMode(const std::string &details)
{
	static const char key[] = "descriptor bcdUSB ";
	const size_t at = details.rfind(key);
	return at != std::string::npos && (strtoul(details.substr(at + sizeof key - 1, 4).c_str(), NULL, 16) & 1) != 0;
}

/** Every present USB device with vendor ID 2207; false with *err when Windows gives no list. */
static bool List(std::vector<Device> &out, DWORD *err)
{
	HDEVINFO info = SetupDiGetClassDevsA(&kUsbDevice, NULL, NULL, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
	if (info == INVALID_HANDLE_VALUE) { *err = GetLastError(); return false; }
	bool ok = true;
	for (DWORD i = 0; ; i++) {
		SP_DEVICE_INTERFACE_DATA iface;
		memset(&iface, 0, sizeof iface);
		iface.cbSize = sizeof iface;
		if (!SetupDiEnumDeviceInterfaces(info, NULL, &kUsbDevice, i, &iface)) {
			*err = GetLastError();
			ok = *err == ERROR_NO_MORE_ITEMS;
			break;
		}
		DWORD need = 0;
		SetupDiGetDeviceInterfaceDetailA(info, &iface, NULL, 0, &need, NULL);
		if (need < sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_A)) continue;
		Bytes buf(need);
		PSP_DEVICE_INTERFACE_DETAIL_DATA_A detail = (PSP_DEVICE_INTERFACE_DETAIL_DATA_A)&buf[0];
		detail->cbSize = sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_A);
		SP_DEVINFO_DATA dev;
		memset(&dev, 0, sizeof dev);
		dev.cbSize = sizeof dev;
		if (!SetupDiGetDeviceInterfaceDetailA(info, &iface, detail, need, NULL, &dev)) continue;
		Device d;
		d.path = detail->DevicePath;
		if (Lower(d.path).find("#vid_2207&pid_") == std::string::npos) continue;
		d.service = Property(info, &dev, SPDRP_SERVICE);
		d.location = Property(info, &dev, SPDRP_LOCATION_INFORMATION);
		char id[512] = "";
		if (SetupDiGetDeviceInstanceIdA(info, &dev, id, sizeof id, NULL)) d.instance = id;
		d.details = DetailsOf(info, &dev, d.path);
		out.push_back(d);
	}
	SetupDiDestroyDeviceInfoList(info);
	return ok;
}

static void CloseBoard()
{
	HANDLE *all[] = { &g_pipeOut, &g_pipeIn, &g_device };
	for (int i = 0; i < 3; i++)
		if (*all[i] != INVALID_HANDLE_VALUE) { CloseHandle(*all[i]); *all[i] = INVALID_HANDLE_VALUE; }
}

static bool OpenPart(HANDLE *h, const std::string &path, DWORD access, DWORD share, DWORD flags, const char *step)
{
	*h = CreateFileA(path.c_str(), access, share, NULL, OPEN_EXISTING, flags | FILE_ATTRIBUTE_NORMAL, NULL);
	if (*h != INVALID_HANDLE_VALUE) return true;
	DWORD e = GetLastError();
	CloseBoard();
	Fail(step, e);
	return false;
}

/** Taken at the first open and kept until the process ends; the one before may need a moment to end. */
static bool AloneOnBoard(DWORD *err)
{
	static HANDLE m;
	if (m) return true;
	HANDLE h = CreateMutexA(NULL, FALSE, kMutex);
	if (!h) { *err = GetLastError(); return false; }
	DWORD w = WaitForSingleObject(h, 5000);
	if (w == WAIT_OBJECT_0 || w == WAIT_ABANDONED) { m = h; return true; }
	*err = w == WAIT_TIMEOUT ? ERROR_BUSY : GetLastError();
	CloseHandle(h);
	return false;
}

static void OpenBoard(const std::string &path)
{
	CloseBoard();
	DWORD busy = 0;
	if (!AloneOnBoard(&busy)) { Fail("open: another program is working with a board", busy); return; }
	std::vector<Device> all;
	DWORD err = 0;
	if (!List(all, &err)) { Fail("list the devices", err); return; }
	bool known = false;
	g_maskrom = true;
	for (size_t i = 0; i < all.size(); i++)
		if (Lower(all[i].path) == Lower(path) && Lower(all[i].service) == "rockusb") {
			known = true;
			// Without a serial number Windows makes the instance name itself, with "&" in it.
			const std::string last = all[i].instance.substr(all[i].instance.rfind('\\') + 1);
			g_maskrom = (last.empty() || last.find('&') != std::string::npos) && !LoaderMode(all[i].details);
		}
	if (!known) { Fail("open: not a board on the Rockusb driver", ERROR_FILE_NOT_FOUND); return; }
	// The share modes are the driver's: with others the pipes lock each other out.
	if (!OpenPart(&g_device, path, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, 0, "open the device")) return;
	if (!OpenPart(&g_pipeIn, path + "\\PIPE00", GENERIC_READ, FILE_SHARE_READ, FILE_FLAG_OVERLAPPED, "open the read pipe")) return;
	if (!OpenPart(&g_pipeOut, path + "\\PIPE01", GENERIC_WRITE, FILE_SHARE_WRITE, FILE_FLAG_OVERLAPPED, "open the write pipe")) return;
	Ok();
}

// --- transfers -----------------------------------------------------------------

/** One read or write with a timeout. A timeout cancels it and gives ERROR_TIMEOUT. */
static bool Transfer(HANDLE h, BYTE *buf, DWORD size, bool read, DWORD timeout, DWORD *done, DWORD *err, const char *step)
{
	*done = 0;
	OVERLAPPED ov;
	memset(&ov, 0, sizeof ov);
	ov.hEvent = CreateEventA(NULL, TRUE, FALSE, NULL);
	if (!ov.hEvent) { *err = GetLastError(); return false; }
	BOOL ok = read ? ReadFile(h, buf, size, NULL, &ov) : WriteFile(h, buf, size, NULL, &ov);
	*err = ok ? 0 : GetLastError();
	if (!ok && *err != ERROR_IO_PENDING) { CloseHandle(ov.hEvent); return false; }
	bool late = WaitForSingleObject(ov.hEvent, timeout) != WAIT_OBJECT_0;
	if (late) {
		CancelIoEx(h, &ov);
		if (WaitForSingleObject(ov.hEvent, 2000) != WAIT_OBJECT_0) {
			// The driver still owns the buffer: say so, then end; the buffer must not be freed.
			Fail((std::string(step) + ", which could not be cancelled").c_str(), ERROR_TIMEOUT);
			End(EXIT_STUCK);
		}
	}
	ok = GetOverlappedResult(h, &ov, done, FALSE);
	*err = late ? ERROR_TIMEOUT : ok ? 0 : GetLastError();
	CloseHandle(ov.hEvent);
	return *err == 0;
}

struct Watch { HANDLE done; DWORD timeout; volatile LONG fired; };
static DWORD WINAPI WatchThread(void *p)
{
	Watch *w = (Watch *)p;
	if (WaitForSingleObject(w->done, w->timeout) == WAIT_OBJECT_0) return 0;
	InterlockedExchange(&w->fired, 1);
	CancelIoEx(g_device, NULL);
	if (WaitForSingleObject(w->done, 2000) == WAIT_OBJECT_0) return 0;
	End(EXIT_STUCK);
	return 0;
}

/** One control request to the driver, with a timeout. The device handle is a synchronous one, as rkflash opens it, so another thread keeps the time. */
static bool Control(DWORD code, const BYTE *data, DWORD size, DWORD timeout, DWORD *n, DWORD *err)
{
	*n = 0;
	Watch w = { CreateEventA(NULL, TRUE, FALSE, NULL), timeout, 0 };
	HANDLE th = w.done ? CreateThread(NULL, 0, WatchThread, &w, 0, NULL) : NULL;
	if (!th) { *err = GetLastError(); if (w.done) CloseHandle(w.done); return false; }
	BOOL ok = DeviceIoControl(g_device, code, (void *)data, size, NULL, 0, n, NULL);
	*err = ok ? 0 : GetLastError();
	SetEvent(w.done);
	WaitForSingleObject(th, INFINITE);
	CloseHandle(th);
	CloseHandle(w.done);
	if (!ok && w.fired) *err = ERROR_TIMEOUT;
	return ok != 0;
}

static void Vendor(const Bytes &f)
{
	if (f.size() < 8 || f.size() > 7 + 4096) { Fail("loader request: wrong length", ERROR_INVALID_PARAMETER); return; }
	DWORD timeout = Le32(&f[1]);
	DWORD request = f[5] | (f[6] << 8);
	if ((request != 0x471 && request != 0x472) || timeout == 0 || timeout > kMaxTimeout) { Fail("loader request: not allowed", ERROR_INVALID_PARAMETER); return; }
	if (g_device == INVALID_HANDLE_VALUE) { Fail("loader request: no board is open", ERROR_INVALID_HANDLE); return; }
	DWORD n, e;
	if (!Control(request == 0x471 ? kVendor471 : kVendor472, &f[7], (DWORD)f.size() - 7, timeout, &n, &e)) {
		Fail(request == 0x471 ? "loader request 0x471" : "loader request 0x472", e, n);
		return;
	}
	Bytes b;
	PutLe32(b, n);
	Ok(&b[0], b.size());
}

/**
 * After a failed bulk transfer: reset the pipes and read away what the board still sends, so that a late
 * answer is not there for the next command. The caller gets the first failure; a failed reset is named too.
 */
static void FailBulk(const char *step, DWORD code, DWORD transferred)
{
	std::string s = step;
	BYTE pipe = 0x81;
	DWORD n, e;
	if (!Control(kResetPipes, &pipe, 1, 3000, &n, &e)) s += "; resetting the pipes failed with Windows error " + std::to_string(e);
	else if (strncmp(step, "receive", 7) == 0) {
		Bytes rest(64 * 1024);
		DWORD total = 0;
		for (int i = 0; i < 32 && Transfer(g_pipeIn, &rest[0], (DWORD)rest.size(), true, 100, &n, &e, "empty the read pipe") && n > 0; i++) total += n;
		if (total) s += "; " + std::to_string(total) + " late bytes dropped";
	}
	Fail(s.c_str(), code, transferred);
}

/** Whether a command block is one the app uses, with the data lengths that belong to it. */
static bool Allowed(const BYTE *cbw, DWORD in, DWORD out)
{
	if (Le32(cbw) != 0x43425355) return false;
	DWORD bytes = (((DWORD)cbw[22] << 8) | cbw[23]) * 512;
	switch (cbw[15]) {
	case 0x14: return bytes > 0 && in == bytes && out == 0;  // read sectors
	case 0x15: return bytes > 0 && out == bytes && in == 0;  // write sectors
	case 0x1A: return in == 512 && out == 0;                 // flash info
	case 0x1B: return in == 512 && out == 0;                 // chip info
	case 0xAA: return in == 512 && out == 0;                 // capability
	case 0x2A: return in == 0 && out == 0;                   // select storage
	case 0x2B: return in == 4 && out == 0;                   // read storage
	case 0xFF: return in == 0 && out == 0 && (cbw[16] == 0 || cbw[16] == 3); // reset; 3: to MaskROM mode
	}
	return false;
}

static void Bulk(Bytes &f)
{
	const DWORD head = 1 + 4 + 4;
	if (f.size() < head + 31) { Fail("command: wrong length", ERROR_INVALID_PARAMETER); return; }
	DWORD timeout = Le32(&f[1]), in = Le32(&f[5]), out = (DWORD)f.size() - head - 31;
	BYTE *cbw = &f[head];
	if (timeout == 0 || timeout > kMaxTimeout || in > kMaxBlock || out > kMaxBlock || !Allowed(cbw, in, out)) { Fail("command: not allowed", ERROR_INVALID_PARAMETER); return; }
	if (g_pipeIn == INVALID_HANDLE_VALUE) { Fail("command: no board is open", ERROR_INVALID_HANDLE); return; }
	if (g_maskrom) { Fail("command: not sent, the board is in MaskROM mode", ERROR_NOT_SUPPORTED); return; }
	DWORD n, e;
	if (!Transfer(g_pipeOut, cbw, 31, false, timeout, &n, &e, "send the command") || n != 31) { FailBulk("send the command", e, n); return; }
	if (out && (!Transfer(g_pipeOut, cbw + 31, out, false, timeout, &n, &e, "send the data") || n != out)) { FailBulk("send the data", e, n); return; }
	Bytes a(1 + 13 + in, 0);
	DWORD got = 0;
	if (in && !Transfer(g_pipeIn, &a[14], in, true, timeout, &got, &e, "receive the data")) { FailBulk("receive the data", e, got); return; }
	// A loader without the command sends the status at once (mainline U-Boot): no data then, and no second status to wait for.
	if (in && got == 13 && Le32(&a[14]) == 0x53425355 && Le32(&a[18]) == Le32(cbw + 4)) {
		a.erase(a.begin() + 1, a.begin() + 14);
		a.resize(14);
		g_answer(a);
		return;
	}
	if (!Transfer(g_pipeIn, &a[1], 13, true, timeout, &n, &e, "receive the status") || n != 13) { FailBulk("receive the status", e, n); return; }
	a.resize(14 + got);
	g_answer(a);
}

static void Handle(Bytes &f)
{
	switch (f[0]) {
	case 'H': Ok((const BYTE *)kHello, strlen(kHello)); return;
	case 'L': {
		std::vector<Device> all;
		DWORD err = 0;
		if (!List(all, &err)) { Fail("list the devices", err); return; }
		std::string s;
		for (size_t i = 0; i < all.size(); i++) s += all[i].path + "\t" + all[i].service + "\t" + all[i].instance + "\t" + all[i].location + "\t" + all[i].details + "\n";
		Ok((const BYTE *)s.data(), s.size());
		return;
	}
	case 'O': OpenBoard(std::string(f.begin() + 1, f.end())); return;
	case 'V': Vendor(f); return;
	case 'B': Bulk(f); return;
	case 'C': CloseBoard(); Ok(); return;
	}
	Fail("unknown operation", ERROR_INVALID_FUNCTION);
}
