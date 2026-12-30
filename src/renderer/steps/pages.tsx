// The wizard. Simple and Advanced mode are two lists of the same steps: which
// of them stand on a page together, and how much each shows. Whether a page
// can be opened or left and whether Start is on is the job model's answer.
import type { ComponentType, CSSProperties, ReactNode } from 'react';
import { ActionList, ActionListGroup, ActionListItem, Button, Checkbox, Content, Stack, useWizardContext, Wizard, WizardFooterWrapper, WizardStep } from '@patternfly/react-core';
import type { WoaBoard } from '../../woa/boards';
import { maxBuild } from '../../shared/windows-version';
import { StepPage } from '../common';
import { withHelp } from '../help';
import { useI18n } from '../i18n';
import { DriveChoice } from '../usb-drive';
import { useJobView, type JobView } from '../use-job';
import { BoardStep } from './board';
import { ConfirmStep, ErasedNote, StartNote } from './confirm';
import { ConnectStep } from './connect';
import { Controls, FileStep } from './file';
import { OptionsStep, OwnNvme, UefiSettings } from './options';
import { HiddenChoices, OffHere, type Amount, type StepProps } from './parts';
import { DrivesStep, PlaceStep } from './storage';
import { TaskStep } from './task';

type Say = ReturnType<typeof useI18n>['t'];
interface PageOf { name: string; title?: string; lead?: (J: JobView, t: Say) => ReactNode; steps: Array<ComponentType<StepProps>> }

/** The choices of a page that has several steps, in one form. */
const Choices = ({ amount }: StepProps) => <Controls><FileStep amount={amount} /><OptionsStep amount={amount} /></Controls>;
/** Not for a board of the group "More boards": Advanced mode has nothing more for it. */
const More = () => { const { t } = useI18n(), { j } = useJobView(); return j.facts.board?.more ? null : <Content component="p" className="muted">{t('s.more')}</Content>; };
/** The UEFI settings of a firmware write have no page of their own. */
const WriteSettings = () => { const { c } = useJobView(); return c.task === 'uefi' || c.task === 'uefi-keep' ? <UefiSettings /> : null; };
/** Reading or changing the storage as a USB drive belongs to the task. */
const DriveUse = () => { const { c, change } = useJobView(); return c.task === 'usb-drive' ? <Controls><DriveChoice changes={c.driveChanges} onChanges={(driveChanges) => change({ driveChanges })} /></Controls> : null; };
const board = (J: JobView) => J.j.facts.board as WoaBoard;

/** By the pages' ids in src/job/steps.ts. */
const PAGES: Record<string, PageOf> = {
  's-board': { name: 's.step.board', lead: (_J, t) => t('s.board.lead'), steps: [BoardStep] },
  's-what': { name: 's.step.what', lead: (J, t) => t('s.what.lead', { board: board(J).name }), steps: [HiddenChoices, TaskStep, Choices, () => <OffHere beside="rest" />, More] },
  's-ready': { name: 's.step.ready', lead: ({ j: { facts: f } }, t) => t(f.fn === null ? 's.ready.lead.drive' : f.listFrom !== null ? 's.ready.lead.both' : 's.ready.lead'), steps: [DrivesStep, ConnectStep, ErasedNote] },
  's-confirm': { name: 's.step.confirm', lead: (_J, t) => t('s.confirm.lead'), steps: [HiddenChoices, ConfirmStep, OwnNvme] },
  board: { name: 'step.board', lead: (_J, t) => t('board.lead'), steps: [BoardStep] },
  task: { name: 'step.task', lead: (J, t) => t('task.lead', { board: board(J).name }), steps: [TaskStep, ({ amount }) => (useJobView().c.task === 'windows' ? <PlaceStep amount={amount} /> : null), DriveUse, () => <OffHere beside="rest" />] },
  windows: { name: 'step.windows', lead: (J, t) => { const { soc, id, minBuild } = board(J); return withHelp(t(minBuild ? 'win.lead.24h2' : id === 'opi5pro' ? 'win.lead.rk3588.opi5pro' : soc === 'RK3588' ? 'win.lead.rk3588' : maxBuild(soc) === null ? 'win.lead.armv81' : 'win.lead'), 'windowsVersion'); }, steps: [FileStep] },
  setup: { name: 'step.setup', lead: (_J, t) => t('setup.lead'), steps: [OptionsStep] },
  upgrade: { name: 'step.upgrade', lead: (_J, t) => withHelp(t('upgrade.lead'), 'uefi'), steps: [FileStep, OptionsStep] },
  restore: { name: 'step.restore', lead: (_J, t) => t('restore.lead'), steps: [FileStep, PlaceStep, OptionsStep] },
  review: { name: 'step.review', steps: [ConfirmStep, OwnNvme, DrivesStep, WriteSettings, ConnectStep, StartNote] },
};

/** A page's footer: while Next is off, it says what is missing. */
function NextFooter({ on, why, first }: { on: boolean; why: string | null; first: boolean }) {
  const { goToNextStep, goToPrevStep } = useWizardContext();
  const { t } = useI18n();
  return (
    <WizardFooterWrapper>
      <Stack hasGutter className="next-footer">
        {!on && why && <Content component="p" className="footer-note" id="s-next-why">{why}</Content>}
        <ActionList>
          <ActionListGroup>
            {!first && <ActionListItem><Button variant="secondary" onClick={goToPrevStep}>{t('back')}</Button></ActionListItem>}
            <ActionListItem><Button variant="primary" onClick={goToNextStep} isDisabled={!on}>{t('next')}</Button></ActionListItem>
          </ActionListGroup>
        </ActionList>
      </Stack>
    </WizardFooterWrapper>
  );
}

/** The last page's footer: the box to tick stands with the buttons, always in sight. */
function StartFooter({ onStart, wait }: { onStart: () => void; /** Why nothing can be started now. */ wait: string | null }) {
  const { goToPrevStep } = useWizardContext();
  const { t } = useI18n();
  const { c, j, change, say } = useJobView();
  return (
    <WizardFooterWrapper>
      <Stack hasGutter className="next-footer start-footer">
        {j.facts.erases && j.question && <Checkbox id={c.mode === 'simple' ? 's-understand' : 'review-understood'} label={say(j.question.tick)} isChecked={c.understood} onChange={(_e, v) => change({ understood: v })} />}
        {wait !== null ? <Content component="p" className="footer-note" id="start-wait">{wait}</Content> : j.start.why !== null && <Content component="p" className="footer-note" {...(j.missing[0].id === 'tick' ? { id: 'why-tick' } : {})}>{say(j.start.why)}</Content>}
        <ActionList>
          <ActionListGroup>
            <ActionListItem><Button variant="secondary" onClick={goToPrevStep}>{t('back')}</Button></ActionListItem>
            <ActionListItem><Button variant="primary" onClick={onStart} isDisabled={!j.start.on || wait !== null}>{say(j.start.label)}</Button></ActionListItem>
          </ActionListGroup>
        </ActionList>
      </Stack>
    </WizardFooterWrapper>
  );
}

export function JobWizard({ startAt, onPage, onStart, wait = null }: { wait?: string | null; /** 1 is the first. */ startAt: number; onPage?: (n: number) => void; onStart: () => void }) {
  const { t } = useI18n();
  const J = useJobView();
  const { c, j } = J, amount: Amount = c.mode === 'simple' ? 'basic' : 'full';
  return (
    <Wizard navAriaLabel={t('steps')} isVisitRequired startIndex={startAt} {...(onPage ? { onStepChange: (_e: unknown, to: { index: number }) => onPage(to.index) } : {})}>
      {j.pages.map((p, i) => {
        const page = PAGES[p.id], last = i === j.pages.length - 1;
        return (
          <WizardStep key={p.id} name={t(page.name)} id={p.id} isDisabled={!p.open} navItem={{ style: { '--step-number': `"${i + 1}"` } as CSSProperties }} footer={last ? <StartFooter wait={wait} onStart={() => { J.change({ understood: false }); onStart(); }} /> : <NextFooter on={p.next} why={p.why && J.say(p.why)} first={i === 0} />}>
            {(i === 0 || j.facts.board) && <StepPage key={p.id} title={t(page.name)} {...(page.lead ? { lead: page.lead(J, t) } : {})}><div className="step-parts">{page.steps.map((Step, n) => <div key={n} className="step-part"><Step amount={amount} /></div>)}</div></StepPage>}
          </WizardStep>
        );
      })}
    </Wizard>
  );
}
