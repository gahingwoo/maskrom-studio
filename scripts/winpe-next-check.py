#!/usr/bin/env python3
"""CI only (.github/workflows/winpe-start.yml): the firmware's variables after the install set the next start.

  winpe-next-check.py <vars.json of virt-fw-vars> <partition GUID of the new Windows' ESP> <vars.json of before>

BootNext has to be an entry for bootmgfw.efi on that partition, and the one the firmware keeps when it has several for
it: the first in BootOrder that Windows wrote itself, else the first (edk2-rk3588 WindowsBootPlan.h, WbpMerge).
The entries that were there before are as they were, and so is their order.
"""
import json, struct, sys, uuid

v = {x["name"]: bytes.fromhex(x["data"]) for x in json.load(open(sys.argv[1]))["variables"]}
new = uuid.UUID(sys.argv[2])
def entry(n):
    b = v[f"Boot{n:04X}"]
    size = struct.unpack_from("<H", b, 4)[0]; at = 6
    while b[at:at + 2] != b"\0\0": at += 2
    name = b[6:at].decode("utf-16-le"); at += 2; end = at + size; part = file = None
    while at < end and b[at] != 0x7F:
        n_ = struct.unpack_from("<H", b, at + 2)[0]
        if b[at:at + 2] == b"\x04\x01": part = uuid.UUID(bytes_le=b[at + 24:at + 40])
        if b[at:at + 2] == b"\x04\x04": file = b[at + 4:at + n_].decode("utf-16-le").rstrip("\0")
        at += n_
    return name, part, file, b[end:end + 7] == b"WINDOWS", b[end:]
order = [x[0] for x in struct.iter_unpack("<H", v["BootOrder"])]
for n in order: print(f"Boot{n:04X}", *entry(n)[:4])
following = struct.unpack("<H", v["BootNext"])[0]
print(f"BootNext {following:04X}")
mine = [n for n in order if entry(n)[1] == new and (entry(n)[2] or "").lower().endswith("bootmgfw.efi")]
kept = next((n for n in mine if entry(n)[3]), mine[0] if mine else None)
others = [n for n in order if entry(n)[1] not in (None, new)]
print("for the new Windows", mine, "kept", kept, "for another one", others)
before = {x["name"]: bytes.fromhex(x["data"]) for x in json.load(open(sys.argv[3]))["variables"]}
for n, d in before.items():
    if n != "BootOrder" and v.get(n) != d: sys.exit(f"{n} was changed: {d.hex()} is {v.get(n, b'').hex()}")
was = [x[0] for x in struct.iter_unpack("<H", before["BootOrder"])]
if [n for n in order if n in was] != was: sys.exit(f"the order of the entries before, {was}, is {order}")
if any(entry(n)[4] and "9dea862c" not in entry(n)[4].decode("utf-16-le", "ignore") for n in mine): sys.exit("an entry names an object that is not in the new BCD")
sys.exit(0 if following == kept else "the next start is not the new Windows")
