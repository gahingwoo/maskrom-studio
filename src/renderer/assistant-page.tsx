// The page for an AI assistant: the switch, whether one is connected, and how to set one up. App.tsx shows it in
// place of the steps or a run, which stay as they are behind it. Opening it starts and installs nothing: the
// switch is the person's, and only a click adds an entry to an assistant's settings (docs/dev/ai-control.md).
import { useEffect, useRef, useState } from 'react';
import {
  Alert, AlertActionLink, Button, Content, ExpandableSection, Form, FormGroup, FormHelperText, FormSection, HelperText, HelperTextItem, List, ListItem, Stack, StackItem, Switch, Title,
} from '@patternfly/react-core';
import type { ClientEntry } from '../main/ai-clients';
import type { AiInfo } from '../shared/ipc';
import { Calls } from './assistant-guide';
import { CommandLineCard } from './command-line';
import { api, CopyBlock } from './common';
import { useI18n } from './i18n';
import { sentences } from '../shared/i18n';

const DOCS = 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/';
/** Where each assistant keeps its settings, as its own documentation names the place (main/ai-clients.ts writes them). */
const FILES: Record<string, Array<[string, string]>> = {
  win32: [['Claude Desktop', '%APPDATA%\\Claude\\claude_desktop_config.json'], ['ChatGPT, Codex', '%USERPROFILE%\\.codex\\config.toml'], ['Cursor', '%USERPROFILE%\\.cursor\\mcp.json']],
  darwin: [['Claude Desktop', '~/Library/Application Support/Claude/claude_desktop_config.json'], ['ChatGPT, Codex', '~/.codex/config.toml'], ['Cursor', '~/.cursor/mcp.json']],
  linux: [['Claude Desktop', '~/.config/Claude/claude_desktop_config.json'], ['ChatGPT, Codex', '~/.codex/config.toml'], ['Cursor', '~/.cursor/mcp.json']],
};

export function AssistantPage({ onBack, running, simple, onSimple }: {
  onBack: () => void;
  /** A job goes on behind this page. */
  running: boolean;
  /** Simple mode is on; `onSimple` switches to it, null while that is not possible. */
  simple: boolean; onSimple: (() => void) | null;
}) {
  const { t, lang } = useI18n();
  const [info, setInfo] = useState<AiInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientEntry[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [byHand, setByHand] = useState(false);
  const [rules, setRules] = useState(false);
  const [calls, setCalls] = useState(false);
  const back = useRef<HTMLButtonElement | null>(null);
  const look = () => { api.ai?.clients().then(setClients).catch(() => {}); };
  useEffect(() => {
    back.current?.focus();
    if (!api.ai) return undefined;
    const ai = api.ai;
    look();
    ai.state().then(setInfo).catch(() => {});
    return ai.onState((s) => setInfo((cur) => (cur ? { ...cur, ...s } : cur)));
  }, []);
  const set = async (on: boolean) => { setError(null); const r = await api.ai!.set(on); if ('error' in r) setError(r.error); else { setInfo(r); look(); } };
  const add = async (c: ClientEntry) => { setFailed(await api.ai!.addToClient(c.id) ? null : c.id); look(); };
  const names = info ? [...new Set(info.clients.map((c) => c.name))].join(', ') : '';
  const bad = (c: ClientEntry) => failed === c.id || c.state === 'unreadable';
  const help = (c: ClientEntry): string => t(bad(c) ? 'ai.settings.add.failed' : c.state === 'absent' ? 'aip.absent'
    : c.id === 'chatgpt' ? (c.state === 'added' ? 'ai.settings.chatgpt.added' : 'ai.settings.chatgpt') : c.id === 'cursor' && c.state !== 'added' ? 'ai.settings.cursor'
    : c.state === 'added' ? 'ai.settings.added.help' : 'ai.settings.add.help', { name: c.name });
  return (
    <Stack hasGutter className="step" id="assistant-page">
      <StackItem><Button id="assistant-back" ref={back} variant="link" isInline onClick={onBack}>{t('aip.back')}</Button></StackItem>
      <StackItem>
        <Title headingLevel="h2">{t('ai.settings')}</Title>
        <Content component="p" className="step-lead">{sentences(t('aip.lead'), running ? t('aip.running') : '')}</Content>
      </StackItem>
      {info && (
        <StackItem>
          <Form onSubmit={(e) => e.preventDefault()} className="assistant-form">
            <FormSection title={t('ai.settings.label')} titleElement="h3"><FormGroup fieldId="set-ai">
              <Switch id="set-ai" label={t('ai.settings.switch')} isChecked={info.on} onChange={(_e, v) => { void set(v); }} />
              <FormHelperText><HelperText><HelperTextItem variant={error ? 'error' : 'default'}>{error ?? t('ai.settings.help')}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup></FormSection>
            <FormSection title={t('aip.state')} titleElement="h3">
              <Content component="p" id="ai-state" role="status">{!info.on ? t('aip.state.off') : info.asks ? t('aip.state.asks') : info.clients.length ? t('ai.on', { names }) : t('aip.state.none')}</Content>
              {!simple && (
                <Alert isInline isPlain variant="info" id="ai-advanced" title={t('aip.advanced')}
                  {...(onSimple ? { actionLinks: <AlertActionLink onClick={onSimple}>{t('aip.advanced.go')}</AlertActionLink> } : {})} />
              )}
            </FormSection>
            <FormSection title={t('aip.setup')} titleElement="h3" id="ai-clients">
              <Content component="p">{t(info.on ? 'aip.setup.then' : 'aip.setup.first')}</Content>
              {info.on && <Stack hasGutter id="ai-say"><CopyBlock text={t('aip.say')} /><CopyBlock text={t('aip.say.broken')} /></Stack>}
              {clients.map((c) => (
                <FormGroup key={c.id} fieldId={`ai-add-${c.id}`} label={c.name} role="group">
                  {c.state !== 'absent' && (
                    <Button id={`ai-add-${c.id}`} variant="secondary" isDisabled={!info.on || c.state === 'added' || c.state === 'unreadable'} onClick={() => { void add(c); }}>
                      {t(c.state === 'added' ? 'ai.settings.added' : c.state === 'other' ? 'ai.settings.renew' : 'ai.settings.add', { name: c.name })}</Button>
                  )}
                  <FormHelperText><HelperText><HelperTextItem variant={bad(c) ? 'error' : 'default'}>{help(c)}</HelperTextItem></HelperText></FormHelperText>
                </FormGroup>
              ))}
              {info.launcher.commands.map((c) => (
                <FormGroup key={c.name} fieldId={`ai-command-${c.name.replace(/\W+/g, '-')}`} label={c.name} role="group" className="ai-command">
                  {info.on && <CopyBlock text={c.command} />}
                  {info.on && <FormHelperText><HelperText><HelperTextItem>{t('aip.command', { name: c.name })}</HelperTextItem></HelperText></FormHelperText>}
                </FormGroup>
              ))}
              {info.on && (
                <ExpandableSection id="ai-config" toggleText={t('aip.hand')} isExpanded={byHand} onToggle={(_e, v) => setByHand(v)}>
                  <Stack hasGutter>
                    <Content component="p">{t('aip.hand.text')}</Content>
                    <CopyBlock text={JSON.stringify({ mcpServers: { 'maskrom-studio': { command: info.launcher.command, args: info.launcher.args, env: info.launcher.env } } }, null, 2)} />
                    <Content component="p">{t('aip.hand.files')}</Content>
                    <List isPlain>{(FILES[api.platform] ?? []).map(([name, path]) => <ListItem key={name}>{name}: <span className="mono selectable">{path}</span></ListItem>)}</List>
                  </Stack>
                </ExpandableSection>
              )}
              {info.skill && (
                <ExpandableSection id="ai-skill" toggleText={t('aip.skill')} isExpanded={rules} onToggle={(_e, v) => setRules(v)}>
                  <Stack hasGutter>
                    <Content component="p">{t('aip.skill.text')}</Content>
                    <CopyBlock text={info.skill} />
                  </Stack>
                </ExpandableSection>
              )}
            </FormSection>
            <CommandLineCard />
            <FormSection title={t('aip.may')} titleElement="h3"><List>{[1, 2, 3, 4].map((n) => <ListItem key={n}>{t(`aip.may.${n}`)}</ListItem>)}</List></FormSection>
            <FormSection title={t('aip.not')} titleElement="h3">
              <List>{[1, 2, 3].map((n) => <ListItem key={n}>{t(`aip.not.${n}`)}</ListItem>)}</List>
              <Alert isInline variant="warning" id="ai-commands" title={t('aip.commands')} />
              <Content component="p">{t('aip.privacy')}</Content>
            </FormSection>
            {info.calls.length > 0 && <ExpandableSection toggleText={t('ai.calls')} isExpanded={calls} onToggle={(_e, v) => setCalls(v)}><Calls state={info} /></ExpandableSection>}
          </Form>
        </StackItem>
      )}
      <StackItem><Button variant="link" isInline component="a" href={`${DOCS}${lang === 'en' ? '' : 'zh-CN/'}ai-assistant.md`} target="_blank">{t('aip.docs')}</Button></StackItem>
    </Stack>
  );
}
