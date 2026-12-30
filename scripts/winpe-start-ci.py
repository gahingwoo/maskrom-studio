#!/usr/bin/env python3
"""CI only (.github/workflows/winpe-start.yml): starts the drive in QEMU as an ARM64 machine and looks at its screen.

  winpe-start-ci.py <nvme.img> <out folder> <minutes>
"""
import json, os, re, socket, subprocess, sys, time

img, out, minutes = sys.argv[1], sys.argv[2], int(sys.argv[3])
sock = "/tmp/qmp.sock"
fw = next(p for p in ("/usr/share/qemu-efi-aarch64/QEMU_EFI.fd", "/usr/share/AAVMF/AAVMF_CODE.no-secboot.fd") if os.path.exists(p))
q = subprocess.Popen(["qemu-system-aarch64", "-M", "virt,gic-version=3", "-cpu", "cortex-a76", "-accel", "tcg,thread=multi", "-smp", "4", "-m", "5G", "-bios", fw,
    "-device", "ramfb", "-drive", f"file={img},format=raw,if=none,id=d,cache=unsafe", "-device", "nvme,drive=d,serial=S1,bootindex=0",
    "-device", "qemu-xhci", "-device", "usb-kbd", "-device", "usb-tablet", "-display", "none", "-serial", f"file:{out}/serial.txt", "-qmp", f"unix:{sock},server=on,wait=off", "-no-reboot"])
time.sleep(3)
s = socket.socket(socket.AF_UNIX); s.connect(sock); f = s.makefile("rw")
def cmd(name, **a):
    f.write(json.dumps({"execute": name, **({"arguments": a} if a else {})}) + "\n"); f.flush()
    while True:
        r = json.loads(f.readline())
        if "return" in r or "error" in r: return r
json.loads(f.readline()); cmd("qmp_capabilities")
def key(k): cmd("send-key", keys=[{"type": "qcode", "data": k}])
end = time.time() + minutes * 60; n = 0; last = b""
while time.time() < end and q.poll() is None:
    time.sleep(10 if n < 400 else 30); n += 1
    cmd("screendump", filename=f"{out}/now.ppm")
    try: b = open(f"{out}/now.ppm", "rb").read()
    except OSError: continue
    if b != last:
        last = b; name = f"{out}/{n:04d}.png"
        subprocess.run(["convert", f"{out}/now.ppm", name], check=False)
        print(time.strftime("%H:%M:%S"), name, flush=True)
if q.poll() is None: cmd("quit")
q.wait()
# What the scripts noted on the staging volume (exFAT, found by its text).
text = subprocess.run(f"grep -a -o -E '(--- launcher|the install script came back|[ 0-9]{{2}}:[0-9]{{2}}:[0-9]{{2}}\\.[0-9]{{2}} (the |waiting|wmic|disk )|step [0-9a-z-]+ begins)[ -~]*' {img} | sort -u | head -80", shell=True, capture_output=True, text=True).stdout
print(text); open(f"{out}/notes.txt", "w").write(text)
