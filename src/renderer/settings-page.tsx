// Settings: one area in front of the steps or a run, as PatternFly's settings pages are made: the title, vertical tabs
// beside the content (they fold into one line in a narrow window), and cards with a form or a list of facts. Updates, the
// page for an AI assistant and About are tabs of it, and every link to them in the app leads here.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert, Button, Card, CardBody, CardTitle, Checkbox, Content, DescriptionList, Form, FormGroup, FormHelperText, HelperText, HelperTextItem, List, ListItem, Modal, ModalBody, ModalFooter, ModalHeader,
  PageSection, Sidebar, SidebarContent, SidebarPanel, Stack, Switch, Tab, TabContent, Tabs, TabTitleText, Title, ToggleGroup, ToggleGroupItem,
} from '@patternfly/react-core';
import type { CacheInfo } from '../main/cache';
import { formatBytes } from '../shared/format';
import { between, LANG_NAMES, LANGS, sentences } from '../shared/i18n';
import type { AppSettings, Releases } from '../shared/ipc';
import { AssistantPage } from './assistant-page';
import { api, BUILD, ModeToggle, type UiMode } from './common';
import { ExternalLink, ReportLink } from './external';
import { Para } from './help';
import { useI18n } from './i18n';
import { Leaving } from './motion';
import { PageHead } from './page-head';
import type { Theme } from './theme';
import { Fact, UpdateAction, UpdatesPage, UpdateState, versionLine, type Updates } from './updates';

export type SettingsTab = 'general' | 'downloads' | 'ai' | 'updates' | 'about';

export function SettingsPage({ tab, onTab, onBack, theme, setTheme, mode, onMode, writing, updates, releases, lists, onFirmwareChannel, onSimple, onCheckWrites }: {
  tab: SettingsTab; onTab: (tab: SettingsTab) => void; onBack: () => void;
  theme: Theme; setTheme: (t: Theme) => void;
  /** null while the mode cannot be changed. */
  mode: UiMode | null; onMode: (m: UiMode) => void;
  /** A job goes on behind this page. */
  writing: boolean;
  updates: Updates; releases: Releases | null; lists: { loading: boolean; load: (force: boolean) => Promise<void> };
  onFirmwareChannel: () => void;
  onCheckWrites: ((on: boolean) => void) | null;
  /** Switches to Simple mode for an assistant; null while that is not possible. */
  onSimple: (() => void) | null;
}) {
  const { t } = useI18n();
  const [s, setS] = useState<AppSettings | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { api.getSettings().then(setS).catch(() => {}); }, []);
  // PatternFly measures the bar beside the open tab once; folded tabs have no size, so they are measured anew when they unfold.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 48rem)'), again = () => setWidth((n) => n + 1);
    wide.addEventListener('change', again);
    return () => wide.removeEventListener('change', again);
  }, []);
  const set = (patch: Partial<AppSettings>): Promise<unknown> => { setS((cur) => (cur ? { ...cur, ...patch } : cur)); return api.setSettings(patch); };
  const tabs: Array<{ id: SettingsTab; name: string; lead?: string; page: () => ReactNode }> = [
    { id: 'general', name: t('settings.general'), page: () => s && <General {...{ s, set, theme, setTheme, mode, onMode, onCheckWrites }} /> },
    { id: 'downloads', name: t('cache.label'), lead: t('cache.lead'), page: () => <Downloads writing={writing} /> },
    ...(api.ai ? [{ id: 'ai' as const, name: t('ai.settings'), lead: sentences(t('aip.lead'), writing ? t('aip.running') : ''), page: () => <AssistantPage simple={mode === 'simple'} onSimple={onSimple} /> }] : []),
    { id: 'updates', name: t('settings.updates'), page: () => s && <UpdatesPage u={updates} simple={mode === 'simple'} {...{ writing, s, set, releases, lists, onFirmwareChannel }} /> },
    { id: 'about', name: t('settings.about'), page: () => <About updates={updates} writing={writing} /> },
  ];
  // PatternFly starts its bar beside the open tab anew, without a movement, whenever a title is another element than before.
  const titles = useMemo(() => Object.fromEntries(tabs.map((x) => [x.id, <TabTitleText key={x.id}>{x.name}</TabTitleText>])), [t]);
  const now = tabs.find((x) => x.id === tab) ?? tabs[0];
  return (
    <PageSection isFilled isWidthLimited isCenterAligned aria-label={t('settings')} className="settings-page" id="settings-page">
      <PageHead id="settings-back" title={t('settings')} onBack={onBack} />
      <Sidebar hasGutter>
        <SidebarPanel variant="sticky">
          <Tabs key={width} isVertical inset={{ default: 'insetNone' }} expandable={{ default: 'expandable', md: 'nonExpandable' }} isExpanded={open} onToggle={(_e, v) => setOpen(v)} toggleText={now.name}
            id="settings" tabListAriaLabel={t('settings')} activeKey={now.id} onSelect={(_e, k) => { setOpen(false); onTab(k as SettingsTab); }}>
            {tabs.map((x) => <Tab key={x.id} eventKey={x.id} title={titles[x.id]} tabContentId={`settings-panel-${x.id}`} />)}
          </Tabs>
        </SidebarPanel>
        <SidebarContent>
          <TabContent key={now.id} id={`settings-panel-${now.id}`} eventKey={now.id} activeKey={now.id} aria-labelledby={`pf-tab-${now.id}-settings`} className="settings-panel">
            <Stack hasGutter>
              <div className={now.lead ? '' : 'no-lead'}>
                <Title headingLevel="h2" size="xl">{now.name}</Title>
                {now.lead && <Para className="step-lead">{now.lead}</Para>}
              </div>
              {now.page()}
            </Stack>
          </TabContent>
        </SidebarContent>
      </Sidebar>
    </PageSection>
  );
}

function General({ s, set, theme, setTheme, mode, onMode, onCheckWrites }: { /** null: the check cannot be skipped now (shared/features.ts). */ onCheckWrites: ((on: boolean) => void) | null; s: AppSettings; set: (patch: Partial<AppSettings>) => Promise<unknown>; theme: Theme; setTheme: (t: Theme) => void; mode: UiMode | null; onMode: (m: UiMode) => void }) {
  const { t, lang, setLang } = useI18n();
  return (
    <Card>
      <CardBody>
        <Form isHorizontal onSubmit={(e) => e.preventDefault()}>
          <FormGroup fieldId="language" label={t('settings.language')} role="group">
            <ToggleGroup aria-label={t('settings.language')} id="language">
              {LANGS.map((l) => <ToggleGroupItem key={l} text={LANG_NAMES[l]} isSelected={lang === l} onChange={() => setLang(l)} />)}
            </ToggleGroup>
          </FormGroup>
          <FormGroup fieldId="appearance" label={t('settings.theme')} role="group">
            <ToggleGroup aria-label={t('settings.theme')} id="appearance">
              {(['system', 'light', 'dark'] as Theme[]).map((th) => <ToggleGroupItem key={th} text={t(`settings.theme.${th}`)} isSelected={theme === th} onChange={() => setTheme(th)} />)}
            </ToggleGroup>
          </FormGroup>
          {mode && (
            <FormGroup fieldId="ui-mode" label={t('mode.label')} role="group">
              <ModeToggle mode={mode} onMode={onMode} idPrefix="set-mode" />
              <FormHelperText><HelperText><HelperTextItem>{t(`mode.${mode}.help`)}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
          )}
          <FormGroup fieldId="set-reset" label={t('settings.reset.label')} hasNoPaddingTop>
            <Switch id="set-reset" label={t('settings.reset')} isChecked={s.resetAfterMaskrom} onChange={(_e, v) => { void set({ resetAfterMaskrom: v }); }} />
          </FormGroup>
          {onCheckWrites && (
            <FormGroup fieldId="set-check" label={t('settings.check.label')} hasNoPaddingTop>
              <Switch id="set-check" label={t('settings.check')} isChecked={s.checkWrites !== false} onChange={(_e, v) => { void set({ checkWrites: v }); onCheckWrites(v); }} />
              <FormHelperText><HelperText><HelperTextItem>{t('settings.check.help')}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
          )}
        </Form>
      </CardBody>
    </Card>
  );
}

/** What the app keeps on this computer, and the button that deletes it. */
function Downloads({ writing }: { writing: boolean }) {
  const { t, msg } = useI18n();
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const [ask, setAsk] = useState(false);
  const [alsoNv, setAlsoNv] = useState(false);
  const [cleared, setCleared] = useState<{ ok: boolean; text: string } | null>(null);
  const look = () => { api.cacheInfo().then(setCache).catch(() => {}); };
  useEffect(look, []);
  const bytes = cache ? cache.images.bytes + cache.loaders.bytes : 0;
  const clear = async () => {
    const r = await api.clearCache({ nvdata: alsoNv });
    setAsk(false);
    setAlsoNv(false);
    setCleared(r.ok ? { ok: true, text: t('cache.freed', { size: formatBytes(r.freed) }) } : { ok: false, text: msg(r.reason) });
    look();
  };
  const size = (x: { bytes: number; files: number } | undefined) => (x ? t('cache.kind', { size: formatBytes(x.bytes), files: x.files }) : t('cache.looking'));
  return (
    <>
      <Card>
        <CardBody>
          <Stack hasGutter>
            <DescriptionList isHorizontal id="cache-facts">
              <Fact term={t('cache.images')}>{size(cache?.images)}</Fact>
              <Fact term={t('cache.loaders')}>{size(cache?.loaders)}</Fact>
              <Fact term={t('cache.nvdata')}>{size(cache?.nvdata)}</Fact>
              <Fact term={t('cache.folder')}><span className="path">{api.dataDir}</span></Fact>
            </DescriptionList>
            {writing && <Content component="p">{t('cache.writing')}</Content>}
            {cleared && <Alert isInline variant={cleared.ok ? 'success' : 'danger'} title={cleared.text} />}
            <div><Button id="clear-cache" variant="secondary" isDisabled={writing || !cache || (bytes === 0 && cache.nvdata.files === 0)} onClick={() => setAsk(true)}>{t('cache.clear')}</Button></div>
          </Stack>
        </CardBody>
      </Card>
      <Leaving>{ask && cache && (
        <Modal isOpen onClose={() => setAsk(false)} variant="small" aria-labelledby="clear-title">
          <ModalHeader title={t('cache.ask.title')} labelId="clear-title" />
          <ModalBody>
            <Stack hasGutter>
              {bytes > 0 && <Content component="p">{t('cache.ask.text')}</Content>}
              {/* Only what is there: an empty kind is not listed. */}
              {bytes > 0 && (
                <List>
                  {cache.images.files > 0 && <ListItem>{t('cache.ask.images', { size: formatBytes(cache.images.bytes), files: cache.images.files, names: cache.images.names.join(', ') })}</ListItem>}
                  {cache.loaders.files > 0 && <ListItem>{t('cache.ask.loaders', { size: formatBytes(cache.loaders.bytes), files: cache.loaders.files })}</ListItem>}
                </List>
              )}
              <Checkbox id="clear-nvdata" isChecked={alsoNv} onChange={(_e, v) => setAlsoNv(v)} isDisabled={cache.nvdata.files === 0}
                label={t('cache.ask.nvdata', { n: cache.nvdata.files })} description={t('cache.ask.nvdata.desc', { path: cache.nvdata.dir })} />
            </Stack>
          </ModalBody>
          <ModalFooter>
            <Button variant="link" onClick={() => setAsk(false)}>{t('cancel')}</Button>
            <Button variant="danger" onClick={() => { void clear(); }} isDisabled={bytes + (alsoNv ? cache.nvdata.bytes : 0) === 0}>{t('cache.ask.go', { size: formatBytes(bytes + (alsoNv ? cache.nvdata.bytes : 0)) })}</Button>
          </ModalFooter>
        </Modal>
      )}</Leaving>
    </>
  );
}

/** The "Engineered by gahingwoo" badge, as gahingwoo.com's About this site has it. */
function CreditBadge() {
  return (
    <svg className="credit-badge" viewBox="14 0 346 110" role="img" aria-label="Engineered by gahingwoo">
      <g className="credit-badge__mark" transform="translate(14,19) scale(0.257143)">
        <rect x="0" y="0" width="350" height="70" />
        <rect x="70" y="70" width="70" height="70" />
        <rect x="210" y="70" width="70" height="70" />
        <rect x="0" y="210" width="350" height="70" />
      </g>
      <text className="credit-badge__label" x="124" y="48">Engineered by</text>
      <text className="credit-badge__name" x="123" y="88">gahingwoo</text>
    </svg>
  );
}

/** The version and its update, then the facts of this build. Every row has to be true for the build that shows it. */
function About({ updates, writing }: { updates: Updates; writing: boolean }) {
  const { t, lang } = useI18n();
  const link = (href: string, text: string) => <ExternalLink href={href}>{text}</ExternalLink>;
  const blob = `https://github.com/gahingwoo/maskrom-studio/blob/${BUILD.commit}/`;
  const rows: Array<[string, ReactNode]> = [
    [t('about.madeBy'), link('https://gahingwoo.com', 'Ga Hing Woo (Jiaxing Hu)')],
    [t('about.licence'), t('about.licence.value')],
    [t('about.source'), link('https://github.com/gahingwoo/maskrom-studio', 'github.com/gahingwoo/maskrom-studio')],
    [t('report.open'), <ReportLink id="about-report" isInline facts={() => ({ mode: 'about' })}>{t('report.about')}</ReportLink>],
    [t('about.basedOn'), <>{t('about.basedOn.value')}{between(t('about.basedOn.value'))}{link('https://github.com/roxora-os/imager', 'github.com/roxora-os/imager')}</>],
    [t('about.design'), `PatternFly ${BUILD.patternfly}`],
    [t('about.boards'), link(`https://github.com/gahingwoo/maskrom-studio/blob/main/${lang === 'en' ? 'README.md#boards' : 'README.zh-CN.md#开发板'}`, t('about.boards.list'))],
    [t('about.network'), <>{t('about.network.value')}{between(t('about.network.value'))}{link(`${blob}docs/${lang === 'en' ? '' : 'zh-CN/'}network.md`, t('about.network.list'))}</>],
    [t('about.kept'), t('about.kept.value', { path: api.dataDir })],
    [t('about.images'), t('about.images.value')],
    [t('about.pictures'), <>{t('about.pictures.value')}{between(t('about.pictures.value'))}{link(`${blob}resources/desktops/README.md`, t('about.details'))}</>],
  ];
  return (
    <Stack hasGutter id="about-page">
      <Card>
        <CardTitle component="h3">{t('app.name')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <DescriptionList isHorizontal>
              <Fact term={t('about.version')}>{versionLine(t)}</Fact>
              <Fact term={t('update.state')}><UpdateState u={updates} /></Fact>
            </DescriptionList>
            <UpdateAction u={updates} writing={writing} />
          </Stack>
        </CardBody>
      </Card>
      <Card>
        <CardTitle component="h3">{t('about.details')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <DescriptionList isHorizontal id="about-facts">{rows.map(([k, v]) => <Fact key={k} term={k}>{v}</Fact>)}</DescriptionList>
            <Content component="small">{t('about.strapline')}</Content>
            <CreditBadge />
          </Stack>
        </CardBody>
      </Card>
    </Stack>
  );
}
