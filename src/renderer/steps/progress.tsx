// The job while it runs and once it has ended: what it waits for, how far it
// is, what was checked, and what comes next.
import {
  ActionList, ActionListGroup, ActionListItem, Alert, Button, Card, CardBody, CardTitle, CodeBlock, CodeBlockCode, Content, ExpandableSection, 
  List, ListItem, OrderType, Progress, ProgressMeasureLocation, ProgressSize, ProgressStep as Step, ProgressStepper, Stack, StackItem, Title,
} from '@patternfly/react-core';
import { TIMEOUT_S } from '../../usbdisk/contract';
import type { WoaBoard } from '../../woa/boards';
import { sentences } from '../../shared/i18n';
import type { SettingsRequest } from '../../woa/uefi-settings';
import { api } from '../common';
import { ReportLink } from '../external';
import { withHelp } from '../help';
import { useI18n } from '../i18n';
import { useBoardDisk } from '../maskrom-live';
import { InstallSummary } from '../install-summary';
import { SettingsEditor } from '../uefi-settings-view';
import { useJobView } from '../use-job';
import type { Run, RunState, Stage } from '../use-run';
import { ReadySteps } from '../ready-steps';
import { DriveCard } from '../usb-drive';
import { Live } from './connect';

/** What USB disk mode needs from the user: nothing, a look at the number, or MaskROM. */
function UsbNote({ usb, board, adds, onCode, onRetry }: { usb: NonNullable<Run['usb']>; board: WoaBoard | null; /** Armbian beside an installed Windows: nothing is erased. */ adds: boolean; onCode: (same: boolean) => void; onRetry: (again: boolean) => void }) {
  const { t } = useI18n();
  if (usb.code) {
    return (
      <Card id="usb-code">
        <CardTitle>{t('usb.code.title', { code: usb.code })}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t(adds ? 'add.code' : 'usb.code.text')}</Content>
            <ActionList><ActionListGroup>
              <ActionListItem><Button variant="secondary" onClick={() => onCode(false)}>{t('usb.code.other')}</Button></ActionListItem>
              <ActionListItem><Button variant="primary" onClick={() => onCode(true)}>{t('usb.code.same')}</Button></ActionListItem>
            </ActionListGroup></ActionList>
          </Stack>
        </CardBody>
      </Card>
    );
  }
  if (usb.retry !== undefined) {
    return (
      <Card id="usb-retry">
        <CardTitle>{t('usb.retry.title')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t('usb.retry.text')}</Content>
            {usb.retry && <Content component="p" className="detail">{usb.retry}</Content>}
            <ActionList><ActionListGroup>
              <ActionListItem><Button variant="secondary" id="usb-retry-maskrom" onClick={() => onRetry(false)}>{t('usb.retry.maskrom')}</Button></ActionListItem>
              <ActionListItem><Button variant="primary" id="usb-retry-again" onClick={() => onRetry(true)}>{t('task.retry')}</Button></ActionListItem>
            </ActionListGroup></ActionList>
          </Stack>
        </CardBody>
      </Card>
    );
  }
  if (usb.back) {
    const b = usb.back;
    return (
      <Card id="usb-back">
        <CardTitle>{t(b.say)}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t('usb.back.again')}</Content>
            {b.boot && <Alert isInline variant="warning" id="usb-back-boot" title={t('usb.back.boot')} />}
            <Content component="p">{t(b.ended ? 'usb.back.itself' : 'usb.back.hand', { n: Math.ceil(TIMEOUT_S / 60) })}</Content>
            {b.vm && <Content component="p" id="usb-back-vm">{t('usb.back.vm')}</Content>}
            {board && <ReadySteps board={board} ours />}
            {board && <Live />}
          </Stack>
        </CardBody>
      </Card>
    );
  }
  return usb.tell ? <Alert isInline id="usb-tell" variant={usb.tell.endsWith('.again') ? 'warning' : 'info'} title={t(usb.tell)}>{usb.more && <Content component="p" id="usb-tell-more">{t(usb.more)}</Content>}</Alert> : null;
}

/** Which of them runs: the first that is not done. They stand in the order they run (use-run.ts), so nothing below it has begun. */
export const runningStage = (stages: Stage[]): number => stages.findIndex((s) => s.percent !== 100);

/** The steps of the job: done with a tick, the running one with its bar and the time left, the coming ones by name. */
function JobSteps({ stages, over, failed, detailed, onSkip }: { stages: Stage[]; over: boolean; failed: boolean; /** Skips the rest of the check; null once it was clicked. */ onSkip?: (() => void) | null; /** With what is known of the ones that are done. */ detailed: boolean }) {
  const { t } = useI18n();
  const now = runningStage(stages);
  return (
    <ProgressStepper isVertical aria-label={t('run.steps')} className="job-steps">
      {stages.map((s, i) => {
        const done = s.percent === 100, here = i === now, runs = here && !over;
        return (
          <Step key={s.id} id={`stage-${s.id}`} titleId={`stage-${s.id}-title`} variant={done ? 'success' : here && failed ? 'danger' : runs ? 'info' : 'pending'} isCurrent={runs}
            aria-label={`${s.label}: ${t(done ? 'run.state.done' : here && failed ? 'run.state.failed' : runs ? 'run.state.runs' : 'run.waiting')}`}
            description={runs ? (
              <div className="job-now" style={{ '--exact': `${s.percent === null ? 0 : s.exact ?? s.percent}%` } as React.CSSProperties}>
                <Progress size={ProgressSize.sm} value={s.percent ?? 0} measureLocation={ProgressMeasureLocation.none} aria-label={s.label} valueText={s.note ?? `${s.percent ?? 0}%`} {...(s.eta && s.percent !== null ? { 'aria-describedby': `eta-${s.id}` } : {})} />
                <span className="job-note">{s.note ?? (s.percent === null ? t('run.starting') : `${s.percent}%`)}</span>
                {s.eta && s.percent !== null && <span className="job-eta" id={`eta-${s.id}`}>{s.eta}</span>}
                {s.skippable && onSkip !== undefined && <Button id="skip-check" className="job-skip" variant="secondary" size="sm" isDisabled={onSkip === null} onClick={() => onSkip?.()}>{t('run.skip')}</Button>}
              </div>
            ) : (done && detailed) || (here && failed) ? s.note : undefined}>
            {s.label}
          </Step>
        );
      })}
    </ProgressStepper>
  );
}

/** `onLeave`: back to the pages, or with `again` the same job once more. */
export function ProgressStep({ R, onStop, onLeave }: { R: RunState; onStop: () => void; onLeave: (again: boolean) => void }) {
  const { t } = useI18n();
  const { c, j, say } = useJobView(), { facts: f } = j, { board } = f;
  /** The board installs Windows after this computer is done: "Done" alone made people switch it off. */
  const boardGoesOn = c.task === 'windows' && c.dest === 'emmc' && f.staged && c.via !== 'here' && !f.hybridSd;
  const { run, savedLog } = R;
  /** No board in MaskROM mode was found, and a board shows its disk: that is why. */
  const boardDisk = useBoardDisk(run?.result?.help === 'noBoard');
  if (!run) return null;
  return (
    <Stack hasGutter className="step">
      <StackItem>
        <Title headingLevel="h2">{run.result ? (run.result.ok ? t(boardGoesOn ? 'run.done.board' : 'run.done') : t('run.stopped')) : run.title}</Title>
        {!run.result && !run.confirm && !run.settings && !run.drive && <Content component="p" className="step-lead">{t('run.keep')}</Content>}
      </StackItem>
      {run.settings && !run.result && (
        <SettingsEditor options={run.settings.options} why={run.settings.why} read={run.settings.read} release={run.settings.release}
          pickBackup={() => api.pickSettingsBackup()}
          onApply={(req: SettingsRequest) => {
            R.send({ type: 'settings-apply', request: req });
            R.setStage('edit', { percent: 100, note: t('run.settings.applying') });
            R.update((r) => ({ ...r, settings: null }));
          }}
          onClose={() => {
            R.send({ type: 'settings-apply', request: { kind: 'close' } });
            R.setStage('edit', { percent: 100, note: t('run.settings.closed') });
            R.update((r) => ({ ...r, settings: null }));
          }} />
      )}
      {run.usb && !run.result && <UsbNote usb={run.usb} board={board} adds={f.adds}
        onCode={(same) => { R.update((r) => ({ ...r, usb: { ...r.usb, code: undefined } })); R.send({ type: 'usb-code-answer', same }); }}
        onRetry={(again) => { R.update((r) => ({ ...r, usb: {} })); R.send({ type: 'usb-retry-answer', again }); }} />}
      {run.drive && !run.result && (
        <DriveCard token={run.drive.token} changes={run.drive.changes}
          onState={(state) => { R.update((r) => ({ ...r, ...(r.drive ? { drive: { ...r.drive, state } } : {}) })); if (state === 'open') R.setStage('drive', { percent: 100 }); }}
          onDone={() => { R.setStage('drive', { percent: 100 }); R.finish({ ok: true, title: t('ud.done') }); }}
          onStop={() => R.finish({ ok: false, title: t('ud.stopped'), detail: t('ud.stopped.text'), reason: 'The board did not appear as a USB drive.' })} />
      )}
      {!run.result && run.stages.length > 1 && <Content component="p" id="run-step">{sentences(t('run.step', { n: runningStage(run.stages) < 0 ? run.stages.length : runningStage(run.stages) + 1, of: run.stages.length }), j.question && !run.settings && !run.drive ? t('run.time', { time: say(j.question.time) }) : '')}</Content>}
      {!run.result && <JobSteps stages={run.stages} over={false} failed={false} detailed={c.mode === 'advanced'} onSkip={run.skipping ? null : R.skipCheck} />}
      {run.result && (
        <Alert isInline isLiveRegion variant={!run.result.ok ? 'danger' : run.result.few ? 'info' : 'success'} title={run.result.title}>
          {run.result.few && <p><strong>{t('result.few')}</strong></p>}
          {run.result.text && <p>{run.result.text}</p>}
          {run.result.checked && <p id="checked">{t(`result.checked.${run.result.checked}`)}</p>}
          {run.result.checked === 'head' && <p id="checked-again">{t(boardGoesOn || f.windowsToDrive ? 'result.checked.again.windows' : 'result.checked.again')}</p>}
          {run.result.partly && !f.adds && <p id="partly-written">{t('result.partly', { storage: run.result.partly === 'eMMC' ? 'eMMC' : t('storage.spinor') })}</p>}
          {run.result.detail && <p className="detail">{run.result.detail}</p>}
          {run.backup && <p>{t(board?.spi ? 'backup.where.spinor' : 'backup.where', { path: run.backup })}</p>}
        </Alert>
      )}
      {run.result?.ok && run.audit && <InstallSummary audit={run.audit} missing={run.missing} done />}
      {run.result?.next && (
        <Card>
          <CardTitle>{t(run.result.ok ? 'next.title' : 'add.shrink.title')}</CardTitle>
          <CardBody><List component="ol" type={OrderType.number}>{run.result.next.map((n) => <ListItem key={n}>{n}</ListItem>)}</List></CardBody>
        </Card>
      )}
      {(run.result?.help === 'gone' || run.result?.help === 'stuck') && board && (
        <Card>
          <CardTitle>{t(run.result.help === 'stuck' ? 'stuck.title' : 'gone.title')}</CardTitle>
          <CardBody>
            <Stack hasGutter>
              <Content component="p">{t(run.result.help === 'stuck' ? 'stuck.text' : 'gone.text')}</Content>
              <ReadySteps board={board} />
              <Live />
              <Content component="p">{t('gone.retry')}</Content>
            </Stack>
          </CardBody>
        </Card>
      )}
      {run.result?.help === 'noBoard' && (
        <Card>
          <CardTitle>{withHelp(t('noboard.title'), 'usbDriver')}</CardTitle>
          <CardBody>
            {/* On Windows the line names the driver when that is the reason. */}
            {api.platform === 'win32' && board && <Live />}
            <List>
              {boardDisk && <ListItem id="noboard-disk"><strong>{t('live.disk')}</strong><br />{t('live.disk.text')}</ListItem>}
              <ListItem>{t('noboard.mode')}</ListItem>
              <ListItem>{t('noboard.cable')}</ListItem>
              {api.platform !== 'darwin' && <ListItem>{t('noboard.driver')}</ListItem>}
              <ListItem>{t('noboard.one')}</ListItem>
              <ListItem>{t('noboard.vm')}</ListItem>
            </List>
          </CardBody>
        </Card>
      )}
      <StackItem>
        {!run.result ? !run.drive && <Button variant="secondary" onClick={() => onStop()}>{t('cancel')}</Button>
          : run.result.ok ? (
            <ActionList>
              <ActionListItem><Button variant="primary" onClick={() => onLeave(false)}>{t('done')}</Button></ActionListItem>
              {/* A good run's log is wanted too: what was read back and how long it took are in it. */}
              <ActionListItem><Button variant="link" id="save-log" onClick={R.saveLog}>{t('report.save')}</Button></ActionListItem>
            </ActionList>
          )
          : (
            <ActionList>
              <ActionListGroup>
                <ActionListItem><Button variant={R.driveAgain ? 'primary' : 'secondary'} onClick={() => onLeave(false)}>{t('run.backToSteps')}</Button></ActionListItem>
                {!R.driveAgain && <ActionListItem><Button variant="primary" onClick={() => onLeave(true)}>{t('run.again')}</Button></ActionListItem>}
              </ActionListGroup>
              <ActionListGroup>
                <ActionListItem><ReportLink id="report-problem" facts={R.reportFacts}>{t('report.open')}</ReportLink></ActionListItem>
                <ActionListItem><Button variant="link" id="save-log" onClick={R.saveLog}>{t('report.save')}</Button></ActionListItem>
              </ActionListGroup>
            </ActionList>
          )}
      </StackItem>
      {savedLog && run.result && (
        <Alert isInline variant={'path' in savedLog ? 'success' : 'danger'} id="log-saved" className="selectable" title={'path' in savedLog
          ? t(run.result.ok ? 'report.saved' : 'report.saved.failed', { path: savedLog.path }) : t('report.notSaved', { why: savedLog.error })} />
      )}
      {/* How it ended and what to do come first; how far each part was, after that. */}
      {run.result && <JobSteps stages={run.stages} over failed={!run.result.ok} detailed />}
      {run.log.length > 0 && (
        <ExpandableSection toggleText={t('log')} className="log">
          <CodeBlock><CodeBlockCode>{run.log.slice(-400).join('\n')}</CodeBlockCode></CodeBlock>
        </ExpandableSection>
      )}
    </Stack>
  );
}
