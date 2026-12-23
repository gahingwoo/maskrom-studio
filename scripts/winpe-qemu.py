#!/usr/bin/env python3
"""CI: start a WinPE image in QEMU (ARM64, no KVM) until it has shut down.

    winpe-qemu.py <image> <cpu> <minutes> <folder for screenshots>
"""
import json
import os
import socket
import subprocess
import sys
import time

img, cpu, minutes, shots = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
os.makedirs(shots, exist_ok=True)
fw = '/usr/share/AAVMF/'
subprocess.run(['cp', fw + 'AAVMF_VARS.fd', 'vars.fd'], check=True)
sock = os.path.abspath('qmp.sock')
# GICv2 as on the RK3576: this QEMU's GICv3 with ITS stops Windows in its HAL. EL2 is
# on because winload asks the firmware with SMC, which QEMU answers only then.
q = subprocess.Popen(['qemu-system-aarch64', '-M', 'virt,gic-version=2,virtualization=on', '-cpu', cpu, '-smp', '4', '-m', '4096',
                      '-accel', 'tcg,thread=multi', '-drive', f'if=pflash,format=raw,readonly=on,file={fw}AAVMF_CODE.no-secboot.fd',
                      '-drive', 'if=pflash,format=raw,file=vars.fd', '-device', 'ramfb', '-device', 'qemu-xhci',
                      '-device', 'usb-kbd', '-drive', f'if=none,id=u,format=raw,file={img},cache=unsafe',
                      '-device', 'usb-storage,drive=u,bootindex=1', '-nic', 'none', '-display', 'none',
                      '-serial', f'file:{shots}/serial.log', '-qmp', f'unix:{sock},server,nowait', '-no-reboot'])


def shot(name):
    try:
        s = socket.socket(socket.AF_UNIX)
        s.settimeout(30)
        s.connect(sock)
        f = s.makefile('rw')
        f.readline()
        for c, a in (('qmp_capabilities', {}), ('screendump', {'filename': os.path.abspath(name), 'format': 'png'})):
            f.write(json.dumps({'execute': c, 'arguments': a}) + '\n')
            f.flush()
            while 'event' in json.loads(f.readline()):
                pass
        s.close()
    except (OSError, ValueError) as e:
        print('no screenshot:', e)


start = time.time()
n = 0
while q.poll() is None and time.time() - start < minutes * 60:
    time.sleep(30)
    n += 1
    shot(f'{shots}/{n:03d}.png')
over = q.poll() is None
if over:
    q.kill()
print(f'{"stopped after" if over else "ended by itself after"} {int(time.time() - start)} s')
sys.exit(1 if over else 0)
