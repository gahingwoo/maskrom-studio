#!/usr/bin/env python3
"""CI only (.github/workflows/winpe-start.yml): the firmware's variables of a board with another Windows, before.

  winpe-next-vars.py <vars.json for virt-fw-vars --set-json> <partition GUID of the other Windows' ESP>

As on a TaishanPi 4M on 2026-12-31: an entry of the other Windows with Windows' own tag, one of a Windows whose
partition is gone, and one of something else.
"""
import json, struct, sys, uuid

TAG = b"WINDOWS\0" + struct.pack("<III", 1, 0x88, 0x78) + "BCDOBJECT={9dea862c-5cdd-4e70-acc1-f32b344d4795}\0\0\0".encode("utf-16-le")[:100] + bytes.fromhex("0100000010000000040000007fff0400")
def entry(name, guid, file, tag=b""):
    hd = struct.pack("<BBHIQQ", 4, 1, 42, 1, 2048, 204800) + uuid.UUID(guid).bytes_le + b"\2\2"
    f = (file + "\0").encode("utf-16-le"); dp = hd + struct.pack("<BBH", 4, 4, 4 + len(f)) + f + b"\x7f\xff\4\0"
    return struct.pack("<IH", 1, len(dp)) + (name + "\0").encode("utf-16-le") + dp + tag
MGR = "\\EFI\\Microsoft\\Boot\\bootmgfw.efi"
v = {"Boot0010": entry("Windows 11 (eMMC)", sys.argv[2], MGR, TAG), "Boot0011": entry("Windows 11 (NVMe)", "0badc0de-1111-4222-8333-444455556666", MGR),
     "Boot0012": entry("Armbian (eMMC)", "0badc0de-7777-4888-8999-aaaabbbbcccc", "\\EFI\\debian\\grubaa64.efi"), "BootOrder": struct.pack("<3H", 0x10, 0x11, 0x12)}
json.dump({"version": 2, "variables": [{"name": n, "guid": "8be4df61-93ca-11d2-aa0d-00e098032b8c", "attr": 7, "data": d.hex()} for n, d in v.items()]}, open(sys.argv[1], "w"), indent=1)
