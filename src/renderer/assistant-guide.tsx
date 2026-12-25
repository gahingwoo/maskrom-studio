// Who waits for whom while an assistant helps: one line in the bar above the pages, the button that does exactly
// that, and the mark on the one control it is about. The same words go to the assistant (assistant.tsx), so both say
// the same. Nothing here chooses, ticks or confirms: a page is opened, and the button is the person's click.
import { useEffect, useRef, useState } from 'react';
import { Alert, AlertActionLink, Button, Content, List, ListItem, Modal, ModalBody, ModalFooter, ModalHeader, PageSection, Stack } from '@patternfly/react-core';
import type { AiState } from '../main/ai-server';
import { useArmed } from './confirm';
import { Rows } from './confirm';
import { api } from './common';
import { useI18n } from './i18n';
import { settled } from './motion';
import { sentences } from '../shared/i18n';

/** The places of Simple mode an assistant may open (tools.ts show_step). */
export type StepId = 'board' | 'task' | 'file' | 'image' | 'drive' | 'connect';
/** The wizard's page of each, and the control that is marked there. */
export const STEPS: Record<StepId, { page: 1 | 2 | 3; name: string; mark: string }> = {
  board: { page: 1, name: 's.step.board', mark: '#s-boards' },
  task: { page: 2, name: 's.step.what', mark: '#s-tasks' },
  file: { page: 2, name: 's.step.what', mark: '#s-win, #choose-factory' },
  image: { page: 2, name: 's.step.what', mark: '#armbian-local-other' },
  drive: { page: 3, name: 's.step.ready', mark: '#s-ready-drives' },
  connect: { page: 3, name: 's.step.ready', mark: '#maskrom-live' },
};

/** What the person has to do now. `button`: its label and what it does; left out when the control is in sight. */
export interface Need { id: StepId | 'simple' | 'tools' | 'confirm' | 'dialog' | 'change'; say: string; more?: string; button?: { label: string; act: () => void } }
/** `for` the person, or nobody: then `say` tells who works. */
export interface Guide { need: Need | null; say: string }

/** A window of the app is open that is not the assistant's question. */
export const dialogOpen = () => [...document.querySelectorAll('.pf-v6-c-modal-box, .pf-v6-c-about-modal-box')].some((x) => x.id !== 'ai-change' && !x.closest('[aria-hidden="true"]'));

/** Marks the control on every render: the page may have been made anew. It is scrolled to once. */
export function useMark(step: StepId | null, key: string) {
  const seen = useRef('');
  useEffect(() => {
    const el = step ? document.querySelector(STEPS[step].mark) : null;
    for (const x of document.querySelectorAll('[data-assistant-mark]')) if (x !== el) x.removeAttribute('data-assistant-mark');
    if (!el) { if (!step) seen.current = ''; return; }
    el.setAttribute('data-assistant-mark', '');
    if (seen.current !== key) { seen.current = key; el.scrollIntoView({ block: 'nearest' }); void settled().then(() => { if (el.isConnected) el.scrollIntoView({ block: 'nearest' }); }); }
  });
}

/** The first call of a program in this run of the app: nothing answers it before the person allows it. */
function AllowClient({ ask }: { ask: NonNullable<AiState['asks']> }) {
  const { t } = useI18n();
  // Not under a click that was meant for something else.
  const armed = useArmed(1000);
  const say = (yes: boolean) => (e: React.MouseEvent) => { if (e.nativeEvent.isTrusted) void api.ai?.allow(ask.key, yes); };
  return (
    <PageSection aria-label={t('ai.settings')} className="update-notice" id="ai-allow">
      <Alert isInline variant="warning" title={t('ai.allow.title', { name: ask.name })}
        actionLinks={<><Button id="ai-allow-no" variant="secondary" size="sm" onClick={say(false)}>{t('ai.allow.no')}</Button>
          <Button id="ai-allow-yes" variant="primary" size="sm" isDisabled={!armed} onClick={say(true)}>{t('ai.allow.yes')}</Button></>}>
        {t(ask.key.startsWith('cli:') ? 'ai.allow.cli' : ask.again ? 'ai.allow.again' : 'ai.allow.text')}
      </Alert>
    </PageSection>
  );
}

export const Calls = ({ state }: { state: AiState }) => (state.calls.length === 0 ? null
  : <List isPlain className="ai-calls">{state.calls.slice(-30).reverse().map((c, i) => <ListItem key={`${c.time}-${i}`}>{`${c.time.slice(11, 19)} ${c.client}: ${c.tool} ${c.args === '{}' ? '' : c.args} ${c.outcome}`}</ListItem>)}</List>);

/** On every page while something is connected: what the person has to do, or that there is nothing to do; who it is, what it did, and Stop. */
export function AssistantBanner({ state, off, guide, onAllow }: { state: AiState | null; off: boolean; guide: Guide; onAllow: () => void }) {
  const { t } = useI18n();
  const [calls, setCalls] = useState(false);
  if (state?.on && state.asks) return <AllowClient key={state.asks.key} ask={state.asks} />;
  if (!state?.on || (!state.clients.length && !off)) return null;
  const names = [...new Set(state.clients.map((c) => c.name))].join(', ');
  const n = guide.need;
  return (
    <PageSection aria-label={t('ai.settings')} className="update-notice" id="ai-banner">
      <Alert isInline isLiveRegion variant={n ? 'warning' : 'info'} title={<span id="ai-now">{!state.clients.length ? t('ai.requests.off') : n ? n.say : guide.say}</span>}
        actionLinks={<>
          {n?.button && <Button id="ai-do" variant="primary" size="sm" onClick={n.button.act}>{n.button.label}</Button>}
          {off && <AlertActionLink id="ai-requests-on" onClick={onAllow}>{t('ai.requests.allow')}</AlertActionLink>}
          <AlertActionLink id="ai-calls" onClick={() => setCalls(!calls)}>{t('ai.calls')}</AlertActionLink>
          <AlertActionLink id="ai-stop" onClick={() => { void api.ai?.set(false); }}>{t('ai.stop')}</AlertActionLink></>}>
        {[n?.more ?? '', state.clients.length ? t('ai.on', { names }) : '', off && state.clients.length ? t('ai.requests.off') : ''].reduce(sentences, '')}
        {calls && <Calls state={state} />}
      </Alert>
    </PageSection>
  );
}

/**
 * What an assistant wrote to the person (message_user). It is the assistant's text and must look like it: under a title
 * of the app that names who wrote it, in quotation marks, as plain text, with a line that says what its buttons do.
 * The buttons answer the assistant; they allow, confirm and start nothing. Not shown on the Confirm page or under a
 * question of the app (assistant.tsx).
 */
export function AssistantMessage({ name, text, answers, onAnswer, onClose }: { name: string; text: string; answers: string[]; onAnswer: (n: number) => void; onClose: () => void }) {
  const { t, lang } = useI18n();
  // Not under a click that was meant for something else.
  const armed = useArmed(1000);
  const click = (f: () => void) => (e: React.MouseEvent) => { if (e.nativeEvent.isTrusted) f(); };
  const q = (s: string) => (lang === 'en' ? `"${s}"` : `“${s}”`);
  return (
    <PageSection aria-label={t('am.title', { name })} className="update-notice" id="ai-message">
      <Alert isInline variant="custom" title={<span id="ai-message-title">{t('am.title', { name })}</span>}
        actionLinks={<>
          {answers.map((a, i) => <Button key={a} id={`ai-message-answer-${i + 1}`} variant="secondary" size="sm" isDisabled={!armed} onClick={click(() => onAnswer(i))}>{`${t('am.answer')} ${q(a)}`}</Button>)}
          <Button id="ai-message-close" variant="link" size="sm" onClick={click(onClose)}>{t('am.close')}</Button></>}>
        <blockquote id="ai-message-text" className="ai-message-text">{q(text)}</blockquote>
        <Content component="small" id="ai-message-note">{t(answers.length ? 'am.note.answers' : 'am.note')}</Content>
      </Alert>
    </PageSection>
  );
}

/** An assistant's plan is not what the person chose: the person says which one counts. */
export function ChangeWindow({ isOpen = true, name, from, to, onYes, onNo }: { isOpen?: boolean; name: string; from: string; to: string; onYes: () => void; onNo: () => void }) {
  const { t } = useI18n();
  const armed = useArmed();
  const click = (f: () => void) => (e: React.MouseEvent) => { if (e.nativeEvent.isTrusted) f(); };
  return (
    <Modal isOpen={isOpen} onClose={() => { if (isOpen && armed) onNo(); }} variant="small" aria-labelledby="ai-change-title" id="ai-change" elementToFocus="#ai-change-title">
      <ModalHeader title={<span id="ai-change-title" tabIndex={-1} className="confirm-title">{t('af.change.title', { name })}</span>} />
      <ModalBody><Stack hasGutter>
        <Rows compact rows={[[t('af.change.to'), <strong key="to">{to}</strong>], [t('af.change.now'), from]]} />
        <Content component="p">{t('af.change.text')}</Content>
      </Stack></ModalBody>
      <ModalFooter>
        <Button id="ai-change-no" variant="secondary" isDisabled={!isOpen} onClick={click(onNo)}>{t('af.change.no')}</Button>
        <Button id="ai-change-yes" variant="primary" isDisabled={!isOpen || !armed} onClick={click(onYes)}>{t('af.change.yes')}</Button>
      </ModalFooter>
    </Modal>
  );
}
