// The card "Command line" on the page for an AI assistant: is the command "maskrom-studio" there, a button to
// install or remove it, and the first command to copy (main/cli-install.ts does it, only after a click here).
import { useEffect, useState } from 'react';
import { Button, Card, CardBody, CardTitle, Content, HelperText, HelperTextItem, Stack } from '@patternfly/react-core';
import type { CommandLine } from '../shared/ipc';
import { api, CopyBlock } from './common';
import { useI18n } from './i18n';

export function CommandLineCard() {
  const { t } = useI18n();
  const [now, setNow] = useState<CommandLine | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The line for a terminal, when the app itself has not the rights for it. */
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => { api.commandLine?.state().then(setNow).catch(() => {}); }, []);
  // Back from the terminal: is it done?
  useEffect(() => {
    if (!line) return undefined;
    const look = () => { api.commandLine?.state().then((s) => { if (s && now && s.state !== now.state) { setNow(s); setLine(null); } }).catch(() => {}); };
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [line, now]);
  if (!now) return null;
  const on = now.state !== 'off';
  const set = async () => {
    setBusy(true); setError(null); setLine(null);
    try {
      const r = await api.commandLine!.set(!on);
      if (r.now) setNow(r.now);
      if (r.error === 'terminal' && now.terminal) setLine(now.terminal[on ? 'off' : 'on']);
      else setError(r.error ? t('cli.failed', { why: r.error }) : null);
    } catch (e) { setError(t('cli.failed', { why: (e as Error).message })); } finally { setBusy(false); }
  };
  const help = now.stop ? t(`cli.stop.${now.stop}`, { place: now.place ?? '' })
    : now.way === 'portable' || now.way === 'package' || now.way === 'brew' ? t(`cli.${now.way}`)
    : !now.place ? t('cli.machine') : on ? t('cli.remove.help', { place: now.place }) : t(`cli.install.help.${now.way}`, { place: now.place });
  return (
    <Card id="command-line">
      <CardTitle component="h3">{t('cli.title')}</CardTitle>
      <CardBody>
        <Stack hasGutter>
          <Content component="p">{t('cli.lead')}</Content>
          <Content component="p" id="cli-state" role="status">{t(now.way === 'portable' ? 'cli.state.portable' : `cli.state.${now.state}`)}</Content>
          <div>
            <CopyBlock text={now.first} />
            <HelperText><HelperTextItem>{t('cli.first')}</HelperTextItem></HelperText>
          </div>
          <div>
            {now.place && <Button id="cli-set" variant="secondary" isDisabled={busy || !!now.stop} isLoading={busy} onClick={() => { void set(); }}>{t(on ? 'cli.remove' : 'cli.install')}</Button>}
            <HelperText><HelperTextItem id="cli-help" variant={error ? 'error' : 'default'}>{error ?? help}</HelperTextItem></HelperText>
          </div>
          {line && <div id="cli-terminal"><Content component="p">{t('cli.terminal')}</Content><CopyBlock text={line} /></div>}
        </Stack>
      </CardBody>
    </Card>
  );
}
