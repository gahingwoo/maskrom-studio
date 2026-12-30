/* next-start.c on this computer, with a firmware in memory (test/boot-next.test.ts).
   host <variables, each written or deleted, may fail from this call on; 0: none fails> <scene> */
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define HOST_TEST
#define API
#include "../src/woa/next-start/next-start.c"

static struct { u16 Name[16]; u8 Data[512]; u32 Size; } V[64];
static u32 LastError; static int Calls, FailAt;
static int Eq (const u16 *a, const u16 *b) { while (*a && *a == *b) { a++; b++; } return *a == *b; }
static int Find (const u16 *n) { for (int i = 0; i < 64; i++) { if (V[i].Size && Eq (V[i].Name, n)) { return i; } } return -1; }
static void Store (const u16 *n, const void *d, u32 size) {
  int i = Find (n);
  if (i < 0) { for (i = 0; V[i].Size; i++) { } }
  V[i].Size = size; memcpy (V[i].Data, d, size); memset (V[i].Name, 0, 32); for (int k = 0; n[k]; k++) { V[i].Name[k] = n[k]; }
}
HANDLE GetStdHandle (u32 n) { (void)n; return 0; }
BOOL WriteFile (HANDLE h, const void *d, u32 n, u32 *w, void *o) { (void)h; (void)o; *w = n; fwrite (d, 1, n, stderr); return 1; }
u16 *GetCommandLineW (void) { return (u16 *)L"\"D:\\woa-next.exe\" S:"; }
HANDLE CreateFileW (const u16 *n, u32 a, u32 b, void *c, u32 d, u32 e, HANDLE f) { (void)a; (void)b; (void)c; (void)d; (void)e; (void)f; return n[4] == 'S' ? (HANDLE)1 : (HANDLE)-1ll; }
BOOL DeviceIoControl (HANDLE h, u32 code, void *a, u32 b, void *out, u32 size, u32 *n, void *o) {
  static const u8 esp[16] = { 0x28, 0x73, 0x2A, 0xC1, 0x1F, 0xF8, 0xD2, 0x11, 0xBA, 0x4B, 0x00, 0xA0, 0xC9, 0x3E, 0xC9, 0x3B };
  (void)h; (void)a; (void)b; (void)o; memset (out, 0, size); *n = size;
  if (code == 0x70048) { PART *p = out; p->Style = 1; p->Start = 1048576; p->Length = 272629760; p->Number = 1; memcpy (p->Type, esp, 16); memset (p->Id, 0xAA, 16); }
  else { ((GEOMETRY *)out)->BytesPerSector = 512; }
  return 1;
}
BOOL CloseHandle (HANDLE h) { (void)h; return 1; }
u32 GetLastError (void) { return LastError; }
HANDLE GetCurrentProcess (void) { return 0; }
u32 GetFirmwareEnvironmentVariableW (const u16 *n, const u16 *g, void *b, u32 size) {
  int i = Find (n); (void)g; (void)size;
  if (i < 0) { LastError = NOT_FOUND; return 0; }
  memcpy (b, V[i].Data, V[i].Size); return V[i].Size;
}
BOOL SetFirmwareEnvironmentVariableExW (const u16 *n, const u16 *g, const void *d, u32 size, u32 attr) {
  int i = Find (n); (void)g;
  if (attr != 7) { abort (); }
  if (++Calls == FailAt) { LastError = 1117; return 0; }
  if (size) { Store (n, d, size); return 1; }
  if (i < 0) { LastError = NOT_FOUND; return 0; }
  V[i].Size = 0; return 1;
}
BOOL OpenProcessToken (HANDLE p, u32 a, HANDLE *t) { (void)p; (void)a; *t = 0; return 1; }
BOOL LookupPrivilegeValueW (const u16 *s, const u16 *n, u64 *l) { (void)s; (void)n; *l = 22; return 1; }
BOOL AdjustTokenPrivileges (HANDLE t, BOOL o, void *p, u32 l, void *a, u32 *b) { (void)t; (void)o; (void)p; (void)l; (void)a; (void)b; LastError = 0; return 1; }

static void Dump (void) {
  for (int n = 0; n < 0x20; n++) { u16 name[9]; BootName (name, (u32)n); int i = Find (name); if (i >= 0) { printf ("%04X:%u:", n, V[i].Size); for (u32 k = 0; k < V[i].Size; k++) { printf ("%02x", V[i].Data[k]); } printf ("\n"); } }
  int o = Find (L"BootOrder"), x = Find (L"BootNext");
  printf ("order"); for (u32 k = 0; o >= 0 && k < V[o].Size; k += 2) { printf (" %04X", V[o].Data[k] | V[o].Data[k + 1] << 8); }
  printf ("\nnext %s", ""); if (x >= 0) { printf ("%04X", V[x].Data[0] | V[x].Data[1] << 8); } printf ("\n");
}
/* An entry for bootmgfw.efi on the partition with this byte as its id. */
/* tagged 1: Windows' tag for {bootmgr}; 2: for an object of another BCD. */
static void Windows (u32 number, u8 id, int tagged) {
  u16 name[9]; u32 size;
  DeviceIoControl (0, 0x70048, 0, 0, &Part, sizeof (Part), &size, 0); DeviceIoControl (0, 0x70000, 0, 0, &Disk, sizeof (Disk), &size, 0);
  memset (Part.Id, id, 16); size = MakeEntry (); if (tagged) { memcpy (Entry + size, "WINDOWS\0\1\0\0\0\x88\0\0\0\x78\0\0\0", 20); memcpy (Entry + size + 20, tagged == 1 ? L"BCDOBJECT={9dea862c-5cdd-4e70-acc1-f32b344d4795}" : L"BCDOBJECT={82ad03c5-f8af-11f1-ae4a-ea898f53fd6a}", 98); size += 118; }
  BootName (name, number); Store (name, Entry, size);
}
void ExitProcess (u32 code) { printf ("exit %u\n", code); Dump (); exit (0); }
int main (int c, char **v) {
  static const u16 order[3] = { 4, 1, 2 }, old = 1; const char *scene = v[2];
  (void)c; FailAt = atoi (v[1]);
  Windows (1, 0x11, 1);                                         /* the other Windows */
  Windows (2, 0x22, 0);                                         /* one whose drive is gone */
  Store (L"Boot0004", "\1\0\0\0\4\0L\0\0\0\x7f\xff\4\0", 14);   /* something else */
  Store (L"Boot0000", "\1\0\0\0\4\0U\0\0\0\x7f\xff\4\0", 14);   /* not in the order: its number is not free */
  Store (L"BootOrder", order, 6);
  if (strstr (scene, "next")) { Store (L"BootNext", &old, 2); }
  if (strstr (scene, "twice")) { static const u16 more[5] = { 4, 1, 5, 6, 2 }; Windows (5, 0xAA, 0); Windows (6, 0xAA, 1); Store (L"BootOrder", more, 10); }
  if (strstr (scene, "foreign")) { static const u16 more[4] = { 4, 1, 5, 2 }; Windows (5, 0xAA, 2); Store (L"BootOrder", more, 8); }
  Dump (); printf ("--\n");
  Start ();
  return 0;
}
