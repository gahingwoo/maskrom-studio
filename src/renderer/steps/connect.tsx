// The board in MaskROM mode on the cable, for a job that needs it: how to get
// there, whether it is there, and which way is written.
import { Card, CardBody, CardTitle, Content, List, ListItem, OrderType, Stack } from '@patternfly/react-core';
import type { T } from '../../shared/i18n';
import { here } from '../../job';
import { feature } from '../../shared/features';
import { maskromSteps as boardMaskrom, type WoaBoard } from '../../woa/boards';
import { DriversNote, RockusbTestNote } from '../common';
import { withHelp } from '../help';
import { useI18n } from '../i18n';
import { MaskromLive } from '../maskrom-live';
import { ReadySteps } from '../ready-steps';
import { useJobView } from '../use-job';
import { WriteWayPicker } from '../write-way';
import { OffHere, type StepProps } from './parts';

/** The board list's own steps, in English or the page's words for them. */
const maskromSteps = (b: WoaBoard, t: T, lang: string): string[] => boardMaskrom(b).steps.map((s, i) => (lang === 'en' ? s : t(`maskrom.${b.id}.${i + 1}`) || s));
/** Whether the board is there now. */
export function Live() {
  const { j: { facts: f }, w } = useJobView(), b = f.board!;
  return <MaskromLive board={b.name} soc={b.soc} pid={b.maskromPid} loaderModeOff={feature('loader-mode', b.id, here(w)).state !== 'open'} switches={w.platform === 'win32'} />;
}

export function ConnectStep({ amount }: StepProps) {
  const { t, lang } = useI18n();
  const { c, j: { facts: f }, change } = useJobView(), b = f.board;
  if (b && f.off) return <OffHere />;
  if (!b || f.fn === null) return null;
  // Not over MaskROM: the board shows its storage from the firmware's own menu.
  if (f.adds) return (
    <Card id="add-connect">
      <CardTitle>{t('repair.how')}</CardTitle>
      <CardBody>
        <Stack hasGutter>
          <Content component="p">{t('add.room.value')}</Content>
          <Content component="p">{t('add.shutdown')}</Content>
          <List component="ol" type={OrderType.number}>{['repair.how.1', 'add.how.2', 'repair.how.3'].map((k) => <ListItem key={k}>{t(k)}</ListItem>)}</List>
          <Content component="p">{t('repair.how.format')}</Content>
        </Stack>
      </CardBody>
    </Card>
  );
  const way = f.usbDisk && <WriteWayPicker way={c.writeWay} onWay={(writeWay) => change({ writeWay })} shown={f.usbShownOffered ? c.usbShown : null} onShown={(usbShown) => change({ usbShown })} />;
  if (amount === 'basic') return (
    <>
      <RockusbTestNote />
      {way}
      <Live />
      <Card isPlain>
        <CardTitle>{withHelp(t('s.ready.title'), 'maskrom')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <ReadySteps board={b} />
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
          <List component="ol" type={OrderType.number}>{maskromSteps(b, t, lang).map((x) => <ListItem key={x}>{x}</ListItem>)}</List>
          {note && <Content component="p">{lang === 'en' ? note : t(`maskrom.${b.id}.note`)}</Content>}
          <Live />
          <DriversNote />
        </Stack>
      </CardBody>
    </Card>
  );
}
