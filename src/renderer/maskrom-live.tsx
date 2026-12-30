// The live line on the "Get ready" page and the MaskROM card: is a board in
// MaskROM or Loader mode connected? Asked through WebUSB (main/usb.ts lets the app's
// pages see Rockchip devices) every 1.5 s while the page is shown and the
// window is visible, and at once when a device comes or goes. On Windows,
// Plug and Play is asked instead (main/pnp-rockchip.ts): the board is ready
// when it is bound to Rockchip's Rockusb driver, the one the app uses there.

import { useEffect, useState } from 'react';
import { Alert } from '@patternfly/react-core';
import { maskromStatus, rockusbStatus, ROCKCHIP_VID, type MaskromStatus } from '../shared/maskrom-detect';
import { api } from './common';
import { useI18n } from './i18n';

export async function look(pid: number): Promise<MaskromStatus> {
  if (api.platform === 'win32') return rockusbStatus(await api.maskromPnp().catch(() => []), pid);
  const usb = (navigator as unknown as { usb?: { getDevices(): Promise<Array<{ vendorId: number; productId: number; usbVersionSubminor: number }>> } }).usb;
  if (!usb) return { kind: 'none' };
  const list = (await usb.getDevices()).filter((d) => d.vendorId === ROCKCHIP_VID);
  return maskromStatus(list.map((d) => ({ vendorId: d.vendorId, productId: d.productId, opens: null, loader: d.usbVersionSubminor % 2 === 1 })), pid);
}

/** While `on`: does a board show its storage as a USB disk? It is in no flashing mode then, and the person has to know why. */
export function useBoardDisk(on: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!on) { setShown(false); return undefined; }
    let alive = true;
    const tick = () => { if (document.visibilityState === 'visible') api.boardShowsDisk().then((x) => { if (alive) setShown(x); }, () => {}); };
    tick();
    const id = setInterval(tick, 5000);
    return () => { alive = false; clearInterval(id); };
  }, [on]);
  return shown;
}

/** `soc` and `pid`: the chosen board's SoC ("RK3576") and its MaskROM product ID; `loaderModeOff`: Loader mode is closed for it (Windows); `switches`: a board in it is always sent to MaskROM mode (Windows). */
export function MaskromLive({ board, soc, pid, loaderModeOff, switches, onStatus }: { board: string; soc: string; pid: number; loaderModeOff?: boolean; switches?: boolean; onStatus?: (s: MaskromStatus) => void }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<MaskromStatus | null>(null);
  useEffect(() => {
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
  const disk = useBoardDisk(status?.kind === 'none');
  if (!status) return null;
  const s = status;
  const inLoader = s.kind === 'ready' && s.loader === true;
  return (
    <Alert isInline isLiveRegion id="maskrom-live" variant={inLoader && loaderModeOff ? 'warning' : s.kind === 'ready' ? 'success' : s.kind === 'none' && !disk ? 'info' : 'warning'}
      title={inLoader ? t('live.loader', { board, soc }) : s.kind === 'ready' ? t('live.ready', { board, soc })
        : s.kind === 'no-driver' ? t('live.win.noDriver')
        : s.kind === 'wrong-driver' ? t('live.win.wrongDriver', { service: s.service })
        : s.kind === 'other-soc' ? t('live.other', { pid: s.pid, soc })
        : s.kind === 'several' ? t('live.several', { n: s.count })
        : t(disk ? 'live.disk' : 'live.none')}>
      {inLoader ? t(loaderModeOff ? 'live.loader.off' : switches ? 'live.loader.switch' : 'live.loader.text', { board, soc }) : s.kind === 'ready' ? t('live.ready.text', { board, soc }) : s.kind === 'no-driver' ? t('live.win.noDriver.text') : s.kind === 'wrong-driver' ? t('live.win.wrongDriver.text') : s.kind === 'other-soc' ? t('live.other.text') : s.kind === 'none' ? t(disk ? 'live.disk.text' : 'live.none.text') : null}
    </Alert>
  );
}
