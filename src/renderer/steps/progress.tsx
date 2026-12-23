// The job while it runs and once it has ended: what it waits for, how far it
// is, what was checked, and what comes next.
import {
  ActionList, ActionListGroup, ActionListItem, Alert, Button, Card, CardBody, CardTitle, CodeBlock, CodeBlockCode, Content, ExpandableSection, Flex, FlexItem, HelperText, HelperTextItem,
  List, ListItem, OrderType, Progress, ProgressMeasureLocation, Stack, StackItem, Title,
} from '@patternfly/react-core';
import { TIMEOUT_S } from '../../usbdisk/contract';
import type { WoaBoard } from '../../woa/boards';
import type { SettingsRequest } from '../../woa/uefi-settings';
import { api } from '../common';
import { withHelp } from '../help';
import { useI18n } from '../i18n';
import { InstallSummary } from '../install-summary';
import { SettingsEditor } from '../uefi-settings-view';
import { useJobView } from '../use-job';
import type { Run, RunState, Stage } from '../use-run';
import { Live, maskromSteps } from './connect';

/** What USB disk mode needs from the user: nothing, a look at the number, or MaskROM. */
function UsbNote({ usb, board, steps, onCode }: { usb: NonNullable<Run['usb']>; board: WoaBoard | null; steps: string[]; onCode: (same: boolean) => void }) {
  const { t } = useI18n();
  if (usb.code) {
    return (
      <Card id="usb-code">
        <CardTitle>{t('usb.code.title', { code: usb.code })}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t('usb.code.text')}</Content>
            <ActionList><ActionListGroup>
              <ActionListItem><Button variant="primary" onClick={() => onCode(true)}>{t('usb.code.same')}</Button></ActionListItem>
              <ActionListItem><Button variant="secondary" onClick={() => onCode(false)}>{t('usb.code.other')}</Button></ActionListItem>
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
            <List component="ol" type={OrderType.number}>{steps.map((x) => <ListItem key={x}>{x}</ListItem>)}</List>
            {board && <Live />}
          </Stack>
        </CardBody>
      </Card>
    );
  }
  return usb.tell ? <Alert isInline id="usb-tell" variant={usb.tell.endsWith('.again') ? 'warning' : 'info'} title={t(usb.tell)} /> : null;
}

function ProgressList({ stages, waiting }: { stages: Stage[]; waiting: string }) {
  return (
    <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsXl' }}>
      {stages.map((s) => (
        <FlexItem key={s.id}>
          <Progress title={s.label} value={s.percent ?? 0} measureLocation={ProgressMeasureLocation.top} aria-label={s.label}
            {...(s.percent === null ? { label: s.note ?? waiting, valueText: s.note ?? waiting } : s.note ? { label: s.note } : {})}
            {...(s.eta && s.percent !== null && s.percent < 100 ? {
              'aria-describedby': `eta-${s.id}`,
              helperText: <HelperText id={`eta-${s.id}`}><HelperTextItem>{s.eta}</HelperTextItem></HelperText>,
            } : {})} />
        </FlexItem>
      ))}
    </Flex>
  );
}

/** `onLeave`: back to the pages, or with `again` the same job once more. */
export function ProgressStep({ R, onStop, onLeave }: { R: RunState; onStop: () => void; onLeave: (again: boolean) => void }) {
  const { t, lang } = useI18n();
  const { board } = useJobView().j.facts;
  const { run, savedLog } = R;
  if (!run) return null;
  return (
    <Stack hasGutter className="step">
      <Title headingLevel="h2">{run.result ? (run.result.ok ? t('run.done') : t('run.stopped')) : run.title}</Title>
      {!run.result && !run.confirm && !run.settings && <Content component="p" className="step-lead">{t('run.keep')}</Content>}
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
      {run.usb && !run.result && <UsbNote usb={run.usb} board={board} steps={board ? maskromSteps(board, t, lang) : []}
        onCode={(same) => { R.update((r) => ({ ...r, usb: { ...r.usb, code: undefined } })); R.send({ type: 'usb-code-answer', same }); }} />}
      <ProgressList stages={run.stages} waiting={t('run.waiting')} />
      {run.result && (
        <Alert isInline variant={!run.result.ok ? 'danger' : run.result.few ? 'info' : 'success'} title={run.result.title}>
          {run.result.few && <p><strong>{t('result.few')}</strong></p>}
          {run.result.text && <p>{run.result.text}</p>}
          {run.result.partly && <p id="partly-written">{t('result.partly', { storage: run.result.partly === 'eMMC' ? 'eMMC' : t('storage.spinor') })}</p>}
          {run.result.detail && <p className="detail">{run.result.detail}</p>}
          {run.backup && <p>{t(board?.spi ? 'backup.where.spinor' : 'backup.where', { path: run.backup })}</p>}
        </Alert>
      )}
      {run.result?.ok && run.audit && <InstallSummary audit={run.audit} missing={run.missing} done />}
      {run.result?.ok && run.result.next && (
        <Card>
          <CardTitle>{t('next.title')}</CardTitle>
          <CardBody><List component="ol" type={OrderType.number}>{run.result.next.map((n) => <ListItem key={n}>{n}</ListItem>)}</List></CardBody>
        </Card>
      )}
      {(run.result?.help === 'gone' || run.result?.help === 'stuck') && board && (
        <Card>
          <CardTitle>{t(run.result.help === 'stuck' ? 'stuck.title' : 'gone.title')}</CardTitle>
          <CardBody>
            <Stack hasGutter>
              <Content component="p">{t(run.result.help === 'stuck' ? 'stuck.text' : 'gone.text')}</Content>
              <List component="ol" type={OrderType.number}>{maskromSteps(board, t, lang).map((x) => <ListItem key={x}>{x}</ListItem>)}</List>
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
              <ListItem>{t('noboard.mode')}</ListItem>
              <ListItem>{t('noboard.cable')}</ListItem>
              {api.platform !== 'darwin' && <ListItem>{t('noboard.driver')}</ListItem>}
              <ListItem>{t('noboard.one')}</ListItem>
            </List>
          </CardBody>
        </Card>
      )}
      <StackItem>
        {!run.result ? <Button variant="secondary" onClick={() => onStop()}>{t('cancel')}</Button>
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
                <ActionListItem><Button variant="primary" onClick={() => onLeave(true)}>{t('run.again')}</Button></ActionListItem>
                <ActionListItem><Button variant="secondary" onClick={() => onLeave(false)}>{t('run.backToSteps')}</Button></ActionListItem>
              </ActionListGroup>
              <ActionListGroup>
                <ActionListItem><Button variant="link" id="report-problem" onClick={() => { R.report(); }}>{t('report.open')}</Button></ActionListItem>
                <ActionListItem><Button variant="link" id="save-log" onClick={R.saveLog}>{t('report.save')}</Button></ActionListItem>
              </ActionListGroup>
            </ActionList>
          )}
      </StackItem>
      {savedLog && run.result && (
        <Alert isInline variant={'path' in savedLog ? 'success' : 'danger'} id="log-saved" className="selectable" title={'path' in savedLog
          ? t(run.result.ok ? 'report.saved' : 'report.saved.failed', { path: savedLog.path }) : t('report.notSaved', { why: savedLog.error })} />
      )}
      {run.log.length > 0 && (
        <ExpandableSection toggleText={t('log')} className="log">
          <CodeBlock><CodeBlockCode>{run.log.slice(-400).join('\n')}</CodeBlockCode></CodeBlock>
        </ExpandableSection>
      )}
    </Stack>
  );
}
