// The choices a job can also do without: Armbian beside Windows, how Armbian
// starts, what goes into Windows, the disk's layout, the firmware. Each group
// says itself what is shown where only the needed ones are.
import { useMemo } from 'react';
import {
  Alert, AlertActionLink, Button, Checkbox, Content, ExpandableSection, Flex, FlexItem, FormGroup, FormHelperText, FormSection, FormSelect, FormSelectOption, HelperText,
  Radio, Slider, Switch, TextArea, TextInput,
} from '@patternfly/react-core';
import { typedBytes } from '../../job/facts';
import { join, m } from '../../job/say';
import { driverLabel, kindOfImage, layoutRows } from '../../job/summary';
import { formatBytes } from '../../shared/format';
import { defaultDriverRelease, WIN10_REFERENCE, win10Support, type DriverRelease } from '../../shared/driver-releases';
import { imageHasLanguage, keyboardChoices, languageChoices, timeZoneChoices } from '../../shared/windows-intl';
import { distroWords, simpleOffers } from '../../woa/armbian-restore';
import { baseKind, extraKinds } from '../../woa/driver-package';
import { OPENSSH, type Account } from '../../woa/setup-files';
import { simpleHybrid, simpleWindowsTarget } from '../../woa/simple-mode';
import { EHCI_NOINTERLOCKED } from '../../woa/third-party-drivers';
import { anyTrim, NO_TRIM, RECOMMENDED_TRIM, TRIM_KEYS } from '../../woa/trim';
import { GiB, MIN_WINDOWS_CHOSEN } from '../../woa/windows-layout';
import { Help, Para, withHelp } from '../help';
import { useI18n } from '../i18n';
import { Picker } from '../picker';
import { FlashSettingsPicker } from '../uefi-settings-view';
import { DriveChoice } from '../usb-drive';
import { languagesOf, useJobView } from '../use-job';
import { PickFile } from '../pick-file';
import { ArmbianCards, ArmbianFrom, Controls, ImageLine, KernelNote, LocalFacts, LocalNotes, unsigned } from './file';
import { FactList, Hint, Looking, OffHere, type StepProps } from './parts';
import { between, sentences } from '../../shared/i18n';
import { ExternalLink } from '../external';

const GB = (n: number) => `${(n / GiB).toFixed(1)} GB`;
const wholeGB = (n: number) => `${Math.floor(n / GiB)} GB`;

export function OptionsStep({ amount }: StepProps) {
  const { c, j: { facts: f }, change } = useJobView();
  if (c.task === 'windows') return amount === 'basic' ? <><BothShort /><ExtrasShort /></> : (
    <Controls className="setup-form"><Target /><OwnNvme /><FirstStart /><Updates /><Ssh /><FreshFirmware /><BothFull /><Layout /><Drivers /><Tools /><Trim /></Controls>
  );
  if (c.task === 'armbian') return amount === 'basic' ? <ArmbianStarts /> : <Controls><ArmbianStarts />{f.keep && <FreshFirmware />}</Controls>;
  if (c.task === 'usb-drive') return <DriveChoice changes={c.driveChanges} onChanges={(driveChanges) => change({ driveChanges })} />;
  if (amount === 'basic') return null;
  if (c.task === 'upgrade') return <Controls><KeepSettings /><UefiSettings /></Controls>;
  return null;
}

/** On an RK3588 Windows starts from an NVMe drive with our own driver, which may fail: said, not asked. */
export function OwnNvme() {
  const { t } = useI18n();
  const { j: { facts: f } } = useJobView();
  return f.ownNvme ? (
    <Alert isInline variant="warning" id="own-nvme" title={t('nvme.own.title')}>
      {t('nvme.own')}{between(t('nvme.own'))}<ExternalLink id="own-nvme-issues" href={NVME_ISSUES}>{t('nvme.own.issue')}</ExternalLink>
    </Alert>
  ) : null;
}
const NVME_ISSUES = 'https://github.com/gahingwoo/woa-rockchip/issues';

/** Where Windows goes: this page is the last one before the drive or the board is erased. */
function Target() {
  const { t } = useI18n();
  const { c, w, j: { facts: f } } = useJobView(), drive = c.dest === 'emmc' ? null : w.drives.find((x) => x.device === c.disk);
  return (
    <Alert isInline variant="info" id="setup-target" title={t('setup.target', { where: t(`s.where.${c.dest}`) })}>
      {drive ? `${drive.description} (${GB(drive.size)}), ${drive.device}. ` : ''}{t(f.places.length > 1 ? 'setup.target.change' : 'setup.target.erased')}
    </Alert>
  );
}

// --- Armbian beside Windows --------------------------------------------------------
/** Why an image of this computer does not work this way, though another way may do. */
function PartsProblem() {
  const { t } = useI18n();
  const { j: { facts: f } } = useJobView();
  return f.armbianPartsProblem ? <Alert isInline variant="danger" id="armbian-parts" title={t(f.keep ? 'local.parts.keep' : 'local.parts.both')}>{sentences(t(`local.fault.${f.armbianPartsProblem}`), t('local.parts.or'))}</Alert> : null;
}

/** Which system starts by default: chosen by the person, none preselected (decided 2026-11-25). */
function DefaultSystem() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change } = useJobView(), can = !!f.boot?.armbian, sd = f.hybridSd ? '.sd' : '';
  // edk2-rk3588 has its default system on another page of its menu.
  const menu = f.board?.otherUefi ? '.other' : '';
  return (
    <FormGroup role="radiogroup" fieldId="hybrid-default" label={t('hybrid.default')} isRequired isStack>
      <Radio id="hybrid-default-windows" name="hybrid-default" label="Windows" isChecked={c.hybridDefault === 'windows'} onChange={() => change({ hybridDefault: 'windows' })} description={t(`hybrid.default.windows${sd}`)} />
      <Radio id="hybrid-default-armbian" name="hybrid-default" label="Armbian" isChecked={c.hybridDefault === 'armbian'} isDisabled={!can} onChange={() => change({ hybridDefault: 'armbian' })}
        description={t(f.keepUnknown ? 'list.wait' : can ? `hybrid.default.armbian.on${sd}` : 'hybrid.default.armbian')} />
      <Hint variant={c.hybridDefault ? 'default' : 'warning'}>{t(!c.hybridDefault ? 'why.hybrid.default' : f.boot ? `hybrid.default.help${menu}` : f.keepUnknown ? 'list.wait' : `hybrid.default.help.none${menu}`)}</Hint>
    </FormGroup>
  );
}

/** Armbian's share of a shared eMMC. */
function ArmbianSize() {
  const { t } = useI18n();
  const { j: { facts: f }, c, change } = useJobView(), { armbianMin: min, armbianMax: max, armbianBytes: n } = f;
  if (!f.hybridEmmc) return null;
  const small = `${(min / GiB).toFixed(0)} GB`;
  const wrong = !f.armbianSizeWrong ? null : Number.isNaN(n) ? t('layout.number') : n < min ? t('hybrid.size.small', { min: small }) : t('hybrid.size.large', { max: `${(max! / GiB).toFixed(0)} GB` });
  // Untouched, the field shows what the image needs when that is more.
  const shown = Number.isNaN(n) || typedBytes(c.armbianGb) === n ? c.armbianGb : String(n / GiB);
  return (
    <FormGroup label={t('hybrid.size')} fieldId="hybrid-size" isRequired>
      {max !== null && max > min && (
        <>
          <Slider id="hybrid-slider" value={Number.isNaN(n) ? min / GiB : n / GiB} min={Math.floor(min / GiB)} max={Math.floor(max / GiB)} step={1} showBoundaries={false} onChange={(_e, v) => change({ armbianGb: String(Math.round(v)) })} aria-label={t('hybrid.size')} />
          {/* Our own end labels: the slider's boundary labels were clipped to their first digit. */}
          <Flex id="hybrid-slider-ends" justifyContent={{ default: 'justifyContentSpaceBetween' }} className="muted"><FlexItem>{wholeGB(min)}</FlexItem><FlexItem>{wholeGB(max)}</FlexItem></Flex>
        </>
      )}
      <TextInput id="hybrid-size" value={shown} onChange={(_e, v) => change({ armbianGb: v })} type="text" inputMode="decimal" validated={wrong ? 'error' : 'default'} />
      <Hint variant={wrong ? 'error' : 'default'}>{wrong ?? t('hybrid.size.help', { min: small, max: max === null ? '?' : wholeGB(max) })}</Hint>
    </FormGroup>
  );
}

function BothShort() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change, say } = useJobView(), b = f.board!;
  if (!f.hybridPossible && !f.hybridNoFirmware) return null;
  const both = (yes: boolean) => {
    const dest = simpleWindowsTarget(b, yes) ?? 'emmc';
    change({ withArmbian: yes, ...(dest !== c.dest ? { dest, disk: null } : {}), ...(yes ? { sdDrive: null, hybridDefault: null } : {}) });
  };
  const x = f.hybridImage;
  return (
    <>
      <FormGroup role="radiogroup" fieldId="s-systems" label={t('s.systems.label')} labelHelp={<Help id="dualBoot" />} isStack>
        <Radio id="s-systems-windows" name="s-systems" label={t('s.systems.windows')} isChecked={!c.withArmbian} onChange={() => both(false)} />
        <Radio id="s-systems-both" name="s-systems" label={t('s.systems.both')} isChecked={f.hybrid} isDisabled={!f.hybridPossible} onChange={() => both(true)}
          description={say({ spaced: m(f.onCard ? 's.systems.both.sd' : 's.systems.both.emmc', { board: b.name, where: m(`where.${simpleWindowsTarget(b, c.withArmbian && simpleHybrid(b)) ?? 'emmc'}`) }) })} />
        {f.hybridNoFirmware && <Hint id="s-hybrid-no-firmware">{t('hybrid.noFirmware', { board: b.name, ...f.hybridNoFirmware })}</Hint>}
      </FormGroup>
      <OffHere beside="both" />
      {f.hybrid && (
        <FormGroup fieldId="s-hybrid" role="radiogroup" label={t('s.armbian.label')}>
          <ArmbianCards chosen={c.hybridImage} onChoose={(id) => change({ hybridImage: id })} />
          <FormHelperText><HelperText><ImageLine there={x ? (f.hybridEmmc ? t('s.hybrid.emmc', { armbian: GB(f.armbianBytes) }) : t('hybrid.sd.size', { need: x.minBytes ? formatBytes(x.minBytes) : '?' })) : null} /></HelperText></FormHelperText>
          {x?.local && <Content component="p">{t('local.info', { file: x.file, need: formatBytes(x.minBytes!) })}</Content>}
          <LocalNotes x={x} />
          <PartsProblem />
          {f.onCard && <Hint>{t('s.hybrid.check', { board: b.name })}</Hint>}
          <ArmbianSize />
          <DefaultSystem />
        </FormGroup>
      )}
    </>
  );
}

function BothFull() {
  const { t } = useI18n();
  const { c, w: { offers }, j: { facts: f }, change, say, armbian } = useJobView(), b = f.board!, x = f.hybridImage, time = f.boot?.timeout;
  if (!f.hybridPossible) return null;
  const best = simpleOffers(offers).recommended;
  const where = m(`where.${c.dest}`), board = { board: b.name }, late = f.pickerTimeout === null;
  return (
    <FormSection title={withHelp(t('hybrid.title'), 'dualBoot')} titleElement="h3">
      <Checkbox id="hybrid-on" label={t(f.onCard ? 'hybrid.on.sd' : 'hybrid.on')} isChecked={c.withArmbian}
        description={f.kind === 'windows-and-sd' ? say({ spaced: m('hybrid.wsd.on.desc', { where }) }) : t(f.onCard ? 'hybrid.on.sd.desc' : 'hybrid.on.desc')}
        onChange={(_e, v) => change({ withArmbian: v, ...(v ? { hybridImage: null, sdDrive: null, hybridDefault: null } : {}) })} />
      <OffHere beside="both" />
      {/* What the firmware must have, said before anything is chosen; the app checks it over MaskROM. */}
      {f.onCard && (
        <Alert isInline variant="warning" id="hybrid-firmware" title={t('hybrid.sd.fw.title')}>
          <Content component="p">{t(f.kind === 'nvme-and-sd' ? 'hybrid.sd.fw.text' : 'hybrid.wsd.fw.text', board)}</Content>
          <Content component="p">{f.kind === 'nvme-and-sd' ? t('hybrid.sd.flow', board) : say({ spaced: m('hybrid.wsd.flow', { board: b.name, where }) })}</Content>
        </Alert>
      )}
      {f.hybrid && (
        <>
          <ArmbianFrom chosen={c.hybridImage} onChoose={(id) => change({ hybridImage: id })} download={(
            <>
              <FormGroup role="radiogroup" fieldId="hybrid-image" label={t('hybrid.image')} isRequired isStack>
                <Looking what={armbian.offers} words={t('restore.list.looking')} />
                {offers.map((o) => <Radio key={o.id} id={`hybrid-${o.id}`} name="hybrid-image" isChecked={c.hybridImage === o.id} onChange={() => change({ hybridImage: o.id })} label={o.id === best ? t('restore.withNote', { what: `${say(kindOfImage(o))}, ${distroWords(o.distro)}`, note: t('restore.recommended') }) : `${say(kindOfImage(o))}, ${distroWords(o.distro)}`}
                  description={t('hybrid.image.desc', { kernel: o.kernel, branch: o.branch, size: formatBytes(o.size) }) + (o.nightly ? ` ${t('hybrid.image.nightly')}` : o.prerelease ? ` (${t('tier.prerelease')})` : '')} />)}
                <Hint variant={c.hybridImage ? 'default' : 'warning'}>{t(!c.hybridImage ? 'why.hybrid.pick' : unsigned(offers, c.hybridImage) ? 'armbian.prerelease.checks' : 'hybrid.image.help')}</Hint>
              </FormGroup>
              <KernelNote version={(offers.find((o) => o.id === c.hybridImage) ?? offers[0])?.version} offers={offers} />
              <Looking what={armbian.image} words={t('restore.looking')} />
            </>
          )} />
          <LocalNotes x={x} />
          <PartsProblem />
          {x?.local && <LocalFacts x={x} />}
          {x && !x.local && <Content component="p" className="muted">{t('hybrid.found', { file: x.file, image: x.imageBytes === null ? '?' : formatBytes(x.imageBytes) })}</Content>}
          <ArmbianSize />
          {f.hybridSd && <Content component="p" id="hybrid-sd-size">{t('hybrid.sd.size', { need: x?.minBytes ? formatBytes(x.minBytes) : '?' })}</Content>}
          <DefaultSystem />
          {time && (
            <FormGroup label={t('hybrid.timeout')} fieldId="hybrid-timeout" isRequired>
              <TextInput id="hybrid-timeout" value={c.pickerSecs} onChange={(_e, v) => change({ pickerSecs: v })} type="text" inputMode="numeric" validated={late ? 'error' : 'default'} />
              <Hint variant={late ? 'error' : 'default'}>{t(late ? 'why.hybrid.timeout' : 'hybrid.timeout.help', { min: time.min, max: time.max })}</Hint>
            </FormGroup>
          )}
          <Alert isInline variant="info" title={t('hybrid.first.title')}>{t('hybrid.first.text')}</Alert>
        </>
      )}
    </FormSection>
  );
}

// --- Armbian alone: what starts it -----------------------------------------------------
/** The UEFI firmware stays and starts it, or Armbian's own image as Armbian ships it (armbian-alone.ts). */
function ArmbianStarts() {
  const { t } = useI18n();
  const { j: { facts: f }, change } = useJobView(), card = f.armbianTo === 'drive';
  if (!f.keepOffered) return null;
  return (
    <FormGroup role="radiogroup" fieldId="armbian-boot" label={t('armbian.boot')} isStack>
      <Radio id="armbian-boot-keep" name="armbian-boot" label={t('armbian.boot.keep')} isChecked={f.keep} isDisabled={!f.keepPossible} onChange={() => change({ armbianBoot: 'keep' })}
        description={f.keepUnknown ? t('list.wait') : f.keepPossible ? t(card ? 'armbian.boot.keep.desc.sd' : 'armbian.boot.keep.desc') : t('armbian.boot.keep.no', { board: f.board!.name, tag: f.firmwareTag })} />
      <Radio id="armbian-boot-replace" name="armbian-boot" label={t(card ? 'armbian.boot.card' : 'armbian.boot.replace')} isChecked={!f.keep} onChange={() => change({ armbianBoot: 'replace' })} description={t(card ? 'armbian.boot.card.desc' : 'armbian.boot.replace.desc')} />
      <PartsProblem />
      {/* Windows on an NVMe drive stays, but no longer starts by default. */}
      {f.keepSd && <Hint id="armbian-keep-windows" variant="warning">{t('armbian.boot.keep.windows')}</Hint>}
    </FormGroup>
  );
}

// --- the firmware ----------------------------------------------------------------------
function FreshFirmware() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change } = useJobView();
  if (!f.freshPossible) return null;
  return (
    <FormSection title={withHelp(t('fresh.title'), 'fresh')} titleElement="h3">
      <Checkbox id="fresh-on" label={t('fresh.on')} isChecked={c.freshFirmware} onChange={(_e, v) => change({ freshFirmware: v })} description={c.freshFirmware ? t(f.keep ? 'fresh.on.desc.armbian' : 'fresh.on.desc', { tag: f.firmwareTag }) : t('fresh.off.desc')} />
      {c.freshFirmware && <Checkbox id="fresh-keep" label={t('fresh.keep')} isChecked={c.freshKeepSettings} onChange={(_e, v) => change({ freshKeepSettings: v })} description={t(c.freshKeepSettings ? 'fresh.keep.desc' : 'fresh.reset.desc')} />}
    </FormSection>
  );
}

function KeepSettings() {
  const { t } = useI18n();
  const { c, change } = useJobView();
  return (
    <FormGroup fieldId="keep-settings">
      <Switch id="keep-settings" label={t('upgrade.keep')} isChecked={c.keepSettings} onChange={(_e, v) => change({ keepSettings: v })} />
      <Hint>{t(c.keepSettings ? 'upgrade.keep.desc' : 'upgrade.reset.desc')}</Hint>
    </FormGroup>
  );
}

/** Values of the firmware's own setup, written with it. */
export function UefiSettings() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change } = useJobView();
  if (c.task === 'upgrade' && c.upgrade && c.upgradeFrom === 'file' && f.options?.length) return <Content component="p" className="muted">{t('uefi.flash.fileOnly')}</Content>;
  if (!f.flashPossible) return null;
  return (
    <ExpandableSection id="flash-settings-toggle" toggleText={t('uefi.flash.toggle', { n: Object.keys(c.settings).length })}>
      <FlashSettingsPicker options={f.options!} edits={c.settings} onChange={(settings) => change({ settings })} keep={c.task === 'upgrade' ? c.keepSettings : c.task === 'uefi-keep'} />
    </ExpandableSection>
  );
}

// --- Windows -------------------------------------------------------------------------------
function FirstStart() {
  const { t, lang } = useI18n();
  const { c, j: { facts: f }, change, localePicked } = useJobView(), a = c.account;
  const languages = useMemo(() => languageChoices(lang), [lang]), keyboards = useMemo(() => keyboardChoices(lang), [lang]), zones = useMemo(() => timeZoneChoices(), []);
  const own = c.windows ? languagesOf(c.windows) : [];
  // Regional formats are fine in any image; Windows' menus only come in a language the image has.
  const elsewhere = own.length > 0 && !imageHasLanguage(a.locale, own);
  const set = (x: Partial<Account>) => change({ account: { ...a, ...x } });
  const field = (id: 'user' | 'password' | 'computerName', label: string, type: 'text' | 'password' = 'text') => (
    <FormGroup label={label} fieldId={`acc-${id}`} isRequired={id !== 'computerName'}><TextInput id={`acc-${id}`} type={type} value={a[id]} autoComplete="off" spellCheck={false} onChange={(_e, v) => set({ [id]: v })} /></FormGroup>
  );
  const pick = { clearLabel: t('picker.clear'), noMatch: t('picker.none') }, differ = f.passwordsDiffer && !!c.password2;
  return (
    <>
      <FormGroup role="radiogroup" fieldId="first" label={t('setup.first')} labelHelp={<Help id="windowsSetup" />} isStack>
        <Radio id="first-oobe" name="first" label={t('setup.oobe')} isChecked={!c.skipSetup} onChange={() => change({ skipSetup: false })} description={t('setup.oobe.desc')} />
        <Radio id="first-skip" name="first" label={t('setup.skip')} isChecked={c.skipSetup} onChange={() => change({ skipSetup: true })} description={t('setup.skip.desc')} />
      </FormGroup>
      {c.skipSetup && (
        <>
          {field('user', t('setup.user'))}
          {field('password', t('setup.password'), 'password')}
          <FormGroup label={t('setup.password2')} fieldId="acc-password2" isRequired><TextInput id="acc-password2" type="password" value={c.password2} autoComplete="off" onChange={(_e, v) => change({ password2: v })} validated={differ ? 'error' : 'default'} /></FormGroup>
          {field('computerName', t('setup.computer'))}
          <FormGroup label={t('setup.locale')} fieldId="acc-locale">
            <Picker id="acc-locale" value={a.locale} choices={languages} none={t('setup.locale.none')} {...pick} onChange={(v) => { localePicked(); set({ locale: v }); }} />
            <Hint variant={elsewhere ? 'warning' : 'default'}>{elsewhere ? t('setup.locale.notInImage', { tag: a.locale, has: own.join(', ') }) : t('setup.locale.help')}</Hint>
          </FormGroup>
          <FormGroup label={t('setup.keyboard')} fieldId="acc-keyboard"><Picker id="acc-keyboard" value={a.keyboard} choices={keyboards} none={t('setup.keyboard.none')} {...pick} onChange={(v) => set({ keyboard: v })} /></FormGroup>
          <FormGroup label={t('setup.timezone')} fieldId="acc-timeZone"><Picker id="acc-timeZone" value={a.timeZone} choices={zones} none={t('setup.timezone.none')} {...pick} showDetail={false} onChange={(v) => set({ timeZone: v })} /></FormGroup>
          <Checkbox id="acc-auto" label={t('setup.autologon')} description={t('setup.autologon.desc')} isChecked={a.autoLogonAlways} onChange={(_e, v) => set({ autoLogonAlways: v })} />
          {(f.accountWrong || differ) && <Hint variant="error">{t(f.accountWrong ?? 'setup.password.mismatch')}</Hint>}
          <Content component="p" className="muted">{t(c.dest === 'emmc' ? 'setup.secret' : 'setup.secret.drive')}</Content>
        </>
      )}
    </>
  );
}

function Updates() {
  const { t } = useI18n();
  const { c, change } = useJobView();
  return (
    <FormGroup label={t('setup.updates')} fieldId="oobe-updates" role="group">
      <Switch id="oobe-updates" label={t('setup.updates.off')} isChecked={c.skipUpdates} onChange={(_e, v) => change({ skipUpdates: v })} />
      <Hint>{t('setup.updates.desc')}</Hint>
    </FormGroup>
  );
}

function Ssh() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change } = useJobView();
  return (
    <>
      <FormGroup label={t('setup.ssh')} labelHelp={<Help id="ssh" />} fieldId="ssh" role="group">
        <Switch id="ssh" label={t('setup.ssh.on')} isChecked={c.ssh} onChange={(_e, v) => change({ ssh: v })} />
        <Hint>{t('setup.ssh.desc', { version: OPENSSH.version })}</Hint>
      </FormGroup>
      {c.ssh && (
        <FormGroup label={t('setup.ssh.key')} fieldId="ssh-key">
          <TextArea id="ssh-key" value={c.sshKey} onChange={(_e, v) => change({ sshKey: v })} rows={2} resizeOrientation="vertical" spellCheck={false} validated={f.sshKeyWrong ? 'error' : 'default'} />
          <Hint variant={f.sshKeyWrong ? 'error' : 'default'}>{t(f.sshKeyWrong ?? 'setup.ssh.key.help')}</Hint>
        </FormGroup>
      )}
    </>
  );
}

function Layout() {
  const { t, msg } = useI18n();
  const { c, j: { facts: f }, change, say } = useJobView();
  if (!f.staged) return null;
  const min = GB(MIN_WINDOWS_CHOSEN), problem = f.layoutPlan && 'problem' in f.layoutPlan ? msg(f.layoutPlan.problem) : null, wrong = f.layoutNaN ? t('layout.number') : problem;
  const own = c.layout === 'custom';
  return (
    <FormSection title={withHelp(t('layout.label'), 'layout')} titleElement="h3">
      {!f.hybridEmmc && (
        <FormGroup role="radiogroup" fieldId="layout" label={t('layout.size')} isStack>
          <Radio id="layout-whole" name="layout" label={t('layout.whole')} isChecked={!own} onChange={() => change({ layout: 'whole' })} description={t('layout.whole.desc')} />
          <Radio id="layout-custom" name="layout" label={t('layout.custom')} isChecked={own} isDisabled={!f.customPossible} description={t(f.customPossible ? 'layout.custom.desc' : 'layout.custom.tooSmall', { min })}
            onChange={() => change({ layout: 'custom', ...(!c.winGb && f.windowsMax ? { winGb: String(Math.max(32, Math.floor(f.windowsMax / GiB / 2))) } : {}) })} />
        </FormGroup>
      )}
      {own && !f.hybridEmmc && (
        <>
          <FormGroup label={t('layout.windowsSize')} fieldId="layout-win" isRequired>
            <TextInput id="layout-win" value={c.winGb} onChange={(_e, v) => change({ winGb: v })} type="text" inputMode="decimal" validated={wrong ? 'error' : 'default'} />
            <Hint variant={wrong ? 'error' : 'default'}>{wrong ?? (f.windowsMax ? t('layout.windowsSize.help', { min, max: GB(f.windowsMax) }) : t('layout.windowsSize.helpNoDisk', { min }))}</Hint>
          </FormGroup>
          <FormGroup role="radiogroup" fieldId="layout-rest" label={t('layout.rest')} isStack>
            <Radio id="rest-free" name="rest" label={t('layout.rest.free')} isChecked={c.rest === 'unallocated'} onChange={() => change({ rest: 'unallocated' })} />
            <Radio id="rest-ntfs" name="rest" label={t('layout.rest.ntfs')} isChecked={c.rest === 'ntfs'} onChange={() => change({ rest: 'ntfs' })} />
            <Radio id="rest-exfat" name="rest" label={t('layout.rest.exfat')} isChecked={c.rest === 'exfat'} onChange={() => change({ rest: 'exfat' })} description={t('layout.rest.exfat.desc')} />
          </FormGroup>
          {c.rest !== 'unallocated' && <FormGroup label={t('layout.dataLabel')} fieldId="layout-label"><TextInput id="layout-label" value={c.dataLabel} onChange={(_e, v) => change({ dataLabel: v })} /></FormGroup>}
          <FormGroup label={t('layout.linux')} fieldId="layout-linux">
            <TextInput id="layout-linux" value={c.linuxGb} onChange={(_e, v) => change({ linuxGb: v })} type="text" inputMode="decimal" />
            <Hint>{t('layout.linux.help')}</Hint>
          </FormGroup>
        </>
      )}
      <FormGroup fieldId="layout-preview" label={f.diskBytes ? t(c.dest === 'emmc' ? 'layout.preview.emmc' : 'layout.preview.drive', { size: GB(f.diskBytes) }) : t(c.dest === 'board-nvme' ? 'layout.preview.board' : 'layout.preview.later')}>
        {f.diskBytes && <FactList wide label={t('layout.label')} rows={layoutRows(f).map(([k, v]) => [say(k), say(v)])} />}
      </FormGroup>
    </FormSection>
  );
}

const releaseName = (r: DriverRelease) => (r.kind === 'ci' ? m('drv.name.ci', { label: r.label, date: r.date ?? '' }) : r.label);

/** For a Windows 10 image: why the drivers come from another release, or that the chosen ones are not for Windows 10. */
function DriverNote({ amount }: StepProps) {
  const { t } = useI18n();
  const { j: { facts: f }, change, say } = useJobView(), label = say(driverLabel(f));
  if (!f.edition) return null;
  if (f.driverNotice === 'warn') {
    const x = defaultDriverRelease(f.driverList, null, f.edition.build, f.board?.id), better = x.why === 'win10' ? f.driverList.find((r) => r.tag === x.tag) : undefined;
    return (
      <Alert isInline variant="warning" id="drivers-win10" title={t('drv.win10.warn.title', { label })}
        actionLinks={amount === 'full' && better ? <AlertActionLink onClick={() => change({ driverRelease: better.tag })}>{t('drv.win10.use', { label: say(releaseName(better)) })}</AlertActionLink> : undefined}>
        {t(better ? 'drv.win10.warn' : 'drv.win10.warn.none')}
      </Alert>
    );
  }
  if (f.driverNotice === 'unknown') return <Alert isInline variant="info" id="drivers-win10" title={t('drv.win10.unknown', { label })} />;
  return f.driverAuto.why === 'win10' && f.driverTag === f.driverAuto.tag ? <Alert isInline variant="info" id="drivers-win10" title={t('drv.win10.switched', { label, winpe: f.releases?.winpe?.tier.label ?? '' })} /> : null;
}

/** The third-party USB 2.0 driver downloaded at install time (TaishanPi 1M): said and asked wherever Windows is installed. */
function UsbDriver() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change } = useJobView();
  return f.ehciAsked ? (
    <Alert isInline variant="info" id="ehci-download" title={t('ehci.title')}>
      <Content component="p">{t('ehci.text', { board: f.board!.name, url: EHCI_NOINTERLOCKED.url })}</Content>
      <Checkbox id="ehci-on" label={t('ehci.check')} isChecked={c.ehci} onChange={(_e, v) => change({ ehci: v })} />
    </Alert>
  ) : null;
}

function Drivers() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change, say, drivers } = useJobView(), b = f.board!;
  const build = f.win10 ? f.edition!.build! : WIN10_REFERENCE, extra = extraKinds(b.id).map((k) => m(k));
  return (
    <FormGroup label={t('setup.drivers')} labelHelp={<Help id="driverPackage" />} fieldId="drivers" role="group">
      {f.driverList.length > 0 && (
        <>
          <FormSelect id="driver-release" aria-label={t('drv.select')} value={f.driverTag ?? ''} onChange={(_e, v) => change({ driverRelease: v || null })}>
            {!f.driverTag && <FormSelectOption value="" label={t('drv.opt.winpe', { label: f.releases?.winpe?.tier.label ?? '' })} />}
            {f.driverList.map((r) => <FormSelectOption key={r.tag} value={r.tag} label={say(m(`drv.opt.${win10Support(r, build, b.id)}`, { name: m(`drv.kind.${r.kind}`, { name: releaseName(r) }) }))} />)}
          </FormSelect>
          <Hint>{b.npu ? t('drv.select.help') : t('drv.select.help.nonpu', { soc: b.soc })}{c.driverRelease && c.driverRelease !== f.driverAuto.tag && <>{between(t('drv.select.help'))}<Button variant="link" isInline onClick={() => change({ driverRelease: null })}>{t('drv.reset')}</Button></>}</Hint>
        </>
      )}
      <DriverNote amount="full" />
      {f.driversOffered.length > 0 && (
        <FormGroup role="group" fieldId="opt-drivers" label={t('drv.optional.label')} isStack>
          {f.driversOffered.map((o) => <Checkbox key={o.dir} id={`opt-driver-${o.dir}`} label={`${o.what} (${o.dir})`} isChecked={f.optionalDrivers.includes(o.dir)}
            onChange={(_e, v) => change({ optionalDrivers: [...c.optionalDrivers.filter((d) => d !== o.dir), ...(v ? [o.dir] : [])] })} />)}
          <Hint variant={f.optionalDrivers.length ? 'warning' : 'default'}>{t('drv.optional.help')}</Hint>
        </FormGroup>
      )}
      <UsbDriver />
      <Content component="p" id="drivers-auto">{f.packageThere ? say(m('setup.drivers.auto', { all: m(baseKind(b.id)), board: b.name, soc: b.soc,
        extra: extra.length > 1 ? [join(extra.slice(0, -1), m('drivers.sep')), m('drivers.and'), extra[extra.length - 1]] : extra })) : t('setup.drivers.winpe')}</Content>
      <Content component="p" className="muted">{t('setup.drivers.desc')}</Content>
      <PickFile id="add-drivers" kind="folder" folder label={t('setup.drivers.choose')} reading={drivers.reading} error={drivers.error} onChoose={drivers.choose} onRemove={drivers.remove}
        chosen={c.drivers && { name: c.drivers.name, size: c.drivers.bytes, found: t('pick.drivers', { infs: c.drivers.infs, files: c.drivers.files }) }} />
    </FormGroup>
  );
}

function Tools() {
  const { t } = useI18n();
  const { j: { facts: f }, change } = useJobView(), b = f.board!, at = { board: b.name, soc: b.soc }, x = f.releases?.charsiu;
  return (
    <FormGroup label={t('tools.label')} fieldId="rk-tools" role="group">
      <Checkbox id="rk-tools" label={t('tools.on')} isChecked={f.tools} isDisabled={!f.toolsThere} onChange={(_e, v) => change({ tools: v, ...(v ? {} : { charsiu: false }) })}
        description={!f.toolsThere && f.releases?.winpe?.tools ? t('tools.notBoard', at) : t(f.toolsThere ? 'tools.desc' : f.releases?.winpe ? 'tools.missing' : 'list.wait')} />
      <Checkbox id="charsiu-desktop" label={t('charsiu.on')} isChecked={f.charsiu} isDisabled={!f.charsiuThere || !f.toolsThere} onChange={(_e, v) => change({ charsiu: v, ...(v ? { tools: true } : {}) })}
        description={!b.npu ? t('charsiu.noNpu', at) : f.charsiuTooOld ? t('charsiu.24h2', at) : !f.tools ? t('charsiu.needsTools') : x ? t('charsiu.desc', { tag: x.tag, size: formatBytes(x.size) }) : t('charsiu.missing')} />
    </FormGroup>
  );
}

function Trim() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change } = useJobView(), x = c.trim;
  return (
    <FormGroup label={t('trim.label')} fieldId="trim" role="group" isStack>
      <Content component="p" className="muted">{t('trim.desc')}</Content>
      {/* Windows 10 has the classic right-click menu already. */}
      {TRIM_KEYS.filter((k) => !(f.win10 && k === 'classicMenu')).map((k) => <Checkbox key={k} id={`trim-${k}`} label={t(`trim.${k}`)} description={t(`trim.${k}.desc`)} isChecked={x[k]} onChange={(_e, v) => change({ trim: { ...x, [k]: v } })} />)}
      {(x.removeEdge || x.removeStore) && <Alert isInline variant="warning" title={t('trim.warn.title')}>{[x.removeEdge ? t('trim.warn.edge') : '', x.removeStore ? t('trim.warn.store') : ''].reduce(sentences)}</Alert>}
      <Flex><FlexItem><Button variant="link" isInline onClick={() => change({ trim: RECOMMENDED_TRIM })}>{t('trim.recommended')}</Button></FlexItem><FlexItem><Button variant="link" isInline onClick={() => change({ trim: NO_TRIM })}>{t('trim.none')}</Button></FlexItem></Flex>
    </FormGroup>
  );
}

/** One switch for the recommended set, the tools, and what is said of the drivers. */
function ExtrasShort() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change, say } = useJobView(), b = f.board!;
  return (
    <FormGroup fieldId="s-trim" label={t('trim.label')} labelHelp={<Help id="trim" />} isStack>
      <Switch id="s-trim" label={t('trim.simple')} isChecked={anyTrim(c.trim)} onChange={(_e, v) => change({ trim: v ? RECOMMENDED_TRIM : NO_TRIM })} />
      <Hint>{t('trim.simple.short')}</Hint>
      <ExpandableSection toggleText={t('trim.simple.all')}><Content component="p">{t(f.win10 ? 'trim.simple.desc.win10' : 'trim.simple.desc')}</Content></ExpandableSection>
      <Tools />
      <UsbDriver />
      <Para id="s-drivers">{withHelp(f.packageThere ? t('s.drivers', { board: b.name, label: say(driverLabel(f)), what: t(b.more ? 'drivers.short.more' : b.id === 'opi5pro' ? 'drivers.short.RK3588.opi5pro' : `drivers.short.${b.soc}`) }) : t('setup.drivers.winpe'), 'driverPackage')}</Para>
      <DriverNote amount="basic" />
    </FormGroup>
  );
}
