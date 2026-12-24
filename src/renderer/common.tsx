// Pieces of the page that came from Roxora Imager's App.tsx unchanged but
// for the names: the shell, step layout, copy blocks and the driver note. Offer changes here back to Roxora Imager.
import { useContext, useEffect, useState } from 'react';
import { Alert, Button, ClipboardCopy, CodeBlock, CodeBlockAction, CodeBlockCode, Content, Dropdown, DropdownItem, DropdownList, FormHelperText, HelperText, HelperTextItem, Masthead, Menu, MenuContent, MenuItem, MenuList, MastheadBrand, MastheadContent, MastheadLogo, MastheadMain, Modal, ModalBody, ModalFooter, MenuToggle, ModalHeader, Page, Select, SelectList, SelectOption, Stack, StackItem, Title, ToggleGroup, ToggleGroupItem, Toolbar, ToolbarContent, ToolbarGroup, ToolbarItem } from '@patternfly/react-core';
import { CogIcon } from '@patternfly/react-icons/dist/esm/icons/cog-icon';
import { GlobeIcon } from '@patternfly/react-icons/dist/esm/icons/globe-icon';
import { QuestionCircleIcon } from '@patternfly/react-icons/dist/esm/icons/question-circle-icon';
import { SlidersHIcon } from '@patternfly/react-icons/dist/esm/icons/sliders-h-icon';
import type { ImagerApi } from '../shared/ipc';
import { CHANNELS, type Channel } from '../shared/channel';
import { AssistantPageContext, Para, SerialPageContext, withHelp } from './help';
import { ExternalItem, ExternalLink } from './external';
import { useI18n } from './i18n';
import { Leaving, useEnter } from './motion';
import { between, LANG_NAMES, LANGS } from '../shared/i18n';

declare global {
  interface Window { imager: ImagerApi }
}
export const api = window.imager;

/*
 * The page shell, laid out as Fedora's installer (anaconda-webui) does it:
 * a masthead, then one wizard that fills the rest of the window, its step
 * nav running the full height and its footer pinned to the bottom.
 */
export function Shell({ children, onSettings, onHome, middle, mode, onMode, onAbout, onRepair }: {
  /** The mark leads to the first step. */
  onHome: () => void;
  /** Between the mark and the menus. */
  middle?: React.ReactNode;
  children: React.ReactNode; onSettings: () => void; onAbout: () => void;
  /** "Repair Windows on the board"; null while something else runs. */
  onRepair?: (() => void) | null;
  /** Simple or Advanced, shown at md and wider; narrower, Settings has it. */
  mode?: UiMode | null; onMode?: (m: UiMode) => void;
}) {
  const { t, lang } = useI18n();
  const [langOpen, setLangOpen] = useState(false);
  const masthead = (
    <Masthead display={{ default: 'inline' }}>
      <MastheadMain>
        <MastheadBrand>
          <MastheadLogo component="button" type="button" id="home" className="brand" title={t('home.go')} aria-label={`Maskrom Studio, ${t('home.go')}`} onClick={onHome}>
            <img src="resources/woa-mark.svg" alt="" className="brand-mark" />
            <span className="brand-name">Maskrom Studio</span>
          </MastheadLogo>
        </MastheadBrand>
      </MastheadMain>
      <MastheadContent>
        <Toolbar isFullHeight isStatic>
          <ToolbarContent>
            {middle && <ToolbarItem className="bar-middle">{middle}</ToolbarItem>}
            <ToolbarGroup align={{ default: 'alignEnd' }}>
              {mode && onMode && (
                <ToolbarItem visibility={{ default: 'hidden', md: 'visible' }}>
                  <ModeMenu mode={mode} onMode={onMode} />
                </ToolbarItem>
              )}
              <ToolbarItem>
                <Button variant="plain" className="bar-button" icon={<GlobeIcon />} aria-label={t('lang.dialog')} title={t('lang.dialog')}
                  onClick={() => setLangOpen(true)}>
                  <span lang={lang}>{LANG_NAMES[lang]}</span>
                </Button>
              </ToolbarItem>
              <ToolbarItem><HelpMenu onAbout={onAbout} onRepair={onRepair ?? null} /></ToolbarItem>
              <ToolbarItem>
                <Button variant="plain" className="bar-button" icon={<CogIcon />} title={t('settings')} onClick={onSettings}>{t('settings')}</Button>
              </ToolbarItem>
            </ToolbarGroup>
          </ToolbarContent>
        </Toolbar>
      </MastheadContent>
    </Masthead>
  );
  return (
    <Page masthead={masthead} isContentFilled>
      {children}
      <Leaving>{langOpen && <LangModal onClose={() => setLangOpen(false)} />}</Leaving>
    </Page>
  );
}

const docsUrl = (lang: string) => `https://github.com/gahingwoo/maskrom-studio/blob/main/docs/${lang === 'en' ? '' : 'zh-CN/'}`;

/** The Help menu, as Cockpit has it in its masthead: the assistant's page, the guide, a report, About. */
function HelpMenu({ onAbout, onRepair }: { onAbout: () => void; onRepair: (() => void) | null }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const assistant = useContext(AssistantPageContext);
  const serial = useContext(SerialPageContext);
  const docs = docsUrl(lang);
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen} onSelect={() => setOpen(false)} popperProps={{ position: 'end' }}
      toggle={(ref) => <MenuToggle ref={ref} id="help-toggle" className="bar-button" title={t('menu.help')} variant="plainText" icon={<QuestionCircleIcon />} isExpanded={open} onClick={() => setOpen(!open)}>{t('menu.help')}</MenuToggle>}>
      <DropdownList>
        {assistant && <DropdownItem id="help-assistant" onClick={assistant}>{t('menu.help.ai')}</DropdownItem>}
        {serial && <DropdownItem id="help-serial" onClick={serial}>{t('serial.title')}</DropdownItem>}
        <ExternalItem id="help-guide" href={`${docs}use.md`}>{t('menu.help.guide')}</ExternalItem>
        <ExternalItem id="help-no-start" href={`${docs}no-start.md`}>{t('menu.help.noStart')}</ExternalItem>
        <ExternalItem id="help-trouble" href={`${docs}troubleshooting.md`}>{t('menu.help.trouble')}</ExternalItem>
        {onRepair && <DropdownItem id="help-repair" onClick={onRepair}>{t('menu.help.repair')}</DropdownItem>}
        <ExternalItem id="help-report" facts={() => ({ mode: 'about' })}>{t('report.open')}</ExternalItem>
        <DropdownItem id="help-about" onClick={onAbout}>{t('about.open')}</DropdownItem>
      </DropdownList>
    </Dropdown>
  );
}

/*
 * The language dialog, as Cockpit's "Display language" (shell-modals.jsx):
 * a small modal with a plain menu of the languages, each in its own
 * language, the current one selected, and Select / Cancel.
 */
function LangModal({ isOpen = true, onClose }: { isOpen?: boolean; onClose: () => void }) {
  const { t, lang, setLang } = useI18n();
  const [picked, setPicked] = useState(lang);
  const apply = () => { if (picked !== lang) setLang(picked); onClose(); };
  return (
    <Modal isOpen={isOpen} variant="small" onClose={onClose} aria-labelledby="lang-dialog-title" id="lang-dialog">
      <ModalHeader title={t('lang.dialog')} labelId="lang-dialog-title" />
      <ModalBody>
        <Menu isPlain isScrollable activeItemId={picked} selected={picked}
          onSelect={(_e, id) => setPicked(id as typeof lang)}>
          <MenuContent>
            <MenuList>
              {LANGS.map((l) => (
                <MenuItem key={l} itemId={l} isSelected={picked === l} lang={l}>{LANG_NAMES[l]}</MenuItem>
              ))}
            </MenuList>
          </MenuContent>
        </Menu>
      </ModalBody>
      <ModalFooter>
        <Button variant="link" onClick={onClose}>{t('cancel')}</Button>
        <Button variant="primary" onClick={apply}>{t('lang.select')}</Button>
      </ModalFooter>
    </Modal>
  );
}

/** One wizard step's content: title, optional lead, notices, then the step itself. */
export function StepPage({ title, lead, notices, children }: {
  title: string; lead?: React.ReactNode; notices?: React.ReactNode; children?: React.ReactNode;
}) {
  const box = useEnter<HTMLDivElement>();
  return (
    <Stack hasGutter className="step" ref={box}>
      <StackItem>
        <Title headingLevel="h2">{title}</Title>
        {lead && <Para className="step-lead">{lead}</Para>}
      </StackItem>
      {notices}
      {children}
    </Stack>
  );
}

/** In place of the MaskROM steps on a computer that cannot use them (shared/maskrom-host.ts). */
export function MaskromOffNote({ note, reason, board, web }: { note: string; reason?: string; board: string; web: boolean }) {
  const { t } = useI18n();
  return (
    <Alert isInline variant="warning" className="maskrom-off" title={maskromOffText(t, board, note)}>
      {reason && api.rockusb && <p className="maskrom-reason">{reason}</p>}
      {web && <p>{t('maskrom.off.web')}</p>}
      <p>{t('maskrom.off.text')}</p>
    </Alert>
  );
}

/** Why a job is off on this computer: this board on Windows, or Windows on Arm altogether. */
export const maskromOffText = (t: (k: string, v?: Record<string, string>) => string, board: string, note: string): string => (api.rockusb || note === 'maskrom.off.card' ? t(note, { board }) : t('maskrom.off.arm'));

/** Windows, test mode only: says that this way is a test. */
export function RockusbTestNote() {
  const { t } = useI18n();
  return api.rockusb?.test ? <Alert isInline variant="info" className="maskrom-test" title={t('maskrom.test')}>{t('maskrom.test.text')}</Alert> : null;
}

/** Linux: installed as a package, which has the USB rule, or run as an AppImage; null when it cannot be told (a build from source). */
function useLinuxKind(): 'package' | 'appimage' | null {
  const [kind, setKind] = useState<'package' | 'appimage' | null>(null);
  useEffect(() => {
    if (api.platform !== 'linux') return;
    // What an assistant would start is this copy of the app: packages install to /opt (packaging/nfpm.yaml).
    api.ai?.state().then(({ launcher }) => setKind(launcher.command.startsWith('/opt/maskrom-studio/') ? 'package' : /\.AppImage$/i.test(launcher.command) ? 'appimage' : null)).catch(() => {});
  }, []);
  return kind;
}

/** What this computer needs before it can use a board over USB. */
export function DriversNote() {
  const { t, lang } = useI18n();
  const kind = useLinuxKind();
  if (api.platform === 'linux' && kind === 'package') return <Content component="p">{t('drivers.linux.package')}</Content>;
  if (api.platform === 'linux') {
    return (
      <>
        <Para>{withHelp(t(kind === 'appimage' ? 'drivers.linux.appimage' : 'drivers.linux'), 'usbDriver')}</Para>
        <CopyBlock text={'echo \'SUBSYSTEM=="usb", ATTR{idVendor}=="2207", TAG+="uaccess"\' | sudo tee /etc/udev/rules.d/70-maskrom-studio.rules\nsudo udevadm control --reload-rules && sudo udevadm trigger'} />
      </>
    );
  }
  return (
    <Para>{withHelp(t('drivers.note'), 'usbDriver')}
      {api.platform === 'win32' && <>{between(t('drivers.note'))}<ExternalLink id="driver-how" href={`${docsUrl(lang)}install.md#windows`}>{t('drivers.get')}</ExternalLink></>}
    </Para>
  );
}

/** Copy text: through the main process in the desktop app (the page has no clipboard permission), else the browser's clipboard. */
export function copyText(text: string): void {
  if (api.copyText) api.copyText(text).catch(() => {});
  else navigator.clipboard?.writeText(text).catch(() => {});
}

/**
 * Commands in a code block with a Copy button. The button itself says
 * "Copied" for a moment: feedback that does not depend on a tooltip.
 */
export function CopyBlock({ text }: { text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  const actions = (
    <CodeBlockAction>
      <Button variant="link" className="copy-button" aria-live="polite" onClick={() => { copyText(text); setCopied(true); }}>
        {copied ? t('copied') : t('copy')}
      </Button>
    </CodeBlockAction>
  );
  // One line: PatternFly's clipboard copy, the text and the button beside it. Several: a code block with the button above.
  if (!text.includes('\n')) return <ClipboardCopy variant="inline-compact" isBlock isCode hoverTip={t('copy')} clickTip={t('copied')} onCopy={(_e, x) => copyText(String(x))}>{text}</ClipboardCopy>;
  return <CodeBlock actions={actions}><CodeBlockCode>{text}</CodeBlockCode></CodeBlock>;
}

declare const __BUILD_COMMIT__: string;
declare const __BUILD_DATE__: string;
declare const __PATTERNFLY_VERSION__: string;
/** This build, for Settings, About. */
export const BUILD = {
  commit: typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'unknown',
  date: typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '',
  patternfly: typeof __PATTERNFLY_VERSION__ === 'string' ? __PATTERNFLY_VERSION__ : '',
};

/** Stable / Prerelease / CI, with what the chosen one means as the group's helper text. */
export function ChannelPicker({ id, label, value, help, isDisabled = false, onChange }: { id: string; label: string; value: Channel; help?: string; isDisabled?: boolean; onChange: (c: Channel) => void }) {
  const { t } = useI18n();
  const note = value === 'prerelease' ? t('tier.prerelease.desc') : value === 'ci' ? t('tier.ci.desc') : help;
  return (
    <>
      <ToggleGroup aria-label={label} id={id}>
        {CHANNELS.map((c) => <ToggleGroupItem key={c} text={t(`tier.${c}`)} isSelected={value === c} isDisabled={isDisabled} onChange={() => onChange(c)} />)}
      </ToggleGroup>
      {note && (
        <FormHelperText><HelperText><HelperTextItem variant={value === 'stable' ? 'default' : 'warning'}>{note}</HelperTextItem></HelperText></FormHelperText>
      )}
    </>
  );
}

export type UiMode = 'simple' | 'advanced';

/**
 * The masthead's mode choice: a plain toggle like the language and Settings buttons next to it, naming
 * the current mode, that opens a select with both modes and what each one shows.
 */
export function ModeMenu({ mode, onMode }: { mode: UiMode; onMode: (m: UiMode) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Select id="mode-menu" isOpen={open} selected={mode} onOpenChange={setOpen} popperProps={{ position: 'end' }}
      onSelect={(_e, v) => { setOpen(false); if (v !== mode) onMode(v as UiMode); }}
      toggle={(ref) => (
        <MenuToggle ref={ref} id="mode-toggle" variant="plainText" icon={<SlidersHIcon />} isExpanded={open} onClick={() => setOpen(!open)}
          aria-label={`${t('mode.label')}: ${t(`mode.${mode}.name`)}`}>
          {t(`mode.${mode}.name`)}
        </MenuToggle>
      )}>
      <SelectList aria-label={t('mode.label')}>
        {(['simple', 'advanced'] as UiMode[]).map((m) => (
          <SelectOption key={m} id={`mode-${m}`} value={m} isSelected={mode === m} description={t(`mode.${m}.help`)}>{t(`mode.${m}.name`)}</SelectOption>
        ))}
      </SelectList>
    </Select>
  );
}

/** Simple | Advanced in Settings: a choice between two modes, so a toggle group, as the theme choice there. */
export function ModeToggle({ mode, onMode, idPrefix = 'mode' }: { mode: UiMode; onMode: (m: UiMode) => void; idPrefix?: string }) {
  const { t } = useI18n();
  return (
    <ToggleGroup aria-label={t('mode.label')}>
      {(['simple', 'advanced'] as UiMode[]).map((m) => (
        <ToggleGroupItem key={m} text={t(`mode.${m}`)} buttonId={`${idPrefix}-${m}`} isSelected={mode === m} onChange={() => { if (mode !== m) onMode(m); }} />
      ))}
    </ToggleGroup>
  );
}
