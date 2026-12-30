#!/usr/bin/env python3
"""CI only (.github/workflows/winpe-start.yml): starts the drive in QEMU as an ARM64 machine and looks at its screen.

  winpe-start-ci.py <nvme.img> <out folder> <minutes> [<other drives>...]

The firmware's variables are left in <out folder>/vars.fd.
"""
import json, os, re, shutil, socket, subprocess, sys, time

img, out, minutes = sys.argv[1], sys.argv[2], int(sys.argv[3])
sock = "/tmp/qmp.sock"
others = sys.argv[4:]
code, blank = "/usr/share/AAVMF/AAVMF_CODE.no-secboot.fd", "/usr/share/AAVMF/AAVMF_VARS.fd"
# Or what the workflow put there.
ready = os.path.exists(f"{out}/vars.fd")
if not ready: shutil.copyfile(blank, f"{out}/vars.fd")
q = subprocess.Popen(["qemu-system-aarch64", "-M", "virt,gic-version=3", "-cpu", "cortex-a76", "-accel", "tcg,thread=multi", "-smp", "4", "-m", "5G", 
    "-drive", f"if=pflash,format=raw,readonly=on,file={code}", "-drive", f"if=pflash,format=raw,file={out}/vars.fd",
    "-device", "ramfb", "-drive", f"file={img},format=raw,if=none,id=d,cache=unsafe", "-device", "nvme,drive=d,serial=S1" + ("" if ready else ",bootindex=0"),
    "-device", "qemu-xhci", "-device", "usb-kbd", "-device", "usb-tablet", "-display", "none", "-serial", f"file:{out}/serial.txt", "-qmp", f"unix:{sock},server=on,wait=off", "-no-reboot"]
    + [x for i, o in enumerate(others) for x in ("-drive", f"file={o},format=raw,if=none,id=e{i},cache=unsafe", "-device", f"nvme,drive=e{i},serial=S{i + 2}")])
time.sleep(3)
s = socket.socket(socket.AF_UNIX); s.connect(sock); f = s.makefile("rw")
def cmd(name, **a):
    try:
        f.write(json.dumps({"execute": name, **({"arguments": a} if a else {})}) + "\n"); f.flush()
    except OSError: return {}  # QEMU has ended
    while True:
        line = f.readline()
        if not line: return {}  # QEMU has ended
        r = json.loads(line)
        if "return" in r or "error" in r: return r
json.loads(f.readline()); cmd("qmp_capabilities")
def notes():
    """What the scripts noted on the staging volume (exFAT, at the end of the drive), found by its text."""
    return subprocess.run(f"tail -c 1300M {img} | grep -a -o -E '(--- launcher|the install script came back|[ 0-9]{{2}}:[0-9]{{2}}:[0-9]{{2}}\\.[0-9]{{2}} (the |waiting|wmic|disk )|^step [0-9a-z-]+ begins)[ -~]*' | grep -v ': ' | sort -u | head -80", shell=True, capture_output=True, text=True).stdout
def key(k): cmd("send-key", keys=[{"type": "qcode", "data": k}])
end = time.time() + minutes * 60; n = 0; last = b""; still = 0; seen = ""
while time.time() < end and q.poll() is None:
    time.sleep(10 if n < 400 else 30); n += 1
    cmd("screendump", filename=f"{out}/now.ppm")
    try: b = open(f"{out}/now.ppm", "rb").read()
    except OSError: continue
    if b != last:
        last = b; name = f"{out}/{n:04d}.png"
        subprocess.run(["convert", f"{out}/now.ppm", name], check=False)
        print(time.strftime("%H:%M:%S"), name, flush=True)
        still = 0
    else: still += 1
    if n % 6 == 0:
        t = notes()
        if t != seen: seen = t; print(t, flush=True)
        # Far enough, or at a prompt and nothing moves any more.
        if ("step 4 begins" in t and not others) or (still > 30 and ("step 1 begins" in t or "came back" in t)): break
if q.poll() is None: cmd("quit")
q.wait()
text = notes()
print(text); open(f"{out}/notes.txt", "w").write(text)
