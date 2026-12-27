// Updates of the app: the check, the new version and its installation, kept in one place (useUpdates, in App.tsx) so that
// a download goes on while another page is in front. Settings, Updates shows all of it; Settings, About its one line and
// the same button. Nothing is downloaded before that button is pressed (main/updater.ts).
import { useCallback, useEffect, useState } from 'react';
import {
  ActionList, ActionListGroup, ActionListItem, Alert, Button, Card, CardBody, CardTitle, CodeBlock, CodeBlockCode, Content, DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm,
  ExpandableSection, Flex, FlexItem, Form, FormGroup, List, ListItem, Progress, ProgressMeasureLocation, Spinner, Stack, Switch,
} from '@patternfly/react-core';
import type { Channel } from '../shared/channel';
import { formatBytes } from '../shared/format';
import type { T } from '../shared/i18n';
import type { AppSettings, Releases } from '../shared/ipc';
import { APT_COMMAND, offerNews, type UpdateCheck, type UpdateOffer, type UpdateResult } from '../shared/update';
import { api, BUILD, ChannelPicker, CopyBlock } from './common';
import { ExternalLink } from './external';
import { Help } from './help';
import { useI18n } from './i18n';

export function useUpdates() {
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [checking, setChecking] = useState(false);
  /** When the last check was made; 0: never, null: not known yet. */
  const [last, setLast] = useState<number | null>(null);
  /** That check is recent, and the next one comes by itself: finding nothing then still says something. */
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ bytes: number; total: number } | null>(null);
  const [stage, setStage] = useState('download');
  const [log, setLog] = useState('');
  const [result, setResult] = useState<UpdateResult | null>(null);

  const look = useCallback(async (force: boolean) => {
    const r = await api.checkUpdate(force);
    if (r?.state === 'newer') setOffer(r.offer);
    // Asked for, and nothing newer in this tier: an earlier offer was of another one.
    else if (force && r?.state === 'current') setOffer(null);
    const s = await api.getSettings(), known = s?.lastUpdateCheck ?? 0;
    setFresh(!!s?.updateCheck && Date.now() - known < 48 * 60 * 60 * 1000);
    setLast(force && r && r.state !== 'error' ? Math.max(known, Date.now()) : known);
    return r;
  }, []);
  useEffect(() => {
    const again = () => { look(false).catch(() => {}); };
    again();
    const timer = setInterval(again, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [look]);
  useEffect(() => { setResult(null); setProgress(null); setLog(''); }, [offer?.version]);

  const checkNow = async () => {
    setChecking(true);
    try { setCheck(await look(true)); } catch (e) { setCheck({ state: 'error', message: (e as Error).message }); } finally { setChecking(false); }
  };
  const start = async () => {
    if (!offer || busy) return;
    setBusy(true); setResult(null); setLog('');
    setStage(offer.kind === 'brew' ? 'brew-update' : 'download');
    setProgress({ bytes: 0, total: offer.asset?.size ?? 0 });
    const offs = [api.onUpdateProgress?.(setProgress), api.onUpdateStage?.(setStage), api.onUpdateLog?.((x) => setLog((cur) => (cur + x).slice(-20000)))];
    try { setResult(await api.installUpdate!()); } catch (e) { setResult({ ok: false, reason: (e as Error).message }); } finally { offs.forEach((off) => off?.()); setBusy(false); }
  };
  return { offer, check, checking, last, fresh, busy, progress, stage, log, result, checkNow, start };
}
export type Updates = ReturnType<typeof useUpdates>;

export const versionWords = (o: UpdateOffer): string => `${o.version}${o.beta ? ' (beta)' : ''}`;

/** What pressing the button will do, by how this copy was installed. Shown before anything is downloaded. */
function updatePlan(o: UpdateOffer, t: T): string {
  const file = o.asset ? `${o.asset.name} (${formatBytes(o.asset.size)})` : '';
  switch (o.kind) {
    case 'brew': return t('update.plan.brew');
    case 'dmg': return t('update.plan.dmg', { file });
    case 'windows': return t('update.plan.windows', { file });
    case 'appimage': return t('update.plan.appimage', { file });
    case 'deb': case 'rpm': return t('update.plan.pkg', { file });
    default: return '';
  }
}

const shortPlan = (o: UpdateOffer, t: T): string => t(o.kind === 'brew' ? 'update.short.brew' : o.kind === 'windows' ? 'update.short.windows' : 'update.short', { size: formatBytes(o.asset?.size ?? 0) });

/** The state in one sentence. */
export function UpdateState({ u }: { u: Updates }) {
  const { t } = useI18n();
  const { offer, check, checking } = u;
  return (
    <span id="update-state" role="status">
      {checking ? t('update.checking') : offer ? t('update.is', { version: versionWords(offer) })
        : check?.state === 'current' ? t(check.beta ? 'update.betaCurrent' : 'update.is.current', { version: check.version })
          : check?.state === 'error' ? t('update.unknown') : t(u.fresh ? 'update.is.current' : 'update.never')}
    </span>
  );
}

/** The new version: what will happen, the button, the download, how it ended. `beside`: a button that stands with it. */
export function UpdateAction({ u, writing, beside }: { u: Updates; /** The board is being written. */ writing: boolean; beside?: React.ReactNode }) {
  const { t, msg } = useI18n();
  const { offer, busy, progress, stage, log, result, start } = u;
  const [how, setHow] = useState(false);
  if (!offer) return beside ? <div>{beside}</div> : null;
  const brew = offer.kind === 'brew', apt = offer.kind === 'apt';
  const canInstall = !!api.installUpdate && !apt && (brew || (!!offer.asset && offer.kind !== 'none'));
  // Once the app itself is being replaced there is no stopping half way.
  const canCancel = stage === 'download' || stage === 'brew-update';
  return (
    <Stack hasGutter id="update-action">
      {!canInstall && <Content component="p">{t(brew ? 'update.brewManual' : apt ? 'update.apt' : 'update.cannot', { version: offer.version })}</Content>}
      {!canInstall && (brew || apt) && <CopyBlock text={brew ? 'brew upgrade --cask maskrom-studio' : APT_COMMAND} />}
      {canInstall && !busy && !result && <Content component="p">{writing ? t('update.writing') : shortPlan(offer, t)}</Content>}
      {busy && stage === 'download' && progress && (
        <Progress id="update-progress" title={t('update.downloading', { name: offer.asset?.name ?? '' })} measureLocation={ProgressMeasureLocation.top}
          value={progress.total ? Math.min(100, Math.floor(progress.bytes * 100 / progress.total)) : 0}
          label={t('run.of', { done: formatBytes(progress.bytes), total: formatBytes(progress.total) })} />
      )}
      {busy && stage !== 'download' && (
        <Flex spaceItems={{ default: 'spaceItemsMd' }} alignItems={{ default: 'alignItemsCenter' }} flexWrap={{ default: 'nowrap' }}>
          <FlexItem flex={{ default: 'flexNone' }}><Spinner size="md" aria-label={t('working')} /></FlexItem>
          <FlexItem>{t('update.working')}</FlexItem>
        </Flex>
      )}
      {result && <Alert isInline variant={result.ok ? 'success' : /^Cancelled\./.test(result.reason) ? 'info' : 'danger'} id="update-result" title={msg(result.ok ? result.message : result.reason)} />}
      {result && !result.ok && result.command && <CopyBlock text={result.command} />}
      {log && <ExpandableSection toggleText={t('update.output')} className="log"><CodeBlock><CodeBlockCode>{log}</CodeBlockCode></CodeBlock></ExpandableSection>}
      <ActionList>
        <ActionListGroup>
          {canInstall && !busy && !result && <ActionListItem><Button id="update-go" variant="primary" isDisabled={writing} onClick={() => { void start(); }}>{t('update.go', { version: offer.version })}</Button></ActionListItem>}
          {busy && canCancel && <ActionListItem><Button id="update-cancel" variant="secondary" onClick={() => { void api.cancelUpdate?.(); }}>{t('cancel')}</Button></ActionListItem>}
          {result?.ok && result.restart && <ActionListItem><Button id="update-restart" variant="primary" isDisabled={writing} onClick={() => { void api.restartApp?.(); }}>{t('update.restart')}</Button></ActionListItem>}
          {result && !result.ok && canInstall && <ActionListItem><Button id="update-again" variant="primary" isDisabled={writing} onClick={() => { void start(); }}>{t('update.retry')}</Button></ActionListItem>}
          {!busy && beside && <ActionListItem>{beside}</ActionListItem>}
        </ActionListGroup>
      </ActionList>
      {canInstall && !busy && !result && <ExpandableSection id="update-how" toggleText={t('update.how')} isExpanded={how} onToggle={(_e, v) => setHow(v)}>{updatePlan(offer, t)}</ExpandableSection>}
    </Stack>
  );
}

const Row = ({ term, children }: { term: string; children: React.ReactNode }) => (
  <DescriptionListGroup><DescriptionListTerm>{term}</DescriptionListTerm><DescriptionListDescription>{children}</DescriptionListDescription></DescriptionListGroup>
);
export const Fact = Row;

/** This copy's version, commit and date. */
export const versionLine = (t: T): string => t('about.version.value', { version: api.version, commit: BUILD.commit, date: BUILD.date });

export function UpdatesPage({ u, writing, s, set, simple, releases, lists, onFirmwareChannel }: {
  u: Updates; writing: boolean; s: AppSettings; set: (patch: Partial<AppSettings>) => Promise<unknown>;
  /** Simple mode always uses the stable releases (App.tsx). */
  simple: boolean;
  releases: Releases | null; lists: { loading: boolean; load: (force: boolean) => Promise<void> };
  /** The firmware tier changed: the releases are read again. */
  onFirmwareChannel: () => void;
}) {
  const { t, lang, msg } = useI18n();
  const { offer, check, checking, last } = u;
  const news = offer && offerNews(offer, lang);
  const others = [...new Map(Object.values(releases?.boardUefi ?? {}).map((b) => [b.project, b.tag]))];
  return (
    <Stack hasGutter id="updates-page">
      <Card>
        <CardTitle component="h3">{t('app.name')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <DescriptionList isHorizontal>
              <Row term={t('update.installed')}>{versionLine(t)}</Row>
              <Row term={t('update.state')}><UpdateState u={u} /></Row>
              <Row term={t('update.last')}><span id="update-last">{last ? new Date(last).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) : t('update.last.never')}</span></Row>
            </DescriptionList>
            {check?.state === 'error' && <Alert isInline variant="danger" id="update-error" title={t('update.failed')}>{msg(check.message)}</Alert>}
            <UpdateAction u={u} writing={writing} beside={<Button id="check-now" variant="secondary" onClick={() => { void u.checkNow(); }} isLoading={checking} isDisabled={checking}>{t('update.check')}</Button>} />
          </Stack>
        </CardBody>
      </Card>
      {offer && (
        <Card id="update-offer">
          <CardTitle component="h3">{t('update.new', { version: versionWords(offer) })}</CardTitle>
          <CardBody>
            <Stack hasGutter>
              {news?.changes.length ? <List>{news.changes.map((x) => <ListItem key={x}>{x}</ListItem>)}</List> : news?.notes && <Content component="p">{news.notes}</Content>}
              <div><ExternalLink href={offer.url}>{t('update.notes')}</ExternalLink></div>
            </Stack>
          </CardBody>
        </Card>
      )}
      <Card>
        <CardTitle component="h3">{t('update.checks')}</CardTitle>
        <CardBody>
          <Form isHorizontal onSubmit={(e) => e.preventDefault()}>
            <FormGroup fieldId="set-update" label={t('settings.updateCheck.label')} hasNoPaddingTop>
              <Switch id="set-update" label={t('settings.updateCheck')} isChecked={s.updateCheck} onChange={(_e, v) => { void set({ updateCheck: v }); }} />
            </FormGroup>
            <FormGroup fieldId="app-channel" label={t('settings.tier')} labelHelp={<Help id="tier" />} role="group">
              <ChannelPicker id="app-channel" label={t('settings.tier')} value={s.appChannel} isDisabled={u.busy} onChange={(c: Channel) => { void set({ appChannel: c }).then(u.checkNow); }} />
            </FormGroup>
          </Form>
        </CardBody>
      </Card>
      <Card>
        <CardTitle component="h3">{t('settings.fwChannel')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t('update.lists')}</Content>
            <DescriptionList isHorizontal id="update-lists">
              <Row term={t('update.lists.firmware')}>{releases?.firmware ? `edk2-rk3576 ${releases.firmware.tier?.label ?? releases.firmware.tag}` : t(lists.loading ? 'update.lists.reading' : 'update.lists.none')}</Row>
              {others.map(([project, tag]) => <Row key={project} term={t('update.lists.other')}>{`${project} ${tag}`}</Row>)}
              <Row term={t('update.lists.winpe')}>{releases?.winpe ? `woa-rockchip ${releases.winpe.tier?.label ?? releases.winpe.tag}` : t(lists.loading ? 'update.lists.reading' : 'update.lists.none')}</Row>
            </DescriptionList>
            {!simple && (
              <Form isHorizontal onSubmit={(e) => e.preventDefault()}>
                <FormGroup fieldId="fw-channel" label={t('settings.tier')} labelHelp={<Help id="tier" />} role="group">
                  <ChannelPicker id="fw-channel" label={t('settings.tier')} value={s.firmwareChannel} help={t('settings.fwChannel.help')} isDisabled={writing}
                    onChange={(c: Channel) => { void set({ firmwareChannel: c }).then(onFirmwareChannel); }} />
                </FormGroup>
              </Form>
            )}
            <div><Button id="lists-refresh" variant="secondary" isLoading={lists.loading} isDisabled={lists.loading || writing} onClick={() => { void lists.load(true); }}>{t('refresh')}</Button></div>
          </Stack>
        </CardBody>
      </Card>
    </Stack>
  );
}
