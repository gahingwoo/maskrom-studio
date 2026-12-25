// The page for an AI assistant: the switch, whether one is connected, and how to set one up: a tab
// of Settings (settings-page.tsx). Opening it starts and installs nothing: the
// switch is the person's, and only a click adds an entry to an assistant's settings (docs/dev/ai-control.md).
import { useEffect, useState } from 'react';
import {
  Alert, AlertActionLink, Button, Card, CardBody, CardTitle, Content, DataList, DataListCell, DataListItem, DataListItemCells, DataListItemRow, ExpandableSection, Form, FormGroup, FormHelperText, Grid,
  HelperText, HelperTextItem, List, ListItem, Stack, Switch,
} from '@patternfly/react-core';
import { skillIn } from '../ai/guide';
import type { ClientEntry } from '../main/ai-clients';
import type { AiInfo } from '../shared/ipc';
import { Calls } from './assistant-guide';
import { CommandLineCard } from './command-line';
import { api, CopyBlock } from './common';
import { ExternalLink } from './external';
import { Para } from './help';
import { useI18n } from './i18n';
import { between } from '../shared/i18n';

const DOCS = 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/';
/** Where each assistant keeps its settings, as its own documentation names the place (main/ai-clients.ts writes them). */
const FILES: Record<string, Array<[string, string]>> = {
  win32: [['Claude Desktop', '%APPDATA%\\Claude\\claude_desktop_config.json'], ['ChatGPT, Codex', '%USERPROFILE%\\.codex\\config.toml'], ['Cursor', '%USERPROFILE%\\.cursor\\mcp.json']],
  darwin: [['Claude Desktop', '~/Library/Application Support/Claude/claude_desktop_config.json'], ['ChatGPT, Codex', '~/.codex/config.toml'], ['Cursor', '~/.cursor/mcp.json']],
  linux: [['Claude Desktop', '~/.config/Claude/claude_desktop_config.json'], ['ChatGPT, Codex', '~/.codex/config.toml'], ['Cursor', '~/.cursor/mcp.json']],
};

export function AssistantPage({ simple, onSimple }: {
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
  const look = () => { api.ai?.clients().then(setClients).catch(() => {}); };
  useEffect(() => {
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
  if (!info) return null;
  return (
    <Stack hasGutter id="assistant-page">
      <Card>
        <CardBody>
          <Form isHorizontal onSubmit={(e) => e.preventDefault()}>
            <FormGroup fieldId="set-ai" label={t('ai.settings.label')} hasNoPaddingTop>
              <Switch id="set-ai" label={t('ai.settings.switch')} isChecked={info.on} onChange={(_e, v) => { void set(v); }} />
              <FormHelperText><HelperText><HelperTextItem variant={error ? 'error' : 'default'}>{error ?? t('ai.settings.help')}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
            <FormGroup label={t('aip.state')} role="group" fieldId="ai-connection" hasNoPaddingTop>
              <div id="ai-state" role="status">{!info.on ? t('aip.state.off') : info.asks ? t('aip.state.asks') : info.clients.length ? t('ai.on', { names }) : t('aip.state.none')}</div>
              {!simple && (
                <Alert isInline isPlain variant="info" id="ai-advanced" title={t('aip.advanced')}
                  {...(onSimple ? { actionLinks: <AlertActionLink onClick={onSimple}>{t('aip.advanced.go')}</AlertActionLink> } : {})} />
              )}
            </FormGroup>
          </Form>
        </CardBody>
      </Card>
      <Card id="ai-clients">
        <CardTitle component="h3">{t('aip.setup')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t(info.on ? 'aip.setup.then' : 'aip.setup.first')}</Content>
            {info.on && <Stack hasGutter id="ai-say"><CopyBlock text={t('aip.say')} /><CopyBlock text={t('aip.say.broken')} /></Stack>}
            <DataList aria-label={t('aip.setup')} gridBreakpoint="md">
              {clients.map((c) => (
                <DataListItem key={c.id} aria-labelledby={`ai-name-${c.id}`}>
                  <DataListItemRow>
                    <DataListItemCells dataListCells={[
                      <DataListCell key="name" width={5}>
                        <strong id={`ai-name-${c.id}`}>{c.name}</strong>
                        <HelperText><HelperTextItem variant={bad(c) ? 'error' : 'default'}>{help(c)}</HelperTextItem></HelperText>
                      </DataListCell>,
                      ...(c.state === 'absent' ? [] : [
                        <DataListCell key="add" isFilled={false} alignRight>
                          <Button id={`ai-add-${c.id}`} variant="secondary" size="sm" isDisabled={!info.on || c.state === 'added' || c.state === 'unreadable'} onClick={() => { void add(c); }}>
                            {t(c.state === 'added' ? 'ai.settings.added' : c.state === 'other' ? 'ai.settings.renew' : 'ai.settings.add', { name: c.name })}</Button>
                        </DataListCell>]),
                    ]} />
                  </DataListItemRow>
                </DataListItem>
              ))}
              {info.launcher.commands.map((c) => (
                <DataListItem key={c.name} aria-labelledby={`ai-command-${c.name.replace(/\W+/g, '-')}`} className="ai-command">
                  <DataListItemRow>
                    <DataListItemCells dataListCells={[
                      <DataListCell key="name">
                        <strong id={`ai-command-${c.name.replace(/\W+/g, '-')}`}>{c.name}</strong>
                        {info.on && <HelperText><HelperTextItem>{t('aip.command', { name: c.name })}</HelperTextItem></HelperText>}
                        {info.on && <CopyBlock text={c.command} />}
                      </DataListCell>,
                    ]} />
                  </DataListItemRow>
                </DataListItem>
              ))}
            </DataList>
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
                  <CopyBlock text={skillIn(info.skill, lang)} />
                </Stack>
              </ExpandableSection>
            )}
          </Stack>
        </CardBody>
      </Card>
      <CommandLineCard />
      <Grid hasGutter md={6}>
        <Card><CardTitle component="h3">{t('aip.may')}</CardTitle><CardBody><List>{[1, 2, 3, 4].map((n) => <ListItem key={n}>{t(`aip.may.${n}`)}</ListItem>)}</List></CardBody></Card>
        <Card><CardTitle component="h3">{t('aip.not')}</CardTitle><CardBody><List>{[1, 2, 3].map((n) => <ListItem key={n}>{t(`aip.not.${n}`)}</ListItem>)}</List></CardBody></Card>
      </Grid>
      <Alert isInline variant="warning" id="ai-commands" title={t('aip.commands')} />
      <Para>{t('aip.privacy')}{between(t('aip.privacy'))}<ExternalLink href={`${DOCS}${lang === 'en' ? '' : 'zh-CN/'}ai-assistant.md`}>{t('aip.docs')}</ExternalLink></Para>
      {info.calls.length > 0 && <ExpandableSection toggleText={t('ai.calls')} isExpanded={calls} onToggle={(_e, v) => setCalls(v)}><Calls state={info} /></ExpandableSection>}
    </Stack>
  );
}
