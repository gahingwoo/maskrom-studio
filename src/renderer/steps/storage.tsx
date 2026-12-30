// Where it goes: the place (the board's eMMC, a card, a drive), and which
// drive of this computer that is. A drive is never chosen for the person.
import { Alert, Button, Card, CardBody, CardTitle, Content, FormGroup, List, ListItem, OrderType, Radio, Stack } from '@patternfly/react-core';
import { sizeWords } from '../../shared/format';
import type { Target } from '../../shared/targets';
import { armbianKeepsFirmware, armbianTargets } from '../../woa/armbian-alone';
import { hasUefi } from '../../woa/boards';
import { Help, withHelp } from '../help';
import { useI18n } from '../i18n';
import { useJobView } from '../use-job';
import { Controls, NoWindows } from './file';
import { DriveNote, Hint, type StepProps } from './parts';

/** The place, where there is more than one and everything is shown; else it is the recommended one. */
export function PlaceStep({ amount }: StepProps) {
  const { t } = useI18n();
  const { c, w, j: { facts: f }, change } = useJobView(), b = f.board;
  if (amount === 'basic' || !b) return null;
  const at = { board: b.name };
  if (c.task === 'windows') return (
    <Controls>
      <FormGroup role="radiogroup" fieldId="dest" label={t('dest.label')} labelHelp={<Help id="storage" />} isStack>
        {f.places.map((x) => <Radio key={x} id={`dest-${x}`} name="dest" label={t(`dest.${x}`)} isChecked={c.dest === x} isDisabled={x !== 'emmc' && f.onBoard} onChange={() => change({ dest: x, disk: null })}
          description={x === 'emmc' ? t('dest.emmc.desc') : x === 'sd' ? t(`dest.sd.desc.${b.sdBoot}`, at) : t(`dest.${x}.desc${b.soc === 'RK3588' && x === 'nvme' ? '.rk3588' : ''}`, at)} />)}
      </FormGroup>
      {/* Built on this PC needs a Windows PC (DISM); elsewhere the board installs, and that is said once, not offered greyed out. */}
      {w.platform === 'win32' && !f.onBoard && hasUefi(b) && c.dest !== 'board-nvme' ? (
        <FormGroup role="radiogroup" fieldId="method" label={t('method.label')} labelHelp={<Help id="winpe" />} isStack>
          {(['stage', 'host'] as const).map((x) => <Radio key={x} id={`method-${x}`} name="method" label={t(`method.${x}`)} isChecked={f.method === x} onChange={() => change({ method: x })} description={t(`method.${x}.desc`)} />)}
        </FormGroup>
      ) : (
        <FormGroup fieldId="method" label={t('method.label')} labelHelp={<Help id="winpe" />}>
          <Content component="p" id="method-stage-only">{t('method.stage.only')}</Content>
          {!f.onBoard && <Hint>{t('method.host.notHere')}</Hint>}
        </FormGroup>
      )}
      <NoWindows />
      {f.hybridNoFirmware && <Content component="p" className="muted" id="hybrid-no-firmware">{t('hybrid.noFirmware', { board: b.name, tag: f.firmwareTag })}</Content>}
    </Controls>
  );
  if (c.task !== 'armbian') return null;
  const to = armbianTargets(b);
  return (
    <>
      <Controls>
        <FormGroup role="radiogroup" fieldId="restore-to" label={t('restore.to')} isStack>
          {to.includes('emmc') && <Radio id="restore-to-emmc" name="restore-to" label={t('restore.to.emmc')} isChecked={f.armbianTo === 'emmc'} onChange={() => change({ armbianTo: 'emmc' })}
            description={t(!hasUefi(b) ? 'restore.to.emmc.desc.linux' : armbianKeepsFirmware(b) ? 'restore.to.emmc.desc.boot' : 'restore.to.emmc.desc')} />}
          {to.includes('drive') && <Radio id="restore-to-drive" name="restore-to" label={t(b.emmc ? 'restore.to.drive' : 'restore.to.card')} isChecked={f.armbianTo === 'drive'} onChange={() => change({ armbianTo: 'drive', drive: null })}
            description={t(b.emmc ? 'restore.to.drive.desc' : f.keepOffered ? 'restore.to.card.desc.boot' : 'restore.to.card.desc')} />}
        </FormGroup>
      </Controls>
      {f.driveTask && !f.keepSd && <Alert isInline variant="info" title={t(`sd.boot.${b.sdBoot}.title`, at)}>{t(`sd.boot.${b.sdBoot}.armbian`, at)}</Alert>}
    </>
  );
}

/** One of this computer's drives, by its name. `need`: what the image takes; `taken`: the drive that is chosen for something else. */
function Drives({ id, label, none, chosen, onChoose, list, need, taken, taking, nvme }: {
  id: 'disk' | 'sd' | 'stick'; label: string; none: string; chosen: string | null; onChoose: (device: string) => void; list: Target[]; need?: number | null; taken?: string | null; taking?: string; nvme?: boolean;
}) {
  const { t } = useI18n();
  const { drives } = useJobView();
  return (
    <FormGroup role="radiogroup" fieldId={id === 'sd' ? 'sd-drive' : id} label={label} isStack>
      {drives.list === null ? <Content component="p">{t('review.usb.looking')}</Content> : list.length === 0 ? <Content component="p">{none}</Content>
        : list.map((x) => {
          const small = !!need && x.size < need, other = x.device === taken;
          return <Radio key={x.device} id={`${id}-${x.device}`} name={id === 'sd' ? 'sd-drive' : id} isChecked={chosen === x.device && !small && !other} isDisabled={small || other} onChange={() => onChoose(x.device)} label={`${x.description} (${sizeWords(x.size)})`}
            description={other && taking ? t(taking, { device: x.device }) : small ? t('drive.tooSmall', { device: x.device, need: sizeWords(need) }) : <DriveNote x={x} nvme={nvme} />} />;
        })}
      <Button variant="link" isInline onClick={drives.refresh}>{t('refresh')}</Button>
    </FormGroup>
  );
}

export function DrivesStep({ amount }: StepProps) {
  const { t } = useI18n();
  const { c, w, j: { facts: f }, change } = useJobView();
  if (f.listFrom === null) return null;
  const pickers = (
    <>
      {f.windowsToDrive && <Drives id="disk" label={t(`review.drive.${c.dest}`)} none={t(c.dest === 'board-nvme' ? 'review.drive.none.card' : 'review.drive.none')} chosen={c.disk} onChoose={(disk) => change({ disk })}
        list={w.drives.filter((x) => x.size >= f.driveMin!)} taken={f.hybridSd ? c.sdDrive : null} nvme={c.dest === 'nvme'} />}
      {/* The card Armbian goes onto, beside the NVMe drive or alone with Windows on the eMMC. */}
      {f.hybridSd && <Drives id="sd" label={t('review.drive.armbianSd')} none={t('review.usb.none')} chosen={c.sdDrive} onChoose={(sdDrive) => change({ sdDrive })} list={w.drives} need={f.hybridImage?.minBytes} taken={c.disk} taking="drive.forWindows" />}
      {f.oneDrive && <Drives id="stick" label={t(c.task === 'stick' ? 'review.usb' : c.task === 'factory-card' || (c.task === 'uefi-sd' && f.board?.more) || (c.task === 'armbian' && !f.board?.emmc) ? 'review.card' : 'review.drive')} none={t('review.usb.none')}
        chosen={c.drive} onChoose={(drive) => change({ drive })} list={w.drives} need={f.driveMin} />}
    </>
  );
  if (amount === 'full') return <Controls>{pickers}</Controls>;
  return (
    <Card isPlain id="s-ready-drives">
      <CardTitle>{withHelp(t('s.ready.drives.title'), 'chosenPlace')}</CardTitle>
      <CardBody><Stack hasGutter>
        <List component="ol" type={OrderType.number}>
          {f.windowsToDrive && <ListItem>{t(`s.ready.drive.${c.dest}`)}</ListItem>}
          {(f.hybridSd || f.driveTask) && <ListItem>{t(f.factoryTask ? 's.ready.drive.card.factory' : c.task === 'uefi-sd' ? 's.ready.drive.card.uefi' : 's.ready.drive.card')}</ListItem>}
          <ListItem>{t('s.ready.drive.pick')}</ListItem>
        </List>
        <Controls id="s-drives">{pickers}</Controls>
      </Stack></CardBody>
    </Card>
  );
}
