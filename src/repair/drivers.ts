// The drivers of ours that can be switched off on a board that does not get
// far enough to do it itself. Not in the list: what Windows needs to start or
// what the others need to work (storage, GPIO, I2C, SPI, DMA, the SAI bus).
// Every one of them has start type 3 in its INF; "off" is Windows' own 4.

export const ON = 3, OFF = 4;

/** The text of each: messages-repair.ts repair.driver.<id>. */
export type DriverId = 'graphics' | 'npu' | 'video' | 'encoder' | 'wifi' | 'bluetooth' | 'ethernet' | 'sound' | 'touch' | 'usb11' | 'usbc' | 'hdmiin';

export interface OurDriver { id: DriverId; /** The services; those of the other boards and Windows versions are not there. */ services: string[] }

export const OUR_DRIVERS: OurDriver[] = [
  { id: 'graphics', services: ['maliwddm'] },
  { id: 'npu', services: ['rknpu', 'rknpumcdm'] },
  { id: 'video', services: ['vdpu383'] },
  { id: 'encoder', services: ['rkvenc'] },
  { id: 'wifi', services: ['bcmwlsdio', 'bcmwlwdi', 'rtw8852bewifi'] },
  { id: 'bluetooth', services: ['bcm4345bt', 'rtkbtusb'] },
  { id: 'ethernet', services: ['dwc_eqos'] },
  { id: 'sound', services: ['CsAudioRk3x'] },
  { id: 'touch', services: ['gt9271', 'ft5x06'] },
  { id: 'usb11', services: ['rkohci'] },
  { id: 'usbc', services: ['rkusbcpd'] },
  { id: 'hdmiin', services: ['rk3xhdmirx'] },
];

/** Services whose registry values go into the report. */
export const REPORT_SERVICES = [...OUR_DRIVERS.flatMap((d) => d.services),
  'Es8323', 'rk809codec', 'RK3XI2SBus', 'Pl330DMA', 'Rk3xGPIO', 'Rk3xI2C', 'rk3xspi', 'rk3xuart', 'rk3xsaradc', 'rk806pwrkey', 'rkled', 'gp7101', 'dwcmshc', 'dwcsdhc', 'rk3xnvme', 'rk3xnvme11', 'bwlsdflt', 'sshd'];

export interface DriverVersion { /** The folder in the driver store. */ folder: string; version: string; /** "2026-12-22" */ date: string }

/** DriverVer = 12/22/2026,13.23.16.746 */
export function driverVer(inf: string): { version: string; date: string } | null {
  const m = /^\s*DriverVer\s*=\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s*,\s*([\d.]+)/im.exec(inf);
  return m ? { version: m[4], date: `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` } : null;
}

/** As Windows ranks two packages for the same device: the date first, then the version. */
export function newer(a: { version: string; date: string }, b: { version: string; date: string }): boolean {
  if (a.date !== b.date) return a.date > b.date;
  const x = a.version.split('.').map(Number), y = b.version.split('.').map(Number);
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
