// "Open the board's storage as a USB drive", the same in Simple and Advanced mode: the choice between reading and
// changing, and the card that stands on the run page from the board's restart to the eject. The files are the business
// of the person and the computer's file manager; the app only says where the drive is and ejects it (main/usb-drive.ts).
import { useEffect, useRef, useState } from 'react';
import { ActionList, ActionListGroup, ActionListItem, Alert, Button, Card, CardBody, CardTitle, Content, FormGroup, Radio, Stack } from '@patternfly/react-core';
import { formatBytes } from '../shared/format';
import type { DriveNow } from '../main/usb-drive';
import { api } from './common';
import { ExternalLink } from './external';
import { Help } from './help';
import { useI18n } from './i18n';
import { between } from '../shared/i18n';

export function DriveChoice({ changes, onChanges }: { changes: boolean; onChanges: (v: boolean) => void }) {
  const { t } = useI18n();
  return (
    <FormGroup role="radiogroup" fieldId="ud-mode" label={t('ud.mode')} labelHelp={<Help id="usbDrive" />} isStack>
      <Radio id="ud-read" name="ud-mode" label={t('ud.read')} description={t('ud.read.desc')} isChecked={!changes} onChange={() => onChanges(false)} />
      <Radio id="ud-changes" name="ud-mode" label={t('ud.changes')} description={t('ud.changes.desc')} isChecked={changes} onChange={() => onChanges(true)} />
    </FormGroup>
  );
}

export type DriveState = 'wait' | 'open' | 'gone';
const LOOK_MS = 1500;
/** After this the page says what to do when nothing appears. */
const LONG_MS = 90_000;
const DOCS = 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/';

export function DriveCard({ token, changes, onState, onDone, onStop }: {
  token: Uint8Array; changes: boolean; onState: (s: DriveState) => void;
  /** Ejected, or the person says that it was. */
  onDone: () => void;
  /** It never appeared. */
  onStop: () => void;
}) {
  const { t, lang } = useI18n();
  const [now, setNow] = useState<(DriveNow & { vm: boolean }) | null>(null);
  const [state, setState] = useState<DriveState>('wait');
  const [long, setLong] = useState(false);
  const [ejecting, setEjecting] = useState(false);
  const [failed, setFailed] = useState<{ why: 'busy' | 'failed'; detail: string } | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const x = await api.usbDrive(token).catch(() => null);
      if (!live) return;
      if (x) {
        setNow(x);
        // One look without it is not enough: a system reads the disks anew now and then.
        if (x.state === 'open') { seen.current = 2; setState('open'); } else if (x.state === 'none' && seen.current > 0 && --seen.current === 0) setState('gone');
      }
      timer = setTimeout(look, LOOK_MS);
    };
    look();
    const id = setTimeout(() => setLong(true), LONG_MS);
    return () => { live = false; clearTimeout(timer); clearTimeout(id); };
  }, [token]);
  useEffect(() => { onState(state); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const eject = async () => {
    setEjecting(true);
    setFailed(null);
    const r = await api.ejectUsbDrive(token).catch((e: unknown) => ({ ok: false as const, why: 'failed' as const, detail: String((e as Error)?.message ?? e) }));
    setEjecting(false);
    if (r.ok) onDone(); else if (r.why !== 'gone') setFailed({ why: r.why, detail: r.detail });
  };
  const open = now?.state === 'open' ? now : null;
  if (state === 'gone') {
    return (
      <Card id="ud-gone">
        <CardTitle>{t('ud.gone.title')}</CardTitle>
        <CardBody><Stack hasGutter>
          <Content component="p">{t('ud.gone')}</Content>
          <ActionList><ActionListItem><Button id="ud-finish" variant="primary" onClick={onDone}>{t('done')}</Button></ActionListItem></ActionList>
        </Stack></CardBody>
      </Card>
    );
  }
  if (state === 'wait' || !open) {
    return (
      <Card id="ud-wait">
        <CardTitle>{t('ud.wait.title')}</CardTitle>
        <CardBody><Stack hasGutter>
          <Content component="p">{t('ud.wait')}</Content>
          {now?.vm && <Alert isInline variant="info" id="ud-vm" title={t('ud.vm')} />}
          {now?.state === 'several' && <Alert isInline variant="warning" id="ud-several" title={t('ud.wait.several')} />}
          <Content component="p"><strong>{t('ud.see')}</strong>{between(t('ud.see'))}{t('ud.see.text')}</Content>
          {long && <Alert isInline variant="warning" id="ud-long" title={t('ud.wait.long')} />}
          <ActionList><ActionListItem><Button id="ud-stop" variant="secondary" onClick={onStop}>{t('ud.stop')}</Button></ActionListItem></ActionList>
        </Stack></CardBody>
      </Card>
    );
  }
  return (
    <Card id="ud-open">
      <CardTitle>{t('ud.open.title', { size: formatBytes(open.bytes) })}</CardTitle>
      <CardBody><Stack hasGutter>
        <Alert isInline variant={changes ? 'warning' : 'info'} title={t(changes ? 'ud.open.changes' : 'ud.open.read')} />
        <Content component="p"><strong>{t('ud.see')}</strong>{between(t('ud.see'))}{t('ud.see.text')}</Content>
        {open.places.length > 0
          ? <ActionList>{open.places.map((p) => (
            <ActionListItem key={p.path}><Button variant="secondary" className="ud-place" onClick={() => { api.showUsbDrive(token, p.path).catch(() => {}); }}>{t('ud.show', { place: p.label ? `${p.label} (${p.path})` : p.path })}</Button></ActionListItem>
          ))}</ActionList>
          : <Content component="p" id="ud-no-places">{t('ud.places.none')}</Content>}
        <Content component="p">{t('ud.eject.first')}</Content>
        {failed && <Alert isInline variant="danger" id="ud-eject-failed" title={t(`ud.eject.${failed.why}`)}><p className="detail">{failed.detail}</p></Alert>}
        <ActionList>
          <ActionListGroup><ActionListItem><Button id="ud-eject" variant="primary" isLoading={ejecting} isDisabled={ejecting} onClick={eject}>{t(ejecting ? 'ud.ejecting' : 'ud.eject')}</Button></ActionListItem></ActionListGroup>
          <ActionListGroup><ActionListItem><ExternalLink isInline={false} href={`${DOCS}${lang === 'en' ? '' : 'zh-CN/'}usb-drive.md`}>{t('ud.help')}</ExternalLink></ActionListItem></ActionListGroup>
        </ActionList>
      </Stack></CardBody>
    </Card>
  );
}
