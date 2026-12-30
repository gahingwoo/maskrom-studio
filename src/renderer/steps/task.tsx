// What to do with the board. Which tasks there are and which can be chosen is
// src/job/offered.ts; here are their words and their groups.
import { useContext, type ReactNode } from 'react';
import { Alert, AlertActionLink, Button, Content, Form, FormGroup, List, ListItem, Radio } from '@patternfly/react-core';
import { offered, type Task } from '../../job';
import { firmwareText } from '../../job/erased';
import { firmwareFeatures } from '../../job/summary';
import type { ReleaseTier } from '../../shared/ipc';
import { between } from '../../shared/i18n';
import { armbianTargets } from '../../woa/armbian-alone';
import { hasUefi, hasWindows, type WoaBoard } from '../../woa/boards';
import { simpleWindowsTarget } from '../../woa/simple-mode';
import { either, m } from '../../job/say';
import { Help, RepairPageContext, withHelp } from '../help';
import { ExternalLink } from '../external';
import { useI18n } from '../i18n';
import { useJobView, type JobView } from '../use-job';
import { REPORT_URL } from './board';
import { FirmwareFile } from './file';
import { Hint, ListState, type StepProps } from './parts';

interface Words { label: ReactNode; text: ReactNode }

/** Another project's firmware, or a firmware write only Advanced mode has, by the board list's own words. */
function firmwareWords(b: WoaBoard, id: 'uefi' | 'uefi-keep', { say }: JobView, short: boolean): Words {
  const note = say(firmwareText(b, { id }, 'note'));
  return { label: say(firmwareText(b, { id }, 'label')), text: id === 'uefi-keep' ? withHelp(note, 'keepParts') : short ? withHelp(note, 'uefi') : note };
}

/** The storage as a USB drive; one line when the board's firmware release does not have it. */
const driveText = ({ j: { facts: f } }: JobView, t: (k: string) => string): ReactNode => (f.driveOpen || !f.releases ? withHelp(t('ud.desc'), 'usbDrive') : t(f.firmwareUnknown ? 'list.wait' : 'ud.later'));

/** For a person who has not done this before. */
function shortWords(b: WoaBoard, id: Task, J: JobView, t: (k: string, v?: Record<string, string>) => string): Words {
  if (b.otherUefi && (id === 'uefi' || id === 'uefi-keep')) return firmwareWords(b, id, J, true);
  const to = simpleWindowsTarget(b, false, J.j.facts.places);
  switch (id) {
    case 'windows': return { label: t('s.what.windows'), text: t(b.otherUefi && to !== 'board-nvme' ? 's.what.windows.desc.other' : to === 'nvme' || to === 'board-nvme' ? `s.what.windows.desc.${to}` : 's.what.windows.desc', { board: b.name, project: b.otherUefi?.project ?? '' }) };
    case 'usb-drive': return { label: t('s.what.usb-drive'), text: driveText(J, t) };
    case 'uefi-sd': return fullWords(b, id, J, t);
    case 'armbian': return { label: t('s.what.armbian'), text: withHelp(t(!hasUefi(b) ? 's.what.armbian.desc.linux' : b.emmc ? 's.what.armbian.desc' : 's.what.armbian.desc.sd'), 'armbian') };
    case 'factory': return { label: t('s.what.factory'), text: withHelp(t('task.factory.short'), 'updateImg') };
    case 'factory-card': return { label: t('s.what.factory-card'), text: withHelp(t('task.factoryCard.short'), 'updateImg') };
    default: return { label: t('s.what.upgrade'), text: withHelp(t('s.what.upgrade.desc'), 'uefi') };
  }
}

function fullWords(b: WoaBoard, id: Task, J: JobView, t: (k: string, v?: Record<string, string>) => string): Words {
  const f = J.j.facts, project = b.otherUefi?.project ?? '', here = (k: string, x: ReactNode): ReactNode => (f.onBoard ? t(k) : x);
  switch (id) {
    case 'windows': return { label: t('task.windows.any'), text: f.otherMissing ? t('task.windows.noFw', { project, board: b.name })
      : J.say(m(b.otherUefi ? 'task.windows.short.other' : 'task.windows.short', { where: either(f.places.map((x) => m(`where.${x}`))), project })) };
    case 'stick': return { label: t('task.stick'), text: withHelp(t('task.stick.short'), 'winpe') };
    case 'uefi': case 'uefi-keep': return firmwareWords(b, id, J, false);
    case 'upgrade': return { label: t('task.upgrade'), text: here('task.upgrade.here', t('task.upgrade.short')) };
    case 'uefi-sd': return { label: t('task.uefiSd'), text: t(`sd.boot.${b.sdBoot}.uefi`, { board: b.name }) };
    case 'settings': return { label: t('task.settings'), text: here('task.settings.here', t('task.settings.short')) };
    case 'usb-drive': return { label: t('s.what.usb-drive'), text: here('task.settings.here', driveText(J, t)) };
    case 'partitions': return { label: t('task.partitions'), text: here('task.settings.here', t('task.partitions.short')) };
    case 'armbian': { const to = armbianTargets(b); return { label: t('task.armbian'), text: here('task.restore.here', withHelp(t(!to.includes('drive') ? 'task.armbian.short.emmc' : b.emmc ? 'task.armbian.short' : 'task.armbian.short.sd'), 'armbian')) }; }
    case 'add-armbian': return { label: t('task.addArmbian'), text: here('task.restore.here', t('task.addArmbian.short')) };
    case 'factory': return { label: t('task.factory'), text: here('task.restore.here', withHelp(t('task.factory.short'), 'updateImg')) };
    default: return { label: t('task.factoryCard'), text: here('task.restore.here', t('task.factoryCard.short')) };
  }
}

const GROUPS: Array<{ id: string; label: string; help?: 'uefi' | 'uefiSettings' | 'partitions'; tasks: Task[] }> = [
  { id: 'task-win', label: 'task.group.windows', tasks: ['windows', 'stick'] },
  { id: 'task-fw', label: 'task.group.firmware', help: 'uefi', tasks: ['uefi', 'uefi-keep', 'upgrade', 'uefi-sd'] },
  { id: 'task-settings', label: 'task.group.settings', help: 'uefiSettings', tasks: ['settings'] },
  { id: 'task-drive', label: 'task.group.drive', tasks: ['usb-drive'] },
  { id: 'task-parts', label: 'task.group.parts', help: 'partitions', tasks: ['partitions'] },
  { id: 'task-other', label: 'task.group.other', tasks: ['armbian', 'add-armbian', 'factory', 'factory-card'] },
];

/** The releases in use are not the stable ones, or not those that were asked for. */
function TierNote() {
  const { t } = useI18n();
  const { releases: r } = useJobView().w;
  const list = [r?.firmware && { repo: 'edk2-rk3576', tier: r.firmware.tier }, r?.winpe && { repo: 'woa-rockchip', tier: r.winpe.tier }]
    .filter((x): x is { repo: string; tier: ReleaseTier } => !!x && (x.tier.used !== 'stable' || x.tier.asked !== 'stable'));
  if (!list.length) return null;
  const ci = list.some((x) => x.tier.used === 'ci');
  return (
    <Alert isInline variant={ci ? 'custom' : 'warning'} title={t(ci ? 'tier.ci.title' : 'tier.prerelease.title')}>
      <List>{list.map((x) => <ListItem key={x.repo}>{t(x.tier.asked !== x.tier.used ? 'tier.fallback' : `tier.${x.tier.used}.item`, { repo: x.repo, label: x.tier.label, commit: x.tier.commit ?? '' })}</ListItem>)}</List>
    </Alert>
  );
}

/** A page of its own and no job to set up, so it opens at once; here because this is where one looks when Windows does not start. */
function RepairEntry({ b }: { b: WoaBoard }) {
  const { t } = useI18n();
  const open = useContext(RepairPageContext);
  if (!hasWindows(b) || b.more) return null;
  return (
    <div className="repair-entry">
      <Button id="task-repair" variant="link" isInline isDisabled={!open} onClick={() => open?.()}>{t('menu.help.repair')}</Button>
      <Content component="small" className="muted">{t('repair.lead')}</Content>
    </div>
  );
}

/** What the app does for a board of the group "More boards", and where the rest is explained. */
function MoreNote({ b }: { b: WoaBoard }) {
  const { t, lang } = useI18n(), { j } = useJobView(), text = !j.facts.places.length ? 'task.more' : j.facts.places.includes('emmc') ? 'more.windows.on' : 'more.windows.drive';
  return (
    <Content component="p" id="task-more">{t(text, { board: b.name })}{between(t(text))}<ExternalLink id="task-more-windows" href={t('more.windows.url')}>{t('more.windows')}</ExternalLink>
      {lang === 'zh-CN' ? '，' : ', '}<ExternalLink id="task-more-report" href={REPORT_URL}>{t('more.report')}</ExternalLink></Content>
  );
}

export function TaskStep({ amount }: StepProps) {
  const { t, msg } = useI18n();
  const J = useJobView();
  const { c, w, j: { facts: f }, lists, pickTask, errorText, say } = J;
  const b = f.board;
  if (!b) return null;
  const tasks = offered(c, w);
  const radio = (id: Task, name: string, x: Words, on: boolean) => <Radio key={id} id={`${name}-${id}`} name={name} label={x.label} description={x.text} isChecked={c.task === id} isDisabled={!on} onChange={() => pickTask(id)} />;
  if (amount === 'basic') {
    return (
      <>
        <ListState />
        {b.more && <MoreNote b={b} />}
        <Form onSubmit={(e) => e.preventDefault()}>
          <FormGroup role="radiogroup" fieldId="s-task" id="s-tasks" aria-label={t('s.step.what')} isStack>
            {tasks.map((x) => radio(x.task, 's-task', shortWords(b, x.task, J, t), x.on))}
            {tasks.some((x) => x.task === 'usb-drive') && <RepairEntry b={b} />}
            {f.places.length > 0 && f.otherMissing && <Content component="p" id="s-windows-nofw">{t('task.windows.noFw', { project: b.otherUefi?.project ?? '', board: b.name })}</Content>}
          </FormGroup>
        </Form>
      </>
    );
  }
  const features = f.firmware ? firmwareFeatures(f) : null, problems = w.releases?.problems ?? [];
  return (
    <>
      <ListState />
      {!f.lists.some((x) => x.failed) && problems.length > 0 && (
        <Alert isInline variant="warning" title={t('task.problems')} actionLinks={<AlertActionLink onClick={() => { void lists.load(true); }}>{t('task.retry')}</AlertActionLink>}>
          <List>{problems.map((p) => <ListItem key={p}>{errorText(p)}</ListItem>)}</List>
        </Alert>
      )}
      <TierNote />
      {b.more ? <MoreNote b={b} /> : !hasUefi(b) && (b.otherUefi ? <Content component="p" id="task-other-uefi">{t('task.otherUefi', { board: b.name, soc: b.soc, project: b.otherUefi.project })}</Content>
        : <Content component="p" id="task-linux-only">{t(b.other ? 'task.other' : 'task.linuxOnly', { board: b.name, soc: b.soc })}</Content>)}
      <Form onSubmit={(e) => e.preventDefault()}>
        {GROUPS.map((g) => {
          const own = g.tasks.flatMap((id) => tasks.filter((x) => x.task === id));
          return own.length > 0 && (
            <FormGroup key={g.id} role="radiogroup" fieldId={g.id} label={t(g.label)} {...(g.help ? { labelHelp: <Help id={g.help} /> } : {})} isStack>
              {own.map((x) => radio(x.task, 'task', fullWords(b, x.task, J, t), x.on))}
              {g.id === 'task-drive' && <RepairEntry b={b} />}
              {/* What the release's image for this board supports (FEATURES.json, or the built-in table for older releases). */}
              {g.id === 'task-fw' && features && <Hint id="fw-features" variant={f.noWindows ? 'warning' : 'default'}>{t('fwFeatures.lead', { tag: f.firmwareTag, list: say(features) })}{f.noWindows ? ` ${t('fwFeatures.noWindows')}` : ''}</Hint>}
              {g.id === 'task-fw' && b.otherUefi?.layout === 'rk356x' && <Hint id="fw-other-limit" variant="warning">{t('fw.other.limit')}</Hint>}
            </FormGroup>
          );
        })}
        {(c.task === 'uefi' || c.task === 'uefi-keep') && f.fileAsked && <FirmwareFile />}
      </Form>
      {f.onBoard && c.task === 'windows' && w.here?.emmcRefusal && <Alert isInline variant="danger" title={t('task.emmcRefused')}>{msg(w.here.emmcRefusal)}</Alert>}
      {f.onBoard && c.task !== 'windows' && b.firmwareStorage === 'spinor' && w.here?.mtd.length === 0 && <Alert isInline variant="warning" title={t('task.noMtd')}>{msg(w.here.noMtdHelp)}</Alert>}
    </>
  );
}

