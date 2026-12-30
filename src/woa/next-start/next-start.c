/*
 * woa-next.exe S: makes the Windows whose EFI partition is S: the next one the board starts, from WinPE
 * (stage-scripts.ts, step 5b). It writes the firmware's variables itself, because bcdedit first has to find
 * "the system's" EFI partition: with two of them it takes the one the firmware has an entry for, the other
 * Windows', and refuses S: (src/woa/boot-next.ts).
 *
 * What it writes, each read back: a boot entry for \EFI\Microsoft\Boot\bootmgfw.efi on that partition, unless
 * the boot order has one; that entry behind all others in BootOrder; BootNext. No entry of another system is
 * changed or deleted. When a step fails, what was written before it is taken back.
 *
 * Exit code 0: BootNext is set. 1: it is not, and the variables are as they were. One line for each step.
 *
 * The entry has no optional data. Windows' own tag names an object of the BCD: one that is not in the BCD beside
 * the boot manager ends in 0xc0000098, and Maskrom Studio 0.5.3 left such entries (bcdedit had made the object in
 * the other Windows' BCD). An entry for this partition with such a tag is written anew without it.
 *
 * Built without a C runtime by scripts/build-next-start.sh into next-start-exe.ts.
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
typedef void *HANDLE;
typedef int BOOL;
#ifndef HOST_TEST           /* test/next-start-host.c has its own */
#define API __declspec(dllimport)
#endif

API HANDLE GetStdHandle (u32);
API BOOL WriteFile (HANDLE, const void *, u32, u32 *, void *);
API u16 *GetCommandLineW (void);
API HANDLE CreateFileW (const u16 *, u32, u32, void *, u32, u32, HANDLE);
API BOOL DeviceIoControl (HANDLE, u32, void *, u32, void *, u32, u32 *, void *);
API BOOL CloseHandle (HANDLE);
API u32 GetLastError (void);
API HANDLE GetCurrentProcess (void);
API u32 GetFirmwareEnvironmentVariableW (const u16 *, const u16 *, void *, u32);
API BOOL SetFirmwareEnvironmentVariableExW (const u16 *, const u16 *, const void *, u32, u32);
API BOOL OpenProcessToken (HANDLE, u32, HANDLE *);
API BOOL LookupPrivilegeValueW (const u16 *, const u16 *, u64 *);
API BOOL AdjustTokenPrivileges (HANDLE, BOOL, void *, u32, void *, u32 *);
API void ExitProcess (u32);

#define GLOBAL_GUID  L"{8BE4DF61-93CA-11D2-AA0D-00E098032B8C}"
#define NOT_FOUND    203u      /* ERROR_ENVVAR_NOT_FOUND */
#define NV_BS_RT     7u
#define BOOTMGR      L"\\EFI\\Microsoft\\Boot\\bootmgfw.efi"
#define NAME         L"Windows Boot Manager"
#define MAX_VAR      4096u
#define MAX_ORDER    256u

#ifndef HOST_TEST
/* clang makes calls to these from plain loops and assignments */
void *memcpy (void *d, const void *s, u64 n) { u8 *a = d; const u8 *b = s; while (n--) { *a++ = *b++; __asm__ volatile (""); } return d; }
void *memset (void *d, int c, u64 n) { u8 *a = d; while (n--) { *a++ = (u8)c; __asm__ volatile (""); } return d; }

#endif

static HANDLE Out;
static char   Line[512];
static u32    At;

static void Ch (char c) { if (At < sizeof (Line) - 2) { Line[At++] = c; } }
static void Str (const char *s) { while (*s) { Ch (*s++); } }
static void Hex (u32 v, u32 digits) { while (digits--) { Ch ("0123456789ABCDEF"[(v >> (4 * digits)) & 15]); } }
static void Num (u32 v) { char b[10]; u32 n = 0; do { b[n++] = (char)('0' + v % 10); v /= 10; } while (v); while (n) { Ch (b[--n]); } }
static void End (void) { u32 n; Line[At++] = '\r'; Line[At++] = '\n'; WriteFile (Out, Line, At, &n, 0); At = 0; }
static void Say (const char *what, u32 number, const char *then) { Str (what); Hex (number, 4); Str (then); End (); }
static void Failed (const char *what, u32 error) { Str (what); Str (": failed, error "); Num (error); End (); }

static int Same (const void *x, const void *y, u32 n) { const u8 *a = x, *b = y; while (n--) { if (*a++ != *b++) { return 0; } } return 1; }
static u32 Len16 (const u16 *s) { u32 n = 0; while (s[n]) { n++; } return n; }
static u16 Lower (u16 c) { return (c >= 'A' && c <= 'Z') ? (u16)(c + 32) : c; }

static void BootName (u16 *out, u32 n) {
  const u16 *b = L"Boot";
  u32 i;
  for (i = 0; i < 4; i++) { out[i] = b[i]; out[4 + i] = L"0123456789ABCDEF"[(n >> (12 - 4 * i)) & 15]; }
  out[8] = 0;
}

/* Bytes read, or 0 with *Error (NOT_FOUND: there is no such variable). */
static u32 Get (const u16 *name, u8 *buf, u32 *Error) {
  u32 n = GetFirmwareEnvironmentVariableW (name, GLOBAL_GUID, buf, MAX_VAR);
  *Error = n ? 0 : GetLastError ();
  return n;
}

static u8 Check[MAX_VAR];

/* Written and read back the same; size 0 deletes. */
static u32 Set (const u16 *name, const void *data, u32 size) {
  u32 error, n;
  if (!SetFirmwareEnvironmentVariableExW (name, GLOBAL_GUID, data, size, NV_BS_RT)) {
    error = GetLastError ();
    return (size == 0 && error == NOT_FOUND) ? 0 : (error ? error : 31u);
  }
  n = Get (name, Check, &error);
  if (size == 0) { return (n == 0 && error == NOT_FOUND) ? 0 : 13u; }
  return (n == size && Same (Check, data, size)) ? 0 : 13u;     /* ERROR_INVALID_DATA */
}

/* Does the optional data name {bootmgr}, which every BCD has? */
static int Bootmgr (const u8 *d, u32 size) {
  const u16 *t = L"BCDOBJECT={9dea862c-5cdd-4e70-acc1-f32b344d4795}";
  u32 i;
  if (size < 20 + 2 * 48) { return 0; }
  for (i = 0; i < 48; i++) { if (Lower ((u16)(d[20 + 2 * i] | (d[21 + 2 * i] << 8))) != Lower (t[i])) { return 0; } }
  return 1;
}

/* 0: this entry does not start bootmgfw.efi on the partition. 1: it does, without a tag. 2: with Windows' tag for
   {bootmgr}. 3: with a tag for something else. */
static u32 Starts (const u8 *b, u32 size, const u8 *guid) {
  u32 at = 6, end, len, i, ours = 0, file = 0;
  if (size < 8 || !(b[0] & 1)) { return 0; }
  while (at + 1 < size && (b[at] || b[at + 1])) { at += 2; }
  at += 2;
  end = at + (u32)(b[4] | (b[5] << 8));
  if (end > size) { return 0; }
  while (at + 4 <= end && b[at] != 0x7F) {
    len = (u32)(b[at + 2] | (b[at + 3] << 8));
    if (len < 4 || at + len > end) { return 0; }
    if (b[at] == 4 && b[at + 1] == 1 && len >= 42 && b[at + 41] == 2 && Same (b + at + 24, guid, 16)) { ours = 1; }
    if (b[at] == 4 && b[at + 1] == 4 && len >= 4 + 2 * sizeof (BOOTMGR) / 2) {
      for (i = 0; i < sizeof (BOOTMGR) / 2; i++) { if (Lower ((u16)(b[at + 4 + 2 * i] | (b[at + 5 + 2 * i] << 8))) != Lower (BOOTMGR[i])) { break; } }
      file = (i == sizeof (BOOTMGR) / 2);
    }
    at += len;
  }
  if (!ours || !file) { return 0; }
  if (end + 7 > size || !Same (b + end, "WINDOWS", 7)) { return 1; }
  return Bootmgr (b + end, size - end) ? 2 : 3;
}

typedef struct { u32 Style, Pad; u64 Start, Length; u32 Number; u8 Rewrite, Service, Pad2[2]; u8 Type[16], Id[16]; u64 Attributes; u16 Name[36]; } PART;
typedef struct { u64 Cylinders; u32 Media, Tracks, Sectors, BytesPerSector; } GEOMETRY;

static PART     Part;
static GEOMETRY Disk;
static u8       Var[MAX_VAR], Entry[512];
static u16      Order[MAX_ORDER + 1], OldNext[2];

#define MAX_BAD 4u
static struct { u32 Number, Size; u8 Data[1024]; } Bad[MAX_BAD];      /* as they were */

static u32 Privilege (void) {
  struct { u32 Count; u32 Luid[2]; u32 Attributes; } p;
  HANDLE token;
  u64 luid;
  u32 error;
  if (!OpenProcessToken (GetCurrentProcess (), 0x28, &token)) { return GetLastError (); }
  if (!LookupPrivilegeValueW (0, L"SeSystemEnvironmentPrivilege", &luid)) { return GetLastError (); }
  p.Count = 1; p.Luid[0] = (u32)luid; p.Luid[1] = (u32)(luid >> 32); p.Attributes = 2;
  AdjustTokenPrivileges (token, 0, &p, 0, 0, 0);
  error = GetLastError ();
  CloseHandle (token);
  return error;
}

static u32 Put (u32 at, const void *d, u32 n) { memcpy (Entry + at, d, n); return at + n; }

static u32 MakeEntry (void) {
  static const u8 esp[16] = { 0x28, 0x73, 0x2A, 0xC1, 0x1F, 0xF8, 0xD2, 0x11, 0xBA, 0x4B, 0x00, 0xA0, 0xC9, 0x3E, 0xC9, 0x3B };
  static const u8 head[4] = { 4, 1, 42, 0 }, last[4] = { 0x7F, 0xFF, 4, 0 }, kind[2] = { 2, 2 };
  u8  file[4] = { 4, 4, (u8)(4 + sizeof (BOOTMGR)), 0 };
  u32 active = 1, at;
  u16 paths = (u16)(42 + 4 + sizeof (BOOTMGR) + 4);
  u64 start = Part.Start / Disk.BytesPerSector, size = Part.Length / Disk.BytesPerSector;
  if (!Same (Part.Type, esp, 16)) { return 0; }
  at = Put (0, &active, 4);
  at = Put (at, &paths, 2);
  at = Put (at, NAME, sizeof (NAME));
  at = Put (at, head, 4);
  at = Put (at, &Part.Number, 4);
  at = Put (at, &start, 8);
  at = Put (at, &size, 8);
  at = Put (at, Part.Id, 16);
  at = Put (at, kind, 2);
  at = Put (at, file, 4);
  at = Put (at, BOOTMGR, sizeof (BOOTMGR));
  return Put (at, last, 4);
}

static u32 Run (u16 letter) {
  u16    path[7] = { '\\', '\\', '.', '\\', letter, ':', 0 }, name[9];
  u32    error, n, count, i, kind, pick = 0x10000, tagged = 0, made = 0, bad = 0, size, next;
  u16    value;
  HANDLE volume = CreateFileW (path, 0x80000000u, 3, 0, 3, 0, 0);

  if (volume == (HANDLE)-1ll) { Failed ("the EFI partition", GetLastError ()); return 1; }
  if (!DeviceIoControl (volume, 0x70048, 0, 0, &Part, sizeof (Part), &n, 0)) { Failed ("its place on the disk", GetLastError ()); return 1; }
  if (!DeviceIoControl (volume, 0x70000, 0, 0, &Disk, sizeof (Disk), &n, 0)) { Failed ("the size of a sector", GetLastError ()); return 1; }
  CloseHandle (volume);
  if (Part.Style != 1 || !Disk.BytesPerSector || !(size = MakeEntry ())) { Str ("this is no EFI partition of a GPT disk"); End (); return 1; }
  Str ("the EFI partition: number "); Num (Part.Number); Str (", id ");
  for (i = 0; i < 16; i++) { Hex (Part.Id[i], 2); }
  End ();

  if ((error = Privilege ()) != 0) { Failed ("the right to the firmware's variables", error); return 1; }
  n = Get (L"BootOrder", (u8 *)Order, &error);
  if (!n && error != NOT_FOUND) { Failed ("reading BootOrder", error); return 1; }
  count = n / 2;
  if (count >= MAX_ORDER) { Str ("BootOrder is too long"); End (); return 1; }
  next = Get (L"BootNext", Var, &error);
  if (!next && error != NOT_FOUND) { Failed ("reading BootNext", error); return 1; }
  if (next > 2) { next = 2; }
  memcpy (OldNext, Var, next);

  /* Of several entries for one Windows the firmware keeps the first with Windows' tag, else the first. */
  Str ("BootOrder:");
  for (i = 0; i < count; i++) {
    Ch (' '); Hex (Order[i], 4);
    BootName (name, Order[i]);
    if (!(n = Get (name, Var, &error))) { Ch ('?'); continue; }
    kind = Starts (Var, n, Part.Id);
    if (kind == 3 && bad < MAX_BAD && n <= sizeof (Bad[0].Data)) {
      Ch ('!');
      Bad[bad].Number = Order[i]; Bad[bad].Size = n; memcpy (Bad[bad].Data, Var, n); bad++;
    }
    if (kind && (pick == 0x10000 || (kind == 2 && !tagged))) { pick = Order[i]; tagged = kind == 2; }
  }
  End ();

  for (i = 0; i < bad; i++) {
    BootName (name, Bad[i].Number);
    if ((error = Set (name, Entry, size)) != 0) { Failed ("writing the entry without its tag", error); bad = i + 1; goto back; }
    Say ("Boot", Bad[i].Number, " named an object that is not in this BCD: written without it");
  }

  if (pick == 0x10000) {
    for (i = 0; i < 0x1000; i++) {
      for (n = 0; n < count && Order[n] != i; n++) { }
      if (n < count) { continue; }
      BootName (name, i);
      if (!Get (name, Var, &error) && error == NOT_FOUND) { break; }
      if (error && error != NOT_FOUND && error != 122) { Failed ("looking for a free entry", error); goto back; }
    }
    if (i == 0x1000) { Str ("no free boot entry"); End (); goto back; }
    pick = i;
    if ((error = Set (name, Entry, size)) != 0) { Failed ("writing the boot entry", error); Set (name, 0, 0); return 1; }
    made = 1;
    Say ("Boot", pick, " written");
    Order[count] = (u16)pick;
    if ((error = Set (L"BootOrder", Order, 2 * count + 2)) != 0) { Failed ("writing BootOrder", error); made = 2; goto back; }
    made = 2;
    Say ("Boot", pick, " put last in BootOrder");
  } else {
    Say ("Boot", pick, " is there already");
  }

  value = (u16)pick;
  if ((error = Set (L"BootNext", &value, 2)) != 0) {
    Failed ("writing BootNext", error);
    error = Set (L"BootNext", OldNext, next);
    if (error) { Failed ("putting BootNext back", error); }
    goto back;
  }
  Say ("the next start is Boot", pick, "");
  return 0;

back:
  if (made == 2 && (error = Set (L"BootOrder", Order, 2 * count)) != 0) { Failed ("putting BootOrder back", error); }
  if (made) {
    BootName (name, pick);
    error = Set (name, 0, 0);
    if (error) { Failed ("taking the boot entry back", error); } else { Say ("Boot", pick, " taken back"); }
  }
  for (i = 0; i < bad; i++) {
    BootName (name, Bad[i].Number);
    if ((error = Set (name, Bad[i].Data, Bad[i].Size)) != 0) { Failed ("putting an entry back", error); }
  }
  return 1;
}

/* Windows for ARM64 starts no program without these (0xC000007B): a load configuration, here with nothing in it but
   its size and the place of a cookie, and with that pointer a relocation table. */
#ifndef HOST_TEST
u64 __security_cookie = 0x2B992DDFA232ull;
__attribute__ ((used)) const struct { u32 Size; u8 A[84]; u64 *Cookie; u8 B[224]; } _load_config_used = { 320, { 0 }, &__security_cookie, { 0 } };
#endif

void Start (void) {
  u16 *c = GetCommandLineW ();
  u32 n = Len16 (c);
  Out = GetStdHandle ((u32)-11);
  while (n && c[n - 1] == ' ') { n--; }
  if (n < 3 || c[n - 1] != ':' || Lower (c[n - 2]) < 'a' || Lower (c[n - 2]) > 'z' || c[n - 3] != ' ') { Str ("woa-next.exe S:"); End (); ExitProcess (2); }
  ExitProcess (Run (c[n - 2]));
}
