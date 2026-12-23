// The board in MaskROM mode on the cable, for a job that needs it: how to get
// there, whether it is there, and which way is written.
import { Card, CardBody, CardTitle, Content, List, ListItem, OrderType, Stack } from '@patternfly/react-core';
import type { T } from '../../shared/i18n';
import { maskromOff } from '../../shared/maskrom-host';
import { maskromSteps as boardMaskrom, type BoardId, type WoaBoard } from '../../woa/boards';
import { api, DriversNote, RockusbTestNote } from '../common';
import { withHelp } from '../help';
import { useI18n } from '../i18n';
import { MaskromLive } from '../maskrom-live';
import { useJobView } from '../use-job';
import { WriteWayPicker } from '../write-way';
import { OffHere, type StepProps } from './parts';

/** The board list's own steps, in English or the page's words for them. */
export const maskromSteps = (b: WoaBoard, t: T, lang: string): string[] => boardMaskrom(b).steps.map((s, i) => (lang === 'en' ? s : t(`maskrom.${b.id}.${i + 1}`) || s));
/** The same for a person who has not done it before: s.ready.<board>.1, .2, ... as many as there are. */
export function readySteps(id: BoardId, t: T): string[] {
  const out: string[] = [];
  for (let n = 1; ; n++) { const k = `s.ready.${id}.${n}`, v = t(k); if (v === k) return out; out.push(v); }
}
export const cableText = (id: BoardId, t: T): string => { const k = `s.ready.cable.${id}`, v = t(k); return v === k ? t('s.ready.cable') : v; };

/** Whether the board is there now. */
export function Live() {
  const { j: { facts: f }, w } = useJobView(), b = f.board!;
  return <MaskromLive board={b.name} soc={b.soc} pid={b.maskromPid} loaderModeOff={maskromOff(w.platform, 'loader-mode', b.id, w.rockusb?.test, f.gate.open)} />;
}

export function ConnectStep({ amount }: StepProps) {
  const { t, lang } = useI18n();
  const { c, j: { facts: f }, change } = useJobView(), b = f.board;
  if (!b || f.fn === null) return null;
  if (f.off) return <OffHere />;
  const way = f.usbDisk && <WriteWayPicker way={c.writeWay} onWay={(writeWay) => { change({ writeWay }); void api.setSettings({ writeWay }); }} shown={f.usbShownOffered ? c.usbShown : null} onShown={(usbShown) => change({ usbShown })} />;
  const steps = (list: string[]) => <List component="ol" type={OrderType.number}>{list.map((x) => <ListItem key={x}>{x}</ListItem>)}</List>;
  if (amount === 'basic') return (
    <>
      <RockusbTestNote />
      {way}
      <Live />
      <Card isPlain>
        <CardTitle>{withHelp(t('s.ready.title'), 'maskrom')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            {steps(readySteps(b.id, t))}
            <Content component="p">{cableText(b.id, t)}</Content>
            {b.maskromEntry === 'pads' && <img src={`resources/boards/${b.id}-maskrom.jpg`} alt={t('s.ready.photo')} className="maskrom-photo" />}
            <DriversNote />
          </Stack>
        </CardBody>
      </Card>
    </>
  );
  const note = boardMaskrom(b).note;
  return (
    <Card>
      <CardTitle>{withHelp(t('maskrom.title'), 'maskrom')}</CardTitle>
      <CardBody>
        <Stack hasGutter>
          <RockusbTestNote />
          {way}
          {steps(maskromSteps(b, t, lang))}
          {note && <Content component="p">{lang === 'en' ? note : t(`maskrom.${b.id}.note`)}</Content>}
          <Live />
          <DriversNote />
        </Stack>
      </CardBody>
    </Card>
  );
}
