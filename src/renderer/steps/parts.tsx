// Small pieces several steps use.
import type { ReactNode } from 'react';
import { Alert, AlertActionLink, Content, DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm, FormHelperText, HelperText, HelperTextItem, List, ListItem } from '@patternfly/react-core';
import type { Target } from '../../shared/targets';
import { here, hiddenChoices, offWords, recommend } from '../../job';
import { MaskromOffNote } from '../common';
import { useI18n } from '../i18n';
import { errorOf, useJobView, type Asked } from '../use-job';
import { sentences } from '../../shared/i18n';

/** How much a step shows: what everybody needs, or everything there is. */
export type Amount = 'basic' | 'full';
export interface StepProps { amount: Amount }

/** Names and what was found under them. */
export function FactList({ label, rows, wide }: { label: string; rows: Array<[string, ReactNode]>; wide?: boolean }) {
  return (
    <DescriptionList isCompact isHorizontal aria-label={label} {...(wide ? { horizontalTermWidthModifier: { default: '14rem' } } : {})}>
      {rows.map(([k, v]) => <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>)}
    </DescriptionList>
  );
}

/** A line under a control. */
export function Hint({ children, id, variant }: { children: ReactNode; id?: string; variant?: 'default' | 'warning' | 'error' | 'success' }) {
  return <FormHelperText><HelperText><HelperTextItem {...(id ? { id } : {})} {...(variant ? { variant } : {})}>{children}</HelperTextItem></HelperText></FormHelperText>;
}

/** The lists this board needs: GitHub's, a saved copy, or none. */
export function ListState() {
  const { t, lang } = useI18n();
  const { lists, j } = useJobView();
  const failed = j.facts.lists.find((x) => x.failed), saved = failed ? undefined : j.facts.lists.find((x) => x.saved !== null), x = failed ?? saved;
  if (!x) return null;
  return (
    <Alert isInline variant={failed ? 'warning' : 'info'} id={failed ? 'list-failed' : 'list-saved'}
      title={failed ? t('list.failed.title') : t('list.saved.title', { date: new Date(x.saved!).toLocaleDateString(lang === 'en' ? 'en-GB' : 'zh-CN') })}
      actionLinks={<AlertActionLink id="list-retry" onClick={() => { void lists.load(true); }}>{t('task.retry')}</AlertActionLink>}>
      {lists.loading && <p id="list-trying" role="status"><strong>{t('list.loading')}</strong></p>}
      <Content component="p">{sentences(t(`list.fault.${x.fault ?? 'offline'}`), t(failed ? 'list.failed.text' : 'list.saved.text'))}</Content>
    </Alert>
  );
}

/** The job is switched off on this computer (shared/features.ts). */
export function OffHere({ beside }: { /** 'both': beside the choice of both systems, for that job alone; 'rest': on such a page, for every other job; left out: whatever it is. */ beside?: 'both' | 'rest' }) {
  const { j: { facts: f }, w } = useJobView();
  if (beside && (f.what === 'windows-armbian') !== (beside === 'both')) return null;
  return f.off && f.what && f.may ? <MaskromOffNote words={offWords(f.what, f.board, f.may, here(w), f)} /> : null;
}

/** Armbian's list or an image of it: on its way, or why it did not come, with a way to ask again. */
export function Looking({ what, words }: { what: Asked<object>; words: string }) {
  const { t } = useI18n();
  const { armbian, errorText } = useJobView();
  if (what === 'looking') return <Content component="p">{words}</Content>;
  const e = errorOf(what);
  return e ? <Alert isInline variant="danger" title={errorText(e)} actionLinks={<AlertActionLink className="armbian-again" onClick={armbian.again}>{t('task.retry')}</AlertActionLink>} /> : null;
}

/** Under a drive's name: its device, the volumes the computer has open on it, and what to look out for. */
export function DriveNote({ x, nvme = false }: { x: Target; nvme?: boolean }) {
  const { t, msg } = useI18n();
  return (
    <>
      {x.mountpoints.length ? t('drive.volumes', { device: x.device, list: x.mountpoints.join(', ') }) : x.device}
      {/* An NVMe drive is always larger than a card. */}
      {x.warning && !(nvme && /^This drive is larger/.test(x.warning)) && <HelperText><HelperTextItem variant="warning" className="drive-warning">{msg(x.warning)}</HelperTextItem></HelperText>}
    </>
  );
}

/** Choices that are in force and have no control where only the needed ones are shown: named, never applied in silence. */
export function HiddenChoices() {
  const { t } = useI18n();
  const { c, w, change, setMode } = useJobView();
  const list = hiddenChoices(c, w);
  return list.length ? (
    <Alert isInline variant="warning" id="hidden-choices" title={t('hidden.title')}
      actionLinks={<><AlertActionLink id="hidden-back" onClick={() => change(recommend(c, w))}>{t('hidden.back')}</AlertActionLink><AlertActionLink id="hidden-show" onClick={() => setMode('advanced')}>{t('hidden.show')}</AlertActionLink></>}>
      <List>{list.map((x) => <ListItem key={x.id}>{t(`hidden.${x.id}`)}</ListItem>)}</List>
    </Alert>
  ) : null;
}
