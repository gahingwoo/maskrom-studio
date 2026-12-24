// The last step: the question before the write (renderer/confirm.tsx) made
// from what the job model says, and what happens when Start is pressed.
import { Alert, Content } from '@patternfly/react-core';
import type { ReactNode } from 'react';
import type { InstallAudit } from '../../woa/install-audit';
import type { Question } from '../../job/confirm';
import type { Text } from '../../job/say';
import type { Row as JobRow } from '../../job/summary';
import { between, type T } from '../../shared/i18n';
import { ConfirmBody, Rows, type ConfirmFacts, type Row } from '../confirm';
import { useI18n } from '../i18n';
import { InstallSummary } from '../install-summary';
import { useJobView } from '../use-job';
import type { StepProps } from './parts';

export const inWords = (rows: JobRow[], say: (x: Text) => string): Row[] => rows.map(([k, v, help]) => (help ? [say(k), say(v), help] : [say(k), say(v)]));

/** The question in the page's words. `audit`, `backup`: known once the board was read. */
export function confirmFacts(q: Question, say: (x: Text) => string, t: T, audit: InstallAudit | null = null, backup: string | null = null): ConfirmFacts {
  const extra: ReactNode = audit || q.byHand ? (
    <>
      {audit && <InstallSummary audit={audit} done={false} />}
      {q.byHand && <Alert isInline variant="warning" id="acpi-by-hand" title={t('confirm.acpi.title')}><p>{t('next.acpi')}</p></Alert>}
    </>
  ) : null;
  return { board: say(q.board), ...(q.ask ? { question: say(q.ask) } : {}), ...(q.installsAs ? { installsAs: say(q.installsAs) } : {}), where: say(q.where), ...(q.title ? { title: say(q.title) } : {}), lost: say(q.lost), erases: q.erases, installs: say(q.installs), ...(q.files ? { files: q.files } : {}), time: say(q.time), warnings: q.warnings.map(say),
    tick: say(q.tick), more: inWords(q.more, say), backup, ...(extra ? { extra } : {}) };
}

/** What is erased, before the cable is plugged in. */
export function ErasedNote() {
  const { t } = useI18n();
  const { j, say } = useJobView(), { sure, short } = j.erased;
  return <Alert isInline variant={sure === 'no' ? 'info' : 'warning'} title={t(sure === 'depends' ? 's.erase.depends.title' : sure === 'yes' ? 's.erase.title' : 's.erase.none.title')}>{say(short)}</Alert>;
}

export function ConfirmStep({ amount }: StepProps) {
  const { t } = useI18n();
  const { j, say } = useJobView();
  return (
    <>
      {amount === 'basic' && <span id="s-confirm-page" />}
      {j.question ? <ConfirmBody facts={confirmFacts(j.question, say, t)} /> : <Rows rows={inWords(j.summary.full, say)} />}
    </>
  );
}

/** What happens next, under everything else on the page. */
export function StartNote() {
  const { j, say } = useJobView(), n = j.erased.note;
  return n ? <Content component="p" id="review-erase"><strong>{say(n.title)}</strong>{between(say(n.title))}{say(n.text)}</Content> : null;
}
