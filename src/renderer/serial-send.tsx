// Sending to the board on the page "Boot log": the person's own input line, a program's questions (may it send; this
// very line), and what was sent, in the log. Each answer is the person's own click (main/serial.ts, rule 18 of
// docs/dev/ai-control-security.md).
import { useState } from 'react';
import { Alert, Button, Checkbox, Content, Flex, FlexItem, Form, FormGroup, PageSection, TextInput } from '@patternfly/react-core';
import type { Line, Lines, SerialState } from '../shared/serial';
import { isDangerous, KEY_NAMES, keyWords, MAX_SEND, type KeyName } from '../shared/serial-send';
import { api } from './common';
import { useArmed } from './confirm';
import { useI18n } from './i18n';
import { Hint } from './steps/parts';

const byHand = (f: () => void) => (e: React.MouseEvent) => { if (e.nativeEvent.isTrusted) f(); };

/** At the top of every page: may it send, and the exact line. */
export function SendQuestions({ state }: { state: SerialState }) {
  return (
    <>
      {state.sendAsk && <MaySend key={state.sendAsk.key} ask={state.sendAsk} />}
      {state.lineAsk && <ThisLine key={state.lineAsk.id} ask={state.lineAsk} free={!!state.sender?.free} cli={!!state.sender?.cli} />}
    </>
  );
}

function MaySend({ ask }: { ask: NonNullable<SerialState['sendAsk']> }) {
  const { t } = useI18n();
  const armed = useArmed(1000);
  const [free, setFree] = useState(false);
  const title = t('serial.send.title', { name: ask.name });
  const say = (yes: boolean) => byHand(() => { void api.serial!.allowSend(ask.key, yes, free); });
  return (
    <PageSection aria-label={title} className="update-notice" id="serial-send">
      <Alert isInline isLiveRegion variant="warning" title={title}
        actionLinks={<><Button id="serial-send-no" variant="secondary" size="sm" onClick={say(false)}>{t('serial.read.no')}</Button>
          <Button id="serial-send-yes" variant="primary" size="sm" isDisabled={!armed} onClick={say(true)}>{t('serial.send.yes')}</Button></>}>
        <Content component="p">{t('serial.send.text')}</Content>
        {ask.cli ? <Content component="p">{t('serial.send.cli')}</Content> : <Checkbox id="serial-send-free" label={t('serial.send.free')} description={t('serial.send.free.text')} isChecked={free} onChange={(_e, v) => setFree(v)} />}
      </Alert>
    </PageSection>
  );
}

function ThisLine({ ask, free, cli }: { ask: NonNullable<SerialState['lineAsk']>; free: boolean; cli: boolean }) {
  const { t } = useI18n();
  const why = ask.reasons.filter((r) => r !== 'every'), danger = isDangerous(ask.reasons);
  // A dangerous one needs a moment longer: it is not clicked away with the ones before it.
  const armed = useArmed(danger ? 2000 : 700);
  const [more, setMore] = useState(false);
  const title = t(ask.key ? 'serial.line.title.key' : 'serial.line.title', { name: ask.name });
  const say = (yes: boolean) => byHand(() => { void api.serial!.allowLine(ask.id, yes, more); });
  return (
    <PageSection aria-label={title} className="update-notice" id="serial-line">
      <Alert isInline isLiveRegion variant={danger ? 'danger' : 'warning'} title={title}
        actionLinks={<><Button id="serial-line-no" variant="secondary" size="sm" onClick={say(false)}>{t('serial.line.no')}</Button>
          <Button id="serial-line-yes" variant={danger ? 'danger' : 'primary'} size="sm" isDisabled={!armed} onClick={say(true)}>{t('serial.line.yes')}</Button></>}>
        {ask.before && <><Content component="p">{t('serial.line.before')}</Content><pre className="serial-exact" id="serial-line-before">{ask.before}</pre></>}
        <pre className="serial-exact" id="serial-line-text">{ask.key ? keyWords[ask.key] : ask.text}</pre>
        {!ask.key && !ask.enter && <Content component="p">{t('serial.line.noEnter')}</Content>}
        {why.length > 0 && <ul id="serial-line-why">{why.map((r) => <li key={r}>{t(`serial.why.${r}`)}</li>)}</ul>}
        {!free && !danger && !cli && <Checkbox id="serial-line-free" label={t('serial.send.free')} description={t('serial.send.free.text')} isChecked={more} onChange={(_e, v) => setMore(v)} />}
      </Alert>
    </PageSection>
  );
}

/** What went to the board, set off from what came from it. */
export function SentLine({ line }: { line: Line }) {
  const { t } = useI18n();
  // A program's name stands in quotation marks, whatever it calls itself.
  return <span className="serial-sent">{`${line.by === null || line.by === undefined ? t('serial.sent.you') : `"${line.by}"`} \u25b8 ${line.note ? t(`serial.sent.${line.note}`) : line.text}\n`}</span>;
}

/** The person's own line. When the board asks for a password it is one: not shown, not kept. */
export function SerialInput({ asks, after }: { asks: Lines['asks']; after: string | null }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [hide, setHide] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const secret = asks === 'secret' || hide;
  const give = async (what: { text?: string; key?: KeyName }) => {
    setBad(null);
    const e = await api.serial!.type({ ...what, ...(what.text === undefined ? {} : { hide: secret }) });
    if (!e) { if (what.text !== undefined) { setText(''); setHide(false); } return; }
    setBad(t(`serial.input.${e === 'BAD_TEXT' ? 'bad' : e === 'WRITING' ? 'writing' : e === 'BUSY' ? 'busy' : 'failed'}`));
  };
  return (
    <Form id="serial-input-form" onSubmit={(e) => { e.preventDefault(); if (e.nativeEvent.isTrusted) void give(text ? { text } : { key: 'enter' }); }}>
      <FormGroup fieldId="serial-input" label={t(asks ? `serial.input.${asks}` : 'serial.input')}>
        <Flex columnGap={{ default: 'columnGapSm' }} rowGap={{ default: 'rowGapSm' }} flexWrap={{ default: 'nowrap' }}>
          <FlexItem grow={{ default: 'grow' }}><TextInput id="serial-input" className="mono" type={secret ? 'password' : 'text'} value={text} maxLength={MAX_SEND} autoComplete="off" spellCheck="false" onChange={(_e, v) => setText(v)} /></FlexItem>
          <FlexItem><Button id="serial-input-send" type="submit" variant="secondary">{t('serial.input.send')}</Button></FlexItem>
        </Flex>
        {after && <Hint variant="warning" id="serial-input-after">{t('serial.input.after', { name: after })}</Hint>}
        {bad ? <Hint variant="error" id="serial-input-bad">{bad}</Hint> : secret ? <Hint>{t('serial.input.secret.text')}</Hint> : null}
      </FormGroup>
      <Flex columnGap={{ default: 'columnGapSm' }} rowGap={{ default: 'rowGapSm' }} role="group" aria-label={t('serial.input.keys')}>
        {KEY_NAMES.map((k) => <FlexItem key={k}><Button id={`serial-key-${k}`} variant="control" size="sm" onClick={byHand(() => { void give({ key: k }); })}>{keyWords[k]}</Button></FlexItem>)}
      </Flex>
      {asks !== 'secret' && <Checkbox id="serial-input-hide" label={t('serial.input.hide')} isChecked={hide} onChange={(_e, v) => setHide(v)} />}
    </Form>
  );
}
