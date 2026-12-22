// The live line on the "Get ready" page and the MaskROM card: is a board in
// MaskROM mode connected? Asked through WebUSB (main/usb.ts lets the app's
// pages see Rockchip devices) every 1.5 s while the page is shown and the
// window is visible, and at once when a device comes or goes. Not on Windows,
// where MaskROM writes are off (shared/maskrom-host.ts): nothing is shown.

import { useEffect, useState } from 'react';
import { Alert } from '@patternfly/react-core';
import { maskromStatus, ROCKCHIP_VID, type MaskromStatus } from '../shared/maskrom-detect';
import { maskromOff } from '../shared/maskrom-host';
import { api } from './common';
import { useI18n } from './i18n';

async function look(pid: number): Promise<MaskromStatus> {
  const usb = (navigator as unknown as { usb?: { getDevices(): Promise<Array<{ vendorId: number; productId: number }>> } }).usb;
  if (!usb) return { kind: 'none' };
  const list = (await usb.getDevices()).filter((d) => d.vendorId === ROCKCHIP_VID);
  return maskromStatus(list.map((d) => ({ vendorId: d.vendorId, productId: d.productId, opens: null })), pid);
}

/** `soc` and `pid`: the chosen board's SoC ("RK3576") and its MaskROM product ID. */
export function MaskromLive({ board, soc, pid, onStatus }: { board: string; soc: string; pid: number; onStatus?: (s: MaskromStatus) => void }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<MaskromStatus | null>(null);
  useEffect(() => {
    if (maskromOff(api.platform)) return undefined;
    let alive = true;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      look(pid).then((s) => { if (alive) { setStatus(s); onStatus?.(s); } }, () => {});
    };
    tick();
    const id = setInterval(tick, 1500);
    const usb = (navigator as unknown as { usb?: EventTarget }).usb;
    usb?.addEventListener('connect', tick);
    usb?.addEventListener('disconnect', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      alive = false;
      clearInterval(id);
      usb?.removeEventListener('connect', tick);
      usb?.removeEventListener('disconnect', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [pid]);
  if (!status) return null;
  const s = status;
  return (
    <Alert isInline id="maskrom-live" variant={s.kind === 'ready' ? 'success' : s.kind === 'none' ? 'info' : 'warning'}
      title={s.kind === 'ready' ? t('live.ready', { board, soc })
        : s.kind === 'other-soc' ? t('live.other', { pid: s.pid, soc })
        : s.kind === 'several' ? t('live.several', { n: s.count })
        : t('live.none')}>
      {s.kind === 'ready' ? t('live.ready.text', { board, soc }) : s.kind === 'none' ? t('live.none.text') : null}
    </Alert>
  );
}
