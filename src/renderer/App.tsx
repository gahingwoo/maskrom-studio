// The Maskrom Studio page: one wizard (board, what to write, the Windows
// image, how Windows comes out, review), then the write itself in place of
// the wizard. Every text goes through useI18n() (messages.ts).
import { driveDifference } from '../shared/drive-id';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionList, ActionListGroup, ActionListItem, Alert, AlertActionCloseButton, AlertActionLink, Button, Card, CardBody,
  CardHeader, CardTitle, Checkbox, FormSelect, FormSelectOption, Gallery, CodeBlock, CodeBlockCode, Content, DescriptionList, DescriptionListDescription, DescriptionListGroup,
  DescriptionListTerm, ExpandableSection, Flex, FlexItem, Form, FormGroup, FormSection, FormHelperText, HelperText, HelperTextItem,
  List, ListItem, Modal, ModalBody, ModalFooter, ModalHeader, OrderType, PageSection, Progress, ProgressMeasureLocation,
  Radio, Slider, Stack, StackItem, Switch, TextArea, TextInput, Title, Wizard, WizardFooterWrapper, WizardStep, useWizardContext,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { boardNames } from '../shared/board-name';
import { formatBytes, sizeWords } from '../shared/format';
import { EtaBoard, etaMessage } from '../shared/eta';
import type { HostBuildRequest, ArmbianChoice, FactoryChoice, ListState, ReleaseTier, UpgradeImage, BoardHereInfo, DriverFolder, EditionInfo, ExtraFile, ExtrasWanted, JobProgress, JobResult, Releases, Served, WindowsChoice } from '../shared/ipc';
import type { Target } from '../shared/targets';
import type { UpdateOffer } from '../shared/update';
import { firmwareTargets, hasUefi, hasWindows, hybridOnSd, maskromSteps as boardMaskrom, minDiskBytes, WOA_BOARDS, woaBoard, type BoardId, type DriveTarget, type WindowsTarget, type WoaBoard } from '../woa/boards';
import type { WebflashTarget } from '../web/webflash/boards';
import type { WoaJob, WoaWorkerEvent, WoaWorkerRequest } from '../woa/woa-worker';
import { EHCI_NOINTERLOCKED, ehciNeeded } from '../woa/third-party-drivers';
import type { InstallAudit } from '../woa/install-audit';
import type { FreshInstallSummary } from '../woa/install-or-update';
import type { RegionResult, RegionStage } from '../woa/maskrom-regions';
import type { JobOutcome, Lost } from '../woa/before-write';
import { accountProblem, DEFAULT_SETUP, OPENSSH, sshKeyProblem, type Account, type SetupOptions } from '../woa/setup-files';
import { anyTrim, NO_TRIM, RECOMMENDED_TRIM, TRIM_KEYS, type TrimOptions } from '../woa/trim';
import { AboutModal, api, DriversNote, MaskromOffNote, maskromOffText, RockusbTestNote, SettingsModal, Shell, StepPage, UpdateModal, type UiMode } from './common';
import { useI18n } from './i18n';
import { sourceFits, WINDOWS_SOURCES } from '../shared/windows-sources';
import { maxBuild, UNSURE_RELEASES, versionLabel, versionNotes } from '../shared/windows-version';
import { defaultLanguage, imageHasLanguage, keyboardChoices, languageChoices, timeZoneChoices, windowsZoneFor } from '../shared/windows-intl';
import { Picker } from './picker';
import { ARMBIAN_RESTORE, DESKTOPS, distroWords, simpleOffers, variantWords, type ArmbianOffer } from '../woa/armbian-restore';
import { largestImage } from '../woa/image-room';
import { ESP_MIB, freeBytesOf, GiB, MIN_WINDOWS_CHOSEN, MiB, MSR_MIB, planLayout, type LayoutChoice, type RestUse } from '../woa/windows-layout';
import { applyTheme, readTheme, type Theme } from './theme';
import { ReadySteps, readyWords } from './ready-steps';
import { look, MaskromLive, useBoardDisk } from './maskrom-live';
import { usbOffered, useWriteWay, WriteWayPicker } from './write-way';
import { FALLBACK } from '../usbdisk/fallback';
import { TIMEOUT_S } from '../usbdisk/contract';
import type { Cause } from '../usbdisk/fallback';
import { InstallSummary } from './install-summary';
import { PartitionsView } from './partitions-view';
import { DriveCard, DriveChoice, type DriveState } from './usb-drive';
import { driveBoard, driveOffered } from '../usbdisk/drive';
import type { DriveSummary } from '../woa/usb-drive-job';
import { RepairView } from './repair-view';
import { startWorker } from './start-worker';
import { BUILT_IN_GATE, maskromOff, MASKROM_OFF, maskromFunction, onWebflash } from '../shared/maskrom-host';
import { MIN_ARMBIAN_BYTES, minArmbianBytes } from '../woa/armbian-hybrid';
import { armbianKeepOffered, armbianKeepsFirmware, armbianTargets, type ArmbianTarget } from '../woa/armbian-alone';
import { BOARD_BASE_KIND, BOARD_EXTRA_KINDS } from '../woa/driver-package';
import { defaultDriverRelease, optionalFor, releasesForBoard, WIN10_REFERENCE, win10Notice, win10Support, type DriverRelease } from '../shared/driver-releases';
import { FEATURE_KEYS, hasFeature, type FeatureKey } from '../woa/firmware-features';
import { settingOptions, type SettingOption, type SettingsRequest } from '../woa/uefi-settings';
import { bootEdits, bootSupport, parseTimeout, PICKER_TIMEOUT_DEFAULT, type BootChoice, type HybridDefault } from '../woa/boot-choice';
import type { AcpiState, ClockState } from '../woa/system-table';
import { sdioWifiEdits } from '../woa/sdio-wifi';
import { branchOf, RECOMMENDED_BRANCH, SIMPLE_ARMBIAN_GB, SIMPLE_BOARDS, simpleArmbianShare, simpleBranches, simpleFirmwareTasks, simpleHybrid, simpleTasks, simpleWindowsTarget, switchBranch, type SimpleBranch } from '../woa/simple-mode';
import { FlashSettingsPicker, flashLines, SettingsEditor, useSettingWords, type SettingsRead } from './uefi-settings-view';
import { useAssistant, type Host } from './assistant';
import { ConfirmBody, ConfirmWindow, partName, Rows, whatIsThere, type ConfirmFacts, type Row } from './confirm';
import { AssistantPage } from './assistant-page';
import { AssistantPageContext, Help, Para, SerialPageContext, withHelp } from './help';
import { SerialBar, SerialPage, useSerial } from './serial-page';

type Task = 'windows' | 'uefi' | 'uefi-keep' | 'upgrade' | 'uefi-sd' | 'stick' | 'armbian' | 'factory' | 'factory-card' | 'settings' | 'partitions' | 'usb-drive';
type Via = 'maskrom' | 'here';
type Dest = 'emmc' | 'sd' | 'nvme' | 'board-nvme';
type Method = 'stage' | 'host';
const WIN_HOST = api.platform === 'win32';

type WorkerResult = Extract<WoaWorkerEvent, { type: 'result' }>['result'];

/** What USB disk mode needs from the user: nothing, a look at the number, or MaskROM. */
function UsbNote({ usb, board, onCode }: { usb: NonNullable<Run['usb']>; board: WoaBoard | null; onCode: (same: boolean) => void }) {
  const { t } = useI18n();
  if (usb.code) {
    return (
      <Card id="usb-code">
        <CardTitle>{t('usb.code.title', { code: usb.code })}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t('usb.code.text')}</Content>
            <ActionList><ActionListGroup>
              <ActionListItem><Button variant="primary" onClick={() => onCode(true)}>{t('usb.code.same')}</Button></ActionListItem>
              <ActionListItem><Button variant="secondary" onClick={() => onCode(false)}>{t('usb.code.other')}</Button></ActionListItem>
            </ActionListGroup></ActionList>
          </Stack>
        </CardBody>
      </Card>
    );
  }
  if (usb.back) {
    const b = usb.back;
    return (
      <Card id="usb-back">
        <CardTitle>{t(b.say)}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            <Content component="p">{t('usb.back.again')}</Content>
            {b.boot && <Alert isInline variant="warning" id="usb-back-boot" title={t('usb.back.boot')} />}
            <Content component="p">{t(b.ended ? 'usb.back.itself' : 'usb.back.hand', { n: Math.ceil(TIMEOUT_S / 60) })}</Content>
            {b.vm && <Content component="p" id="usb-back-vm">{t('usb.back.vm')}</Content>}
            {board && <ReadySteps board={board} />}
            {board && <MaskromLive board={board.name} soc={board.soc} pid={board.maskromPid} />}
          </Stack>
        </CardBody>
      </Card>
    );
  }
  return usb.tell ? <Alert isInline id="usb-tell" variant={usb.tell.endsWith('.again') ? 'warning' : 'info'} title={t(usb.tell)} /> : null;
}

const GB = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
/** The smallest drive Windows is staged on (stage-layout.ts minDiskBytes: 30 GB, a 16 GB card for board-nvme), and the smallest card listed for Armbian. */
const diskMin = (d: Dest) => minDiskBytes(d);
const SD_MIN = 4e9;

/** eta: "about N min left" (shared/eta.ts), only while bytes are moving and there is enough to go on. */
interface Stage { id: string; label: string; percent: number | null; note?: string; eta?: string }
interface Run {
  title: string;
  stages: Stage[];
  log: string[];
  confirm: StageSummary | KeepSummary | FirmwareSummary | WholeSummary | FactorySummary | UpgradeSummary | DriveSummary | null;
  /** The board shows its storage as a USB drive, or is about to (usb-drive.tsx). */
  drive?: { token: Uint8Array; changes: boolean; state: DriveState };
  result: { ok: boolean; /** Most of what was written could not be read back. */ few?: boolean; title: string; text?: string; detail?: string; next?: string[]; help?: 'noBoard' | 'gone' | 'stuck'; partly?: string; reason?: string } | null;
  /** USB disk mode: what is said while it runs, the number to compare, and the way back to MaskROM (usbdisk/fallback.ts). */
  usb?: { tell?: string; code?: string; back?: { say: string; boot: boolean; ended: boolean; vm?: boolean } | null };
  /** Where the partition table and UEFI settings were kept before the write (pre-write-backup.ts). */
  backup?: string;
  /** A Windows install: its drivers, and what it leaves out (install-audit.ts), known before anything is written. */
  audit?: InstallAudit;
  /** What a build on this PC could not add, in host-build.cmd's words. */
  missing?: string[];
  /** Date.now() at the start and at the end, for the saved log. */
  started?: number;
  ended?: number;
  /** The settings job: what it read, waiting for the page to say what to write (uefi-settings-view.tsx). */
  settings?: { read: SettingsRead; options: SettingOption[] | null; why: string | null; release: { tag: string | null; firmwareVersion: string | null } } | null;
}
interface StageSummary extends HasLost { kind: 'stage'; capacity: number; windowsBytes: number; totalBytes: number; removed: Array<{ name: string; bytes: number }>;
  layout?: { windowsBytes: number; data: { fs: string; label: string; bytes: number } | null; unallocatedBytes: number }; chosen?: boolean;
  armbian?: { bytes: number; label: string } | null;
  /** The default system set in the board's UEFI settings (boot-choice.ts), or why it was not. */
  boot?: { variables: string[]; skipped: string | null };
  /** TaishanPi 1M: "System Table Selection" for Windows (system-table.ts). */
  acpi?: AcpiState;
  clock?: ClockState | null;
  /** The firmware: written first (a fresh install, fresh-firmware.ts), or kept and checked. */
  firmware?: { mode: 'fresh'; next: string | null; installed: string | null; settings: 'kept' | 'default'; why: string | null; bytes: number } | { mode: 'kept'; installed: string | null } }
/** Armbian alone with the UEFI firmware kept (woa-worker.ts armbian-keep). */
interface KeepSummary extends HasLost { kind: 'armbian-keep'; capacity: number; totalBytes: number; removed: Array<{ name: string; bytes: number }>;
  armbian: { bytes: number; firstLba: number; label: string; uuid: string }; boot: { variables: string[]; skipped: string | null };
  firmware: NonNullable<StageSummary['firmware']> }
/** The partitions on the eMMC before the write (before-write.ts). */
interface HasLost { lost?: Lost }
interface WholeSummary extends HasLost { kind: 'whole'; label: string; capacity: number | null; bytes: number; clearsBackupGpt: boolean }
interface FactorySummary extends HasLost { kind: 'factory'; capacity: number | null; chip: string; model: string; version: string; partitions: Array<{ name: string; lba: number; bytes: number }>; skipped: string[]; bytes: number }
interface UpgradeSummary { kind: 'upgrade'; manufacturer: string | null; capacity: number | null; installed: string | null; next: string | null; settings: 'kept' | 'reset' | 'none'; backup: string | null; nvdataLba: number; nvdataSectors: number; lba: number; bytes: number; applied?: string[] }
interface FirmwareSummary extends HasLost { kind: 'firmware'; board: string; target: string; lba: number; bytes: number; capacity: number | null; dropped: Array<{ name: string; bytes: number }>; erases: string;
  spi?: { next: string | null; installed: string | null; settings: 'kept' | 'none' | 'reset' }; applied?: string[];
  /** Another project's firmware (rk356x-uefi.ts): the saved UEFI settings kept (sectors first..last) or reset. */
  settings?: { kept: true; first: number; last: number } | { kept: false };
  /** Simple mode found no firmware to update: what is there, and the version a fresh install writes (install-or-update.ts). */
  fresh?: FreshInstallSummary['fresh'] }

// The time zone starts as the PC's; the language is preselected once the image is known (defaultLanguage).
const EMPTY_ACCOUNT: Account = { user: '', password: '', computerName: '', locale: '', keyboard: '', timeZone: windowsZoneFor(api.timeZone) ?? '', autoLogonAlways: false };
const TIME_ZONES = timeZoneChoices();

function ProgressList({ stages, waiting }: { stages: Stage[]; waiting: string }) {
  return (
    <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsXl' }}>
      {stages.map((s) => (
        <FlexItem key={s.id}>
          <Progress title={s.label} value={s.percent ?? 0} measureLocation={ProgressMeasureLocation.top} aria-label={s.label}
            {...(s.percent === null ? { label: s.note ?? waiting, valueText: s.note ?? waiting } : s.note ? { label: s.note } : {})}
            {...(s.eta && s.percent !== null && s.percent < 100 ? {
              'aria-describedby': `eta-${s.id}`,
              helperText: <HelperText id={`eta-${s.id}`}><HelperTextItem>{s.eta}</HelperTextItem></HelperText>,
            } : {})} />
        </FlexItem>
      ))}
    </Flex>
  );
}

/** A step's footer: while Next is grey, it says what is missing. */
function StepFooter({ disabled, why, first }: { disabled: boolean; why: string | null; first?: boolean }) {
  const { goToNextStep, goToPrevStep } = useWizardContext();
  const { t } = useI18n();
  return (
    <WizardFooterWrapper>
      <Stack hasGutter>
        {disabled && why && <Content component="p" className="footer-note" id="s-next-why">{why}</Content>}
        <ActionList>
          <ActionListGroup>
            {!first && <ActionListItem><Button variant="secondary" onClick={goToPrevStep}>{t('back')}</Button></ActionListItem>}
            <ActionListItem><Button variant="primary" onClick={goToNextStep} isDisabled={disabled}>{t('next')}</Button></ActionListItem>
          </ActionListGroup>
        </ActionList>
      </Stack>
    </WizardFooterWrapper>
  );
}

/** The last page's footer: the box to tick stands with the buttons, always in sight. */
function ReviewFooter({ label, disabled, why, tick, onGo }: { label: string; disabled: boolean; why: string | null; tick?: { id: string; label: string; on: boolean; set: (v: boolean) => void } | null; onGo: () => void }) {
  const { goToPrevStep } = useWizardContext();
  const { t } = useI18n();
  return (
    <WizardFooterWrapper>
      <Stack hasGutter>
        {tick && <Checkbox id={tick.id} label={tick.label} isChecked={tick.on} onChange={(_e, v) => tick.set(v)} />}
        {why && <Content component="p" className="footer-note">{why}</Content>}
        <ActionList>
          <ActionListGroup>
            <ActionListItem><Button variant="secondary" onClick={goToPrevStep}>{t('back')}</Button></ActionListItem>
            <ActionListItem><Button variant="primary" onClick={onGo} isDisabled={disabled}>{label}</Button></ActionListItem>
          </ActionListGroup>
        </ActionList>
      </Stack>
    </WizardFooterWrapper>
  );
}

export function App() {
  const { t, lang, msg } = useI18n();
  const [theme, setThemeState] = useState<Theme>(readTheme());
  const setTheme = (th: Theme) => { setThemeState(th); applyTheme(th); };
  const [releases, setReleases] = useState<Releases | null>(null);
  const [listsLoading, setListsLoading] = useState(false);
  /** Reads the release lists: what is missing, or with `force` everything again. */
  const listsAsked = useRef(0);
  const loadLists = (force: boolean) => {
    // A new try ends the one that runs: only the last answer counts.
    const mine = ++listsAsked.current;
    setListsLoading(true);
    return api.releases(force).then((r) => { if (mine === listsAsked.current) setReleases(r); }).catch(() => {})
      .finally(() => { if (mine === listsAsked.current) setListsLoading(false); });
  };
  const [here, setHere] = useState<BoardHereInfo | null>(null);
  const [boardId, setBoardId] = useState<BoardId | null>(null);
  const [via, setVia] = useState<Via>('maskrom');
  const [task, setTask] = useState<Task | null>(null);
  const [windows, setWindows] = useState<WindowsChoice | null>(null);
  const [windowsError, setWindowsError] = useState<string | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  // A local account and no OOBE by default (decided 2026-11-25); Simple mode has no account fields, so there it is OOBE.
  const [skip, setSkip] = useState(true);
  const [account, setAccount] = useState<Account>(EMPTY_ACCOUNT);
  // Once the language is picked by hand, a new image no longer changes it.
  const localePicked = useRef(false);
  const [password2, setPassword2] = useState('');
  const [ssh, setSsh] = useState(DEFAULT_SETUP.ssh);
  const [sshKey, setSshKey] = useState('');
  const [drivers, setDrivers] = useState<DriverFolder | null>(null);
  // The release whose driver package is installed, picked by hand (Advanced mode); null: the default (driver-releases.ts).
  const [driverPick, setDriverPick] = useState<string | null>(null);
  // Advanced mode: optional drivers of the package to install as well, by folder name.
  const [optPick, setOptPick] = useState<string[]>([]);
  // Trimming Windows (trim.ts): Simple mode's one switch, Advanced mode's list; both start at the recommended set.
  const [trimSimple, setTrimSimple] = useState(true);
  const [trimPick, setTrimPick] = useState<TrimOptions>(RECOMMENDED_TRIM);
  const [rkToolsOn, setRkToolsOn] = useState(true);
  // Windows' first setup does not look for updates (oobe-updates.ts): always in Simple mode, a switch in Advanced mode.
  const [oobeSkipPick, setOobeSkipPick] = useState(true);
  // Charsiu Desktop, on by default (decided 2026-11-25; charsiu-desktop.ts): the app only, no model.
  const [charsiuOn, setCharsiuOn] = useState(DEFAULT_SETUP.charsiuDesktop === true);
  // worproject's usbehci_nointerlocked, downloaded at install time (third-party-drivers.ts): on unless the user skips it.
  const [ehciWanted, setEhciWanted] = useState(true);
  const [driversError, setDriversError] = useState<string | null>(null);
  const [drives, setDrives] = useState<Target[] | null>(null);
  const listedDrives = useRef<Target[]>([]);
  const [stick, setStick] = useState<string | null>(null);
  const [dest, setDest] = useState<Dest>('emmc');
  const [methodChosen, setMethod] = useState<Method>('stage');
  // From an SD card onto the board's NVMe drive (board-nvme): staged only, the method choice is not shown for it.
  const method: Method = dest === 'board-nvme' ? 'stage' : methodChosen;
  const [disk, setDisk] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<'whole' | 'custom'>('whole');
  const [winGb, setWinGb] = useState('');
  const [rest, setRest] = useState<RestUse>('unallocated');
  const [dataLabel, setDataLabel] = useState('Data');
  const [linuxGb, setLinuxGb] = useState('0');
  const [understood, setUnderstood] = useState(false);
  const [armbianOffers, setArmbianOffers] = useState<ArmbianOffer[] | { error: string } | 'looking' | null>(null);
  const [armbianId, setArmbianId] = useState<string | null>(null);
  // Where the Armbian task writes, as picked; `restoreTo` (below) is the board's default when the pick is not offered there.
  const [restorePick, setRestoreTo] = useState<ArmbianTarget>('emmc');
  // How Armbian starts: keep the UEFI firmware (armbian-alone.ts) where the board can (its eMMC, or the ROCK 4D's
  // SPI NOR flash with Armbian on an SD card), or Armbian's own image as Armbian ships it.
  const [armbianBoot, setArmbianBoot] = useState<'keep' | 'replace'>('keep');
  const [armbian, setArmbian] = useState<ArmbianChoice | { error: string } | 'looking' | null>(null);
  // Armbian next to Windows (boards.ts hybrid): off until asked for, no image preselected.
  const [withArmbian, setWithArmbian] = useState(false);
  // Which system starts by default after a hybrid install: none until the user picks (decided 2026-11-25).
  const [hybridDefault, setHybridDefault] = useState<HybridDefault | null>(null);
  const [pickerSecs, setPickerSecs] = useState(String(PICKER_TIMEOUT_DEFAULT));
  // ROCK 4D: the SD card Armbian goes onto, beside the NVMe drive Windows goes onto.
  const [sdDrive, setSdDrive] = useState<string | null>(null);
  const [hybridId, setHybridId] = useState<string | null>(null);
  const [hybridFound, setHybridFound] = useState<ArmbianChoice | { error: string } | 'looking' | null>(null);
  const [armbianGb, setArmbianGb] = useState('24');
  const [factory, setFactory] = useState<FactoryChoice | null>(null);
  const [factoryError, setFactoryError] = useState<string | null>(null);
  const [upgrade, setUpgrade] = useState<UpgradeImage | 'loading' | null>(null);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [keepSettings, setKeepSettings] = useState(true);
  // A Windows install on the eMMC over MaskROM: erase it and write the firmware first (fresh-firmware.ts), and keep
  // the board's saved UEFI settings when they are valid. Both on by default; Advanced mode can turn them off.
  const [freshOn, setFreshOn] = useState(true);
  const [freshKeepUefi, setFreshKeepUefi] = useState(true);
  // UEFI settings: the release's list for the board (FEATURES.json), and the values to set with a firmware write.
  const [settingsList, setSettingsList] = useState<{ options: SettingOption[] | null; why: string | null; tag: string | null; firmwareVersion: string | null } | null>(null);
  const [flashEdits, setFlashEdits] = useState<Record<string, number>>({});
  const [upgradeFrom, setUpgradeFrom] = useState<'release' | 'file'>('release');
  const [run, setRun] = useState<Run | null>(null);
  const [settings, setSettings] = useState(false);
  /** A page of its own is in front, for an AI assistant or the boot log; the steps or the run stay behind it as they are. */
  const [front, setFront] = useState<'ai' | 'serial' | null>(null);
  const serial = useSerial();
  const [about, setAbout] = useState(false);
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [updating, setUpdating] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(() => { try { return localStorage.getItem('updateDismissed'); } catch { return null; } });
  const worker = useRef<Worker | null>(null);
  /** Control by an assistant (assistant.tsx), made at the end of this function from what the pages know. */
  const assistantRef = useRef<ReturnType<typeof useAssistant> | null>(null);
  /** Ends the wait for the board to come back in MaskROM after USB disk mode failed. */
  const backWait = useRef<(() => void) | null>(null);
  const [way, setWay] = useWriteWay();
  // The board shows its storage as a USB disk already, started from its own menu.
  const [usbShown, setUsbShown] = useState(false);
  const servedTokens = useRef<string[]>([]);
  const etas = useRef(new EtaBoard());
  /** Stop was pressed: what runs between two downloads or writes looks here, since there is nothing to end then. */
  const stopped = useRef(false);
  /** No board in MaskROM mode was found, and a board shows its disk: that is why. */
  const boardDisk = useBoardDisk(run?.result?.help === 'noBoard');
  /** This run has written something, or been told to over MaskROM. */
  const writing = useRef(false);
  // A drive of this computer was written to in this run: its partition table is another one now.
  const driveTouched = useRef(false);
  /** Which loadUpgrade() counts, and the one that runs. */
  const upgradeAsked = useRef(0);
  const upgradeLoad = useRef<Promise<void> | null>(null);
  /** How far its download is. */
  const [upgradeNote, setUpgradeNote] = useState<string | null>(null);
  /** Another board: the image that was loaded, is loading or failed was not for it. */
  const dropUpgrade = () => { upgradeAsked.current++; setUpgrade(null); setUpgradeError(null); };
  /** Counted up to ask Armbian again after an error. */
  const [armbianTry, setArmbianTry] = useState(0);
  const startedAt = useRef(0);
  /** Where the log was saved, or why it was not; said beside the buttons. */
  const [savedLog, setSavedLog] = useState<{ path: string } | { error: string } | null>(null);

  // Simple or Advanced (Settings, masthead); null until the settings are read.
  /** The task "usb-drive": the person may change what is on the storage. */
  const [driveChanges, setDriveChanges] = useState(false);
  const [mode, setModeState] = useState<UiMode | null>(null);
  const [modeAsk, setModeAsk] = useState<string[] | null>(null);
  useEffect(() => {
    api.getSettings().then(async (st) => {
      // Simple mode always uses the Stable firmware and WinPE.
      if (st.uiMode === 'simple' && st.firmwareChannel !== 'stable') await api.setSettings({ firmwareChannel: 'stable' });
      setModeState(st.uiMode);
      loadLists(st.uiMode === 'simple' && st.firmwareChannel !== 'stable');
    });
  }, []);
  useEffect(() => {
    api.boardHere().then((h) => {
      setHere(h);
      if (h.boardId) { setBoardId(h.boardId); setVia('here'); }
    });
  }, []);
  useEffect(() => {
    const look = () => { api.checkUpdate(false).then((r) => { if (r?.state === 'newer') setOffer(r.offer); }); };
    look();
    const timer = setInterval(look, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  const board = boardId ? woaBoard(boardId)! : null;
  // The board's SoC, and whether it takes Windows 11 24H2 and later (ARMv8.1: the TaishanPi 1M's RK3566).
  const soc = board?.soc ?? 'RK3576';
  const armv81 = maxBuild(soc) === null;
  // The Armbian task's targets: the eMMC and a drive of this computer, or on a board without an eMMC (ROCK 4D) the card only.
  const armbianTargetList = board ? armbianTargets(board) : [];
  const restoreTo: ArmbianTarget = armbianTargetList.includes(restorePick) ? restorePick : armbianTargetList[0] ?? restorePick;
  // An update.img is needed: written to the eMMC, or to a card that starts the maker's system.
  const factoryTask = task === 'factory' || task === 'factory-card';
  const restoreTask = task === 'armbian' || factoryTask;
  // The package is checked for where it goes, so the other of the two tasks asks for it again.
  const pickFactoryTask = (id: 'factory' | 'factory-card') => { if (task !== id) { setFactory(null); setFactoryError(null); } setTask(id); };
  // What a whole-disk write erases: Windows and the UEFI firmware, or on a board without them (TaishanPi 1M) the factory system.
  const erasedKey = board && !hasUefi(board) ? 'review.restore.erased.linux' : 'review.restore.erased';
  // What Armbian publishes for the board (its image index), then the chosen image's .sha, .asc and sizes.
  useEffect(() => {
    if ((task !== 'armbian' && !(task === 'windows' && withArmbian)) || !boardId || !ARMBIAN_RESTORE[boardId]) return;
    let live = true;
    setArmbianOffers('looking');
    setArmbian(null);
    api.listArmbian(boardId).then((r) => {
      if (!live) return;
      if ('error' in r) { setArmbianOffers(r); return; }
      setArmbianOffers(r.offers);
      setArmbianId((id) => (id && r.offers.some((o) => o.id === id) ? id : simpleOffers(r.offers).recommended));
    });
    return () => { live = false; };
  }, [task, boardId, withArmbian, armbianTry]);
  useEffect(() => {
    if (task !== 'armbian' || !boardId || !armbianId || !Array.isArray(armbianOffers)) return;
    let live = true;
    setArmbian('looking');
    api.findArmbian(boardId, armbianId).then((r) => { if (live) setArmbian(r); });
    return () => { live = false; };
  }, [task, boardId, armbianId, armbianOffers]);
  const offerList = Array.isArray(armbianOffers) ? armbianOffers : [];
  const simpleArmbian = simpleOffers(offerList);
  // Every image Simple mode offers, on the board maker's kernel (vendor) or the newest mainline (edge).
  const simpleArmbianIds = (['vendor', 'edge'] as const).flatMap((br) => {
    const x = simpleOffers(offerList, br);
    return [...x.desktops.map((o) => o.id), ...(x.cli ? [x.cli.id] : [])];
  });
  // Advanced mode only: Simple mode's pages speak of a board on the USB cable, never of this computer.
  const onBoard = mode === 'advanced' && via === 'here' && !!here?.boardId && here.boardId === boardId;
  // Only for the chip the file was checked for: what a TaishanPi 4M starts, a 3M may not.
  const edition = (windows?.soc === soc ? windows.editions.find((e) => e.index === index) : null) ?? null;
  // UEFI settings set with a firmware write over MaskROM (settings-board.ts withFlashSettings, upgrade-plan.ts).
  const settingWords = useSettingWords();
  const flashKeep = task === 'upgrade' ? keepSettings : task === 'uefi-keep';
  // Not with another project's firmware (TaishanPi 1M): its settings are not edk2-rk3576's.
  const flashPossible = !!boardId && !onBoard && !board?.otherUefi && !!settingsList?.options?.length
    && (task === 'uefi' || task === 'uefi-keep' || (task === 'upgrade' && upgradeFrom === 'release'));
  const flashOn = flashPossible && Object.keys(flashEdits).length > 0;
  // Simple mode's one firmware choice updates, or offers a fresh install when there is nothing to update.
  const installsOrUpdates = mode === 'simple' && !board?.otherUefi && (task === 'upgrade' || task === 'uefi-keep');
  const orFresh = installsOrUpdates ? { orFresh: true } : {};
  const flashSettings = flashOn ? { settings: { options: settingsList!.options!, edits: flashEdits } } : {};
  const fwRelease = releases?.firmware && boardId ? releases.firmware.boards[boardId] : undefined;
  // The release's settings list for the board (FEATURES.json "settings"), for the settings editor and the firmware writes.
  useEffect(() => {
    setFlashEdits({});
    if (!boardId) { setSettingsList(null); return; }
    let live = true;
    api.settingsSchema(boardId).then((sc) => {
      if (!live) return;
      const o = settingOptions(sc.section);
      setSettingsList({ options: typeof o === 'string' ? null : o, why: typeof o === 'string' ? o : null, tag: sc.tag, firmwareVersion: sc.firmwareVersion });
    }).catch(() => { if (live) setSettingsList(null); });
    return () => { live = false; };
  }, [boardId, releases]);
  // What the chosen release's image for the board supports (firmware-features.ts): true, false, or null when
  // neither the release (FEATURES.json) nor the built-in table knows.
  const fwHas = (k: FeatureKey): boolean | null => (board ? hasFeature(releases?.firmware?.features, board.id, k) : null);
  // "Not loaded" is not "not supported": while the list is missing, nothing is called unsupported, and what depends on it waits.
  const driveOk = !!board && driveOffered(board.id, releases?.firmware?.features, api.usbDiskTest === true);
  const fwUnknown = !!board && hasUefi(board) && (!releases?.firmware || !!releases.firmware.features.failed);
  const fwNoWindows = fwHas('windows') === false;
  const fwTag = releases?.firmware?.tier.label ?? '';
  // A board's UEFI firmware from another project (boards.ts otherUefi: the TaishanPi 1M's quartz64_uefi, the 4M's
  // edk2-rk3588), its newest release.
  const otherFw = boardId ? releases?.boardUefi?.[boardId] : undefined;
  // No release of that firmware (none published yet: the TaishanPi 4M's edk2-rk3588 fork): Windows waits for one too,
  // in both modes, since the install needs the firmware on the eMMC and the release is where the app gets it.
  const otherFwUnknown = !!board?.otherUefi && !otherFw && (!releases || !!releases.lists.uefi[board.id]?.failed);
  const otherFwMissing = !!board?.otherUefi && !!releases && !otherFw && !otherFwUnknown;
  // Texts about the kept firmware partitions, by the firmware's layout (other-uefi.ts): quartz64_uefi's two, edk2-rk3588's "uboot".
  const otherKey = (k: string): string => (board?.otherUefi?.layout === 'rk3588' ? `${k}.rk3588` : k);
  // "Windows, HDMI output, ...; off until turned on in the firmware setup: ...; not in it: ...", or null.
  const fwFeatureText = (): string | null => {
    const fs = board ? releases?.firmware?.features.boards[board.id]?.features : undefined;
    if (!fs) return null;
    const sep = t('fwFeatures.sep');
    const on: string[] = []; const off: string[] = []; const no: string[] = [];
    for (const k of FEATURE_KEYS) {
      const v = fs[k];
      if (!v) continue;
      (v.built ? (v.default === 'off' ? off : on) : no).push(t(`feature.${k}`));
    }
    const parts = [on.length ? on.join(sep) : t('fwFeatures.nothing')];
    if (off.length) parts.push(t('fwFeatures.off', { list: off.join(sep) }));
    if (no.length) parts.push(t('fwFeatures.no', { list: no.join(sep) }));
    return parts.join(t('fwFeatures.partSep')) + (releases?.firmware?.features.from === 'builtin' ? t('fwFeatures.builtin') : '');
  };
  const fwFeatureRow = (): Array<[string, string]> => { const x = fwFeatureText(); return x ? [[t('review.fwFeatures'), x]] : []; };

  // Text from edk2-webflash's board list: its English, or this page's Chinese for the same thing.
  const fwText = (b: WoaBoard, tg: WebflashTarget, field: 'label' | 'note' | 'erases' | 'done'): string => {
    if (field === 'label') { const k = `fw.${b.id}.${tg.id}.label`; const own = t(k); return own && own !== k ? own : t(`fw.${tg.id}.label`); }
    const original = (tg[field] as string | undefined) ?? '';
    return lang === 'en' ? original : (t(`fw.${b.id}.${tg.id}.${field}`) || original);
  };
  // The MaskROM steps: edk2-webflash's, or the board's own (boards.ts), in English or this page's Chinese for them.
  const maskromSteps = (b: WoaBoard): string[] => boardMaskrom(b).steps.map((s, i) => (lang === 'en' ? s : t(`maskrom.${b.id}.${i + 1}`) || s));
  const maskromNote = (b: WoaBoard): string | null => { const n = boardMaskrom(b).note; return n ? (lang === 'en' ? n : t(`maskrom.${b.id}.note`)) : null; };
  // Chinese text with a space between Han characters and Latin letters or digits, as the page writes it.
  const spaced = (z: string): string => (lang === 'en' ? z
    : z.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2').replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2'));
  // "the eMMC, an SD card or an NVMe drive", from the board's list (boards.ts).
  const whereText = (targets: WindowsTarget[]): string => {
    const w = targets.map((x) => t(`where.${x}`));
    if (lang === 'en') return w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} or ${w[w.length - 1]}`;
    return spaced(w.length < 2 ? w.join('') : `${w.slice(0, -1).join('、')}或${w[w.length - 1]}`);
  };
  const boardDesc = (b: WoaBoard): string => (b.otherUefi ? t('board.desc.otherUefi', { soc: b.soc, project: b.otherUefi.project, maskrom: t(`board.maskrom.${b.id}`) })
    : !hasUefi(b) ? t('board.desc.linux', { soc: b.soc, maskrom: t(`board.maskrom.${b.id}`) }) : t('board.desc', {
    firmware: t(`board.fw.${b.firmwareStorage}`), where: whereText(b.windowsTargets), maskrom: t(`board.maskrom.${b.maskromEntry}`),
  }));
  const checkText = (e: EditionInfo): string | null => (e.check.level === 'ok' ? null : t(`win.check.${e.check.code}`, e.check.vars));
  // "Windows 10 22H2 (19045)": the release the image's build is (shared/windows-version.ts).
  const unsure = (e: EditionInfo): string | null => {
    const r = e.sure || e.build === null ? undefined : UNSURE_RELEASES[e.build];
    return r ? t(e.build === 22621 ? 'win.unsure.two' : 'win.unsure', { windows: e.build! < 22000 ? '10' : '11', from: r[0], to: r[1] }) : null;
  };
  const versionText = (e: EditionInfo): string => (unsure(e) ? `${unsure(e)} (${e.build})` : e.version ? versionLabel(e.version) : `${e.release ?? t('win.preview')} (${e.build ?? '?'})`);
  // What this version still lacks on the board (versionNotes), as sentences; the NVMe one only where the board takes NVMe.
  const noteTexts = (b: WoaBoard, e: EditionInfo, targets: WindowsTarget[]): string[] =>
    versionNotes(e.version, targets).map((k) => t(k, { version: versionText(e), board: b.name, where: whereText(b.windowsTargets) }));
  // The tier a release came from (Settings): nothing for Stable, a word for the others.
  const tierWord = (tr: ReleaseTier) => (tr.used === 'stable' ? '' : ` (${t(`tier.${tr.used}`)})`);
  const tierNotice = (() => {
    const list = [releases?.firmware && { repo: 'edk2-rk3576', tier: releases.firmware.tier }, releases?.winpe && { repo: 'woa-rockchip', tier: releases.winpe.tier }]
      .filter((x): x is { repo: string; tier: ReleaseTier } => !!x && (x.tier.used !== 'stable' || x.tier.asked !== 'stable'));
    if (list.length === 0) return null;
    const ci = list.some((x) => x.tier.used === 'ci');
    return (
      <Alert isInline variant={ci ? 'custom' : 'warning'} title={t(ci ? 'tier.ci.title' : 'tier.prerelease.title')}>
        <List>{list.map((x) => (
          <ListItem key={x.repo}>{t(x.tier.asked !== x.tier.used ? 'tier.fallback' : `tier.${x.tier.used}.item`, { repo: x.repo, label: x.tier.label, commit: x.tier.commit ?? '' })}</ListItem>
        ))}</List>
      </Alert>
    );
  })();
  // A failed download says what to do, with the system's own words kept for a search.
  const NETWORK = /^net::ERR_[A-Z_]+|fetch failed|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EPIPE|socket hang up/i;
  const errorText = (e: string) => (/^[a-z]+\.[a-z.]+$/.test(e) ? t(e)
    : NETWORK.test(e) ? t('error.network', { code: NETWORK.exec(e)![0] }) : msg(e));

  // The disk after the install (windows-layout.ts). Sizes are typed in GB (GiB); the preview uses the
  // board's usual eMMC size, or the chosen drive's; the plan on the real size is checked again when writing.
  const staged = method === 'stage';
  const gbToBytes = (v: string) => (/^\d+(\.\d+)?$/.test(v.trim()) ? Math.round(Number(v) * 1024) * MiB : NaN);
  // Armbian next to Windows, started by the firmware's "Armbian (U-Boot)" (boards.ts hybrid): on the TaishanPi 3M
  // both on the eMMC, staged over MaskROM; on the ROCK 4D Windows on the NVMe drive and Armbian on an SD card;
  // on the CM5-IO Windows on the eMMC (staged over MaskROM) or the NVMe drive, and Armbian on an SD card.
  const hybridKind = board?.hybrid ?? null;
  const sdKind = hybridOnSd(hybridKind);
  // Offered only when the chosen firmware release can start it (FEATURES.json armbianOnce); with Armbian on an
  // SD card the SPL on the board is still read over MaskROM before anything is written (armbian-once.ts).
  const hybridFirmware = fwHas('armbianOnce') !== false;
  // Windows and Armbian on one eMMC has run end to end on a board (TaishanPi 3M, 2026-11-29); the SD card
  // variants have not: for those Advanced mode's box says experimental, Simple mode adds a short note. Simple mode offers it as
  // "Windows and Armbian" with a short note, on the boards whose layout fits its target (simple-mode.ts).
  const hybridMode = mode === 'advanced' || (mode === 'simple' && !!board && simpleHybrid(board));
  const hybridPossible = hybridMode && !!board && !!hybridKind && !!ARMBIAN_RESTORE[board.id] && task === 'windows' && !onBoard && hybridFirmware
    && (hybridKind === 'one-emmc' ? staged && dest === 'emmc'
      : hybridKind === 'windows-and-sd' ? (staged && dest === 'emmc') || dest === 'nvme'
      // Simple mode on the ROCK 4D: Windows alone goes to the board's NVMe drive through an SD card; choosing
      // "Windows and Armbian" moves it to a drive in an enclosure (simple-mode.ts simpleWindowsTarget).
      : dest === 'nvme' || (mode === 'simple' && dest === 'board-nvme'));
  const hybridNoFirmware = hybridMode && !!board && !!hybridKind && !!ARMBIAN_RESTORE[board.id] && task === 'windows' && !onBoard && !hybridFirmware;
  const hybridOn = hybridPossible && withArmbian;
  const hybridEmmc = hybridOn && hybridKind === 'one-emmc';
  const hybridSd = hybridOn && sdKind;
  // The default system and the boot list's timeout, written into the board's UEFI settings (boot-choice.ts).
  const bootSup = bootSupport(settingsList?.options);
  const pickerTimeout = parseTimeout(pickerSecs, bootSup);
  // Armbian alone with the UEFI firmware kept: boards whose SPL takes the slot request (eMMC), or on the ROCK 4D
  // the request on the SD card (firmware on the SPI NOR flash), and a release that has the one-shot and
  // "Default Boot Entry: Armbian" (without it the board would not start Armbian by itself).
  const keepOffered = task === 'armbian' && !!board && armbianKeepOffered(board, restoreTo) && !onBoard;
  const keepUnknown = fwUnknown || settingsList === null;
  const keepFirmwareOk = keepUnknown || (fwHas('armbianOnce') !== false && !!bootSup?.armbian);
  const armbianKeep = keepOffered && keepFirmwareOk && armbianBoot === 'keep';
  // ROCK 4D: the SPI NOR flash checked and set over MaskROM, then Armbian's whole image onto the SD card here.
  const armbianKeepSd = armbianKeep && restoreTo === 'drive';
  const armbianKeepEmmc = armbianKeep && restoreTo === 'emmc';
  // With one system the firmware shows no list (OsPicker.c WbpPickerShown), so only the default is set.
  const bootValues = hybridOn && hybridDefault ? bootEdits(hybridDefault, pickerTimeout, bootSup) : armbianKeep ? bootEdits('armbian', null, bootSup) : null;
  // SDIO Wi-Fi on in the same settings write, for the boards whose Windows Wi-Fi needs it (sdio-wifi.ts).
  const wifiValues = task === 'windows' ? sdioWifiEdits(board?.id, settingsList?.options) : null;
  const settingsValues = bootValues || wifiValues ? { ...(wifiValues ?? {}), ...(bootValues ?? {}) } : null;
  const bootChoice: BootChoice | null = settingsValues && settingsList?.options
    ? { options: settingsList.options, edits: settingsValues, firmwareVersion: settingsList.firmwareVersion } : null;
  // CM5-IO: Windows staged on the eMMC over MaskROM, Armbian on the SD card, in one job.
  const hybridSdEmmc = hybridSd && dest === 'emmc';
  // Windows to the eMMC over MaskROM: a fresh install writes the release's firmware first (Simple mode always).
  const freshPossible = ((task === 'windows' && dest === 'emmc') || armbianKeepEmmc) && !onBoard && board?.firmwareStorage === 'emmc';
  const fresh = freshPossible && (mode !== 'advanced' || freshOn);
  const freshKeep = mode !== 'advanced' || freshKeepUefi;
  const freshJob = (s: Record<string, Served>) => (fresh && s.fw
    ? { fresh: { image: { url: s.fw.url, size: s.fw.size }, keepSettings: freshKeep, ...(hybridSdEmmc ? { armbianOnce: true } : {}) } } : {});
  const freshPrep = (b: WoaBoard) => (fresh ? [{ id: 'fw', get: () => api.prepareFirmware(b.id) }] : []);
  const freshStage = (): Stage[] => (fresh ? [{ id: 'fw', label: t('run.fw', { tag: fwTag }), percent: null }] : []);
  // From an SD card (board-nvme) Windows takes the whole NVMe drive, whose size is known only on the board.
  const layoutChoice: LayoutChoice | undefined = !staged || layoutMode === 'whole' || hybridEmmc || dest === 'board-nvme' ? undefined : {
    windowsBytes: gbToBytes(winGb), rest, dataLabel, linuxReserveBytes: linuxGb.trim() === '' ? 0 : gbToBytes(linuxGb),
  };
  const layoutDisk = dest === 'emmc' ? (board?.emmc?.bytes ?? null) : (drives?.find((x) => x.device === disk)?.size ?? null);
  const layoutFree = layoutDisk ? freeBytesOf(layoutDisk, dest === 'emmc') : null;
  const layoutMaxWin = layoutFree ? Math.floor((layoutFree - (ESP_MIB + MSR_MIB + 2) * MiB) / MiB) * MiB : null;
  const customPossible = dest !== 'board-nvme' && (layoutMaxWin === null || layoutMaxWin >= MIN_WINDOWS_CHOSEN);
  const layoutPlan = layoutChoice && layoutFree ? planLayout(layoutFree, layoutChoice)
    : layoutChoice && (Number.isNaN(layoutChoice.windowsBytes) || Number.isNaN(layoutChoice.linuxReserveBytes)) ? { problem: 'layout.number' } : null;
  const layoutErr = layoutChoice && (Number.isNaN(layoutChoice.windowsBytes!) || Number.isNaN(layoutChoice.linuxReserveBytes)) ? t('layout.number')
    : layoutPlan && 'problem' in layoutPlan ? (layoutPlan.problem === 'layout.number' ? t('layout.number') : msg(layoutPlan.problem)) : null;
  // Windows 10 already has the classic right-click menu: the option is neither shown nor applied there.
  const isWin10 = edition?.build != null && edition.build < 22000;
  const trimKeys = isWin10 ? TRIM_KEYS.filter((k) => k !== 'classicMenu') : TRIM_KEYS;
  const trimChosen = mode === 'simple' ? (trimSimple ? RECOMMENDED_TRIM : NO_TRIM) : trimPick;
  const trim = isWin10 ? { ...trimChosen, classicMenu: false } : trimChosen;
  // The Rockchip Tools are for RK3576 boards only.
  const toolsBoard = board?.soc === 'RK3576';
  const toolsThere = !!releases?.winpe?.tools && toolsBoard;
  // The RK3576 driver package, installed for the board without asking (driver-package.ts): the WinPE release's,
  // or for Windows 10 the newest release's that has Windows 10 drivers, or the one picked in Advanced mode (driver-releases.ts).
  // Only the releases whose package has drivers for this board (older ones have none for the TaishanPi 1M).
  const driverList = releasesForBoard(releases?.driverReleases ?? [], boardId);
  const driverAuto = defaultDriverRelease(driverList, releases?.winpe?.tag ?? null, edition?.build, boardId);
  const driverTag = mode === 'advanced' && driverPick && driverList.some((r) => r.tag === driverPick) ? driverPick : driverAuto.tag;
  const driverRel = driverList.find((r) => r.tag === driverTag) ?? null;
  const driverNotice = win10Notice(driverRel, edition?.build, boardId);
  const packageThere = driverList.length ? !!driverRel : !!releases?.winpe?.drivers;
  // No release here has a driver package the app can read: the install would stop (main.ts packageDriverFiles).
  const noPackage = !!releases?.driversNeeded && !packageThere;
  const driverFile = driverRel?.file ?? releases?.winpe?.drivers?.file ?? '';
  const driverName = (r: DriverRelease) => (r.kind === 'ci' ? t('drv.name.ci', { label: r.label, date: r.date ?? '' }) : r.label);
  const driverWords = driverRel ? driverName(driverRel) : releases?.winpe?.tier.label ?? '';
  // The install log's first line about the drivers (the board's woa-stage.log gets the package's own stamp).
  const driversLog = () => [...(packageThere ? [t('run.log.drivers', { what: `woa-rockchip ${driverWords}`, file: driverFile })] : [])];
  const kindWords = board ? BOARD_EXTRA_KINDS[board.id].map((k) => t(k)) : [];
  const boardKinds = kindWords.length > 1 ? `${kindWords.slice(0, -1).join(t('drivers.sep'))}${t('drivers.and')}${kindWords[kindWords.length - 1]}` : kindWords.join('');
  const rkTools = rkToolsOn && toolsThere;
  const ehciAsked = task === 'windows' && ehciNeeded(board, edition?.build);
  const ehciOn = ehciAsked && ehciWanted;
  // Charsiu Desktop runs on the NPU: only on boards whose driver package has an NPU driver (boards.ts npu).
  const charsiuThere = !!releases?.charsiu && !!board?.npu;
  const charsiuDesktop = charsiuOn && charsiuThere;
  const skipOn = skip && mode !== 'simple';
  const oobeSkip = mode === 'simple' || oobeSkipPick;
  // Optional drivers (Advanced mode): what the chosen package offers for this board and build, and what is ticked of it.
  const optOffered = mode === 'advanced' && task === 'windows' && packageThere ? optionalFor(driverRel, boardId, edition?.build) : [];
  const optChosen = optPick.filter((d) => optOffered.some((x) => x.dir === d));
  const setup: SetupOptions = { skipSetup: skipOn ? account : null, ssh, sshKey: ssh ? sshKey : '', ...(layoutChoice ? { layout: layoutChoice } : {}),
    ...(anyTrim(trim) ? { trim } : {}), ...(rkTools ? { rkTools: true } : {}), ...(charsiuDesktop ? { charsiuDesktop: true } : {}), ...(hybridSd ? { armbianOnSd: true } : {}),
    ...(hybridOn && hybridDefault === 'armbian' ? { osSetupPending: true } : {}),
    ...(oobeSkip ? {} : { skipOobeUpdates: false }), ...(optChosen.length ? { optionalDrivers: optChosen } : {}) };
  const accountErr = skipOn ? accountProblem(account) : null;
  const passwordMismatch = skipOn && account.password !== password2;
  const keyErr = ssh ? sshKeyProblem(sshKey) : null;
  const hybridChoice = hybridFound && typeof hybridFound === 'object' && 'file' in hybridFound && hybridFound.id === hybridId ? hybridFound : null;
  const armbianMin = hybridChoice ? minArmbianBytes(hybridChoice.imageBytes ?? 0, hybridChoice.desktop) : MIN_ARMBIAN_BYTES;
  // As typed in both modes; Simple mode starts at the recommended split (24 GB, or the image's minimum when larger, below).
  const armbianBytes = gbToBytes(armbianGb);
  const armbianMax = layoutFree ? Math.floor((layoutFree - (ESP_MIB + MSR_MIB + 2) * MiB - MIN_WINDOWS_CHOSEN) / GiB) * GiB : null;
  const hybridErr = !hybridEmmc ? null : Number.isNaN(armbianBytes) ? t('layout.number')
    : armbianBytes < armbianMin ? t('hybrid.size.small', { min: `${(armbianMin / GiB).toFixed(0)} GB` })
      : armbianMax !== null && armbianBytes > armbianMax ? t('hybrid.size.large', { max: `${(armbianMax / GiB).toFixed(0)} GB` }) : null;
  const hybridReady = !hybridOn || (!!hybridChoice && !hybridErr);
  // Simple mode: an image whose minimum is above the untouched 24 GB takes its minimum, as simpleArmbianShare.
  useEffect(() => {
    if (mode === 'simple' && hybridEmmc && hybridChoice && armbianGb === String(SIMPLE_ARMBIAN_GB))
      setArmbianGb(String(simpleArmbianShare(armbianMin) / GiB));
  }, [mode, hybridEmmc, hybridChoice, armbianMin, armbianGb]);
  // Armbian's share of a shared eMMC, in both modes.
  const hybridSizeGroup = hybridEmmc && (
    <FormGroup label={t('hybrid.size')} fieldId="hybrid-size" isRequired>
      {armbianMax !== null && armbianMax > armbianMin && (
        <>
          <Slider id="hybrid-slider" value={Number.isNaN(armbianBytes) ? armbianMin / GiB : armbianBytes / GiB} min={Math.floor(armbianMin / GiB)} max={Math.floor(armbianMax / GiB)} step={1}
            showBoundaries={false} onChange={(_e, v) => setArmbianGb(String(Math.round(v)))} aria-label={t('hybrid.size')} />
          {/* Our own end labels: the slider's boundary labels were clipped to their first digit. */}
          <Flex id="hybrid-slider-ends" justifyContent={{ default: 'justifyContentSpaceBetween' }} className="muted">
            <FlexItem>{`${Math.floor(armbianMin / GiB)} GB`}</FlexItem>
            <FlexItem>{`${Math.floor(armbianMax / GiB)} GB`}</FlexItem>
          </Flex>
        </>
      )}
      <TextInput id="hybrid-size" value={armbianGb} onChange={(_e, v) => setArmbianGb(v)} type="text" inputMode="decimal" validated={hybridErr ? 'error' : 'default'} />
      <FormHelperText><HelperText><HelperTextItem variant={hybridErr ? 'error' : 'default'}>{hybridErr
        ?? t('hybrid.size.help', { min: `${(armbianMin / GiB).toFixed(0)} GB`, max: armbianMax === null ? '?' : `${Math.floor(armbianMax / GiB)} GB` })}</HelperTextItem></HelperText></FormHelperText>
    </FormGroup>
  );
  const setupOk = !accountErr && !passwordMismatch && !keyErr && !layoutErr && hybridReady;
  useEffect(() => {
    if (!hybridOn || !boardId || !hybridId) { setHybridFound(null); return; }
    let live = true;
    setHybridFound('looking');
    api.findArmbian(boardId, hybridId).then((r) => { if (live) setHybridFound(r); });
    return () => { live = false; };
  }, [hybridOn, boardId, hybridId, armbianTry]);

  // An image no eMMC of this board holds while it is installed (TaishanPi 1M), said when it is chosen.
  const imageLimit = board && task === 'windows' && method === 'stage' ? largestImage(board, dest) : null;
  const imageTooBig = windows && imageLimit && windows.imageSize > imageLimit.bytes
    ? t('win.tooBig', { board: board!.name, have: formatBytes(windows.imageSize), max: formatBytes(imageLimit.bytes), emmc: imageLimit.emmcGB }) : null;
  const refreshDisks = () => refreshDrives(hybridOnSd(board?.hybrid ?? null) && withArmbian ? SD_MIN : diskMin(dest));
  const refreshDrives = (min = 600e6) => {
    setDrives(null);
    api.listDrives(min).then((dl) => {
      const before = listedDrives.current;
      const now = listedDrives.current = dl.targets.filter((x) => !x.disabled);
      // A choice stays only while its device name still means the same drive.
      const kept = (dev: string | null) => {
        const was = before.find((x) => x.device === dev), is = now.find((x) => x.device === dev);
        if (!is) return null;
        return was && (was.id && is.id ? driveDifference(was.id, is.id) !== null : was.description !== is.description || was.size !== is.size) ? null : dev;
      };
      setStick(kept); setDisk(kept); setSdDrive(kept);
      setDrives(now);
    });
  };
  /** Which drive the page shows under this path: a write goes to that one or to none. */
  const shownDrive = (dev: string | null) => drives?.find((x) => x.device === dev)?.id ?? null;
  /** A drive by its name, size and device: two readers of one maker have the same name. */
  const driveName = (dev: string | null): string | null => {
    const x = drives?.find((y) => y.device === dev);
    return x ? `${x.description} (${sizeWords(x.size)}, ${x.device})` : dev;
  };
  /** Under a drive's name: its device, the volumes the computer has open on it, and what to look out for. */
  const driveNote = (x: Target, nvme = false): React.ReactNode => (
    <>
      {x.mountpoints.length ? t('drive.volumes', { device: x.device, list: x.mountpoints.join(', ') }) : x.device}
      {/* An NVMe drive is always larger than a card. */}
      {x.warning && !(nvme && /^This drive is larger/.test(x.warning)) && <HelperText><HelperTextItem variant="warning" className="drive-warning">{msg(x.warning)}</HelperTextItem></HelperText>}
    </>
  );
  const onPc = task === 'windows' && dest !== 'emmc';
  const diskChoices = (drives ?? []).filter((x) => x.size >= diskMin(dest));
  // Written to an SD card or USB drive of this computer, not to the board: Armbian on a card, the SD card firmware.
  const driveTask = (task === 'armbian' && restoreTo === 'drive') || task === 'uefi-sd' || task === 'factory-card';
  // Whether the chosen job reads or writes the board over MaskROM, in part or whole.
  const maskromJob = board && task ? maskromFunction({ task, onBoard, toDrive: driveTask, windowsToDrive: onPc,
    boardFirst: (driveTask && armbianKeepSd) || (onPc && hybridSd), hybrid: hybridOn, built: method === 'host', keep: armbianKeep }) : null;
  const needsMaskrom = maskromJob !== null;
  const loaderJob = board && maskromJob ? { board: board.id, fn: maskromJob } : undefined;
  // The built-in list until the catalog was read; the main process checks the same one again.
  const gate = releases?.windowsGate ?? BUILT_IN_GATE;
  // Without `rockusb` (Windows on Arm) there is no way to a board on Windows, whatever the table says.
  const maskromOffHere = !!board && maskromJob !== null && ((WIN_HOST && !api.rockusb) || maskromOff(api.platform, maskromJob, board.id, api.rockusb?.test, gate.open));
  const loaderModeOff = !!board && maskromOff(api.platform, 'loader-mode', board.id, api.rockusb?.test, gate.open);
  const closed = gate.closed.find((c) => c.fn === maskromJob && c.board === board?.id);
  // Built on this PC is off, but the board may install it itself: the note says that instead of naming other systems.
  // The ROCK 4D's Armbian card: only the part on the board is off, the card alone can be written.
  const offNote = !closed && armbianKeepSd ? 'maskrom.off.card' : closed ? 'maskrom.closed' : maskromJob === 'windows-built' && !!board && !maskromOff(api.platform, 'windows-emmc', board.id, api.rockusb?.test, gate.open) ? 'maskrom.off.built' : 'maskrom.off';
  // A test build does not show what nobody may try yet.
  const factoryShown = !(board && api.rockusb?.test === 'build' && maskromOff(api.platform, 'factory', board.id, 'build', gate.open));
  const partsShown = !(board && api.rockusb?.test === 'build' && maskromOff(api.platform, 'partitions', board.id, 'build', gate.open));
  // USB disk mode: what writes the whole system to the eMMC over MaskROM, where the board's firmware is known to have it.
  const usbJob = !!board && !onBoard && needsMaskrom && !maskromOffHere && !onPc && !driveTask && (task === 'windows' || task === 'armbian')
    && usbOffered(board.id, task === 'armbian' && !armbianKeep, fwHas('usbDiskWrite'));
  const usbFirst = usbJob && way === 'auto';
  // The firmware and its settings cannot be written from there, so only what leaves them alone.
  const shownOffered = usbJob && task === 'windows' && !hybridOn;
  const fromShown = usbFirst && shownOffered && usbShown;
  // A board whose Armbian task has only the card (ROCK 4D): no radio is clicked, so list the drives here.
  const cardOnly = (task === 'armbian' && !!board && !board.emmc) || task === 'factory-card';
  useEffect(() => {
    if (cardOnly) { setStick(null); refreshDrives(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardOnly, boardId]);
  const sdRelease = releases?.firmware && boardId ? releases.firmware.sdcard?.[boardId] : undefined;

  /** The file was checked for one chip (24H2 and later need newer cores, the RK3588 23H2): on a board with another it is chosen, and checked, again. */
  const dropWindows = (b: WoaBoard) => {
    if (!windows || windows.soc === b.soc) return;
    setWindows(null); setIndex(null);
    setWindowsError(t('win.otherBoard', { file: windows.fileName, board: b.name }));
  };
  // A board whose Windows goes onto a drive (ROCK 4D): nobody clicks a place, so the drives are listed when the page is there.
  useEffect(() => {
    if (mode === 'advanced' && onPc && drives === null) refreshDisks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, onPc, boardId]);

  const chooseWindows = async (pick: () => Promise<WindowsChoice | { error: string } | null>) => {
    setWindowsError(null);
    const r = await pick();
    if (!r) return;
    if ('error' in r) { setWindowsError(errorText(r.error)); setWindows(null); setIndex(null); return; }
    setWindows(r);
    if (!localePicked.current) {
      const locale = defaultLanguage(api.systemLocale, [...new Set(r.editions.flatMap((e) => e.languages))]);
      setAccount((a) => ({ ...a, locale }));
    }
    // 22H2 and 23H2 first; a release run less on these boards (21H2) only when there is nothing else.
    const clean = r.editions.filter((e) => !e.refuse && e.version?.tested === 'tested');
    const ok = clean.length ? clean : r.editions.filter((e) => !e.refuse);
    const pro = ok.find((e) => /\bpro\b/i.test(e.name) && !/workstation|education/i.test(e.name));
    setIndex((pro ?? ok[0])?.index ?? null);
  };

  const chooseDrivers = async () => {
    setDriversError(null);
    const r = await api.pickDrivers();
    if (!r) return;
    if ('error' in r) { setDriversError(errorText(r.error)); return; }
    setDrivers(r);
  };

  // --- running -----------------------------------------------------------------
  const update = (f: (r: Run) => Run) => setRun((cur) => (cur ? f(cur) : cur));
  // A patch without an eta drops the old one: the bar moved on to something else.
  const setStage = (id: string, patch: Partial<Stage>) => update((r) => ({ ...r, stages: r.stages.map((s) => (s.id === id ? { ...s, eta: undefined, ...patch } : s)) }));
  const etaFor = (id: string, done: number, total: number): string | undefined => {
    const m = etaMessage(etas.current.update(id, done, total));
    return m ? t(m.key, { n: m.n }) : undefined;
  };
  const addLog = (line: string) => update((r) => ({ ...r, log: [...r.log.slice(-5000), line] }));
  const noteWifiSetting = () => update((r) => (r.audit && !r.audit.leftOut.some((x) => x.why === 'setting')
    ? { ...r, audit: { ...r.audit, leftOut: [...r.audit.leftOut, { what: 'audit.what.wifi', why: 'setting', detail: 'SDIO Wi-Fi' }] } } : r));
  const finish = (result: Run['result']) => { etas.current.clear(); update((r) => ({ ...r, result, confirm: null, started: r.started ?? startedAt.current, ended: Date.now(), stages: r.stages.map((s) => ({ ...s, eta: undefined })) })); };

  const withProgress = async <R,>(id: string, fn: () => Promise<R>): Promise<R> => {
    const off = api.onProgress((p: JobProgress) => {
      if (p.stage === 'write' || p.stage === 'verify') driveTouched.current = true;
      setStage(id, {
        percent: p.total > 0 ? Math.min(100, Math.floor((p.bytes * 100) / p.total)) : 0,
        note: t(`progress.${p.stage}`, { done: formatBytes(p.bytes), total: formatBytes(p.total) }),
        eta: etaFor(`${id}.${p.stage}`, p.bytes, p.total),
      });
    });
    try { return await fn(); } finally { off(); }
  };

  const resultOf = (r: JobResult | WorkerResult, okTitle: string, next?: string[]): Run['result'] => {
    if (r.ok) {
      let text: string | undefined;
      let few = false;
      if ('usb' in r && r.usb && 'speed' in r.usb) text = t('usb.done', { size: formatBytes(r.usb.bytes), speed: formatBytes(r.usb.speed) }) + (r.usb.restarts ? '' : ` ${t('usb.restart')}`);
      else if ('checks' in r && r.checks) {
        const c = r.checks;
        const head = c.headBytes ? `${t('result.samples.head', { size: formatBytes(c.headBytes) })} ` : '';
        // The loader answers past 32 MiB with filler (0xCC) on purpose: nothing was compared there (maskrom-regions.ts).
        few = (c.filler + c.unsure) * 2 > c.samples;
        if (few) addLog(`${c.matched} of ${c.samples} samples equal, ${c.filler} came back as 0xCC filler, ${c.unsure} not readable or different.`);
        text = few ? head + t(task === 'windows' ? 'result.few.text' : 'result.few.text.other') : head + (c.samples === 0 ? '' : c.matched === c.samples
          ? t('result.samples.all', { n: c.samples })
          : t('result.samples.some', { m: c.matched, n: c.samples, k: c.filler + c.unsure, filler: c.filler ? t('result.samples.filler', { n: c.filler }) : '' }));
      }
      return { ok: true, title: okTitle, ...(few ? { few } : {}), ...(text ? { text } : {}), ...(next ? { next } : {}) };
    }
    return { ok: false, title: errorText(r.reason), reason: r.reason, ...('partly' in r && r.partly ? { partly: r.partly } : {}), ...('detail' in r && r.detail ? { detail: r.detail } : {}),
      ...(/^The board does not answer over USB any more/.test(r.reason) ? { help: 'stuck' as const } : /^No board in MaskROM mode was found|^The board is connected, but another program|^The board did not switch from Loader mode|^The board is in Loader mode, which/.test(r.reason) ? { help: 'noBoard' as const }
        : /^The board was disconnected/.test(r.reason) || /LIBUSB_ERROR_NO_DEVICE/.test('detail' in r && r.detail ? r.detail : '') ? { help: 'gone' as const } : {}) };
  };

  const noteAudit = (r: { ok: boolean; audit?: InstallAudit; missing?: string[] }) => {
    if (r.ok) update((x) => ({ ...x, ...(r.audit ? { audit: r.audit } : {}), ...(r.missing ? { missing: r.missing } : {}) }));
  };

  const STAGE_NEXT = ['next.stage.1', 'next.stage.2', 'next.stage.3', 'next.stage.4'].map((k) => t(k));

  /** Ends the run when Stop was pressed; true then. */
  const stopHere = (): boolean => {
    if (stopped.current) finish({ ok: false, title: t(writing.current ? 'result.cancelled.between' : 'result.cancelled.before'), reason: writing.current ? 'Cancelled.' : 'Stopped before writing. Nothing was written.' });
    return stopped.current;
  };

  const startMaskrom = async (jobFor: (served: Record<string, Served>, extras: ExtraFile[]) => WoaJob,
    prep: Array<{ id: string; get: () => Promise<Served | { error: string }> }>, extras: ExtrasWanted | null, onWritten?: () => Promise<void>) => {
    if (maskromOffHere) { finish({ ok: false, title: errorText(MASKROM_OFF) }); return; }
    const served: Record<string, Served> = {};
    for (const p of prep) {
      setStage(p.id, { percent: 0, note: t('run.starting') });
      const s = await withProgress(p.id, p.get);
      if (stopHere()) { if ('token' in s) api.releaseServed(s.token); return; }
      if ('error' in s) { finish({ ok: false, title: errorText(s.error), reason: s.error }); return; }
      served[p.id] = s;
      servedTokens.current.push(s.token);
      setStage(p.id, { percent: 100, note: `${s.name}, ${formatBytes(s.size)}` });
    }
    let extraFiles: ExtraFile[] = [];
    if (extras && (extras.ssh || extras.drivers || extras.chrome || extras.rkTools || extras.charsiu || extras.boardId || extras.ehci)) {
      setStage('extras', { percent: 0, note: t('run.starting') });
      const x = await withProgress('extras', () => api.prepareExtras(extras));
      if ('token' in x && x.token) servedTokens.current.push(x.token);
      if (stopHere()) return;
      if ('error' in x) { finish({ ok: false, title: errorText(x.error), reason: x.error }); return; }
      extraFiles = x.files;
      if (x.audit) { const audit = x.audit; update((r) => ({ ...r, audit })); }
      if (extras.boardId) addLog(t('run.log.drivers', { what: `woa-rockchip ${driverWords}`, file: driverFile }));
      setStage('extras', { percent: 100, note: formatBytes(extraFiles.reduce((a, f) => a + f.size, 0)) });
    }
    // The chosen board's SoC loader (rk3576 or rk356x, maskrom/loaders.ts); a MaskROM job always has a board.
    const loader = await api.getLoader(board!.loader, loaderJob);
    if (stopHere()) return;
    if ('error' in loader) { finish({ ok: false, title: t('result.loader'), detail: loader.error }); return; }
    const settingsNow = await api.getSettings();
    if (stopHere()) return;
    const job = jobFor(served, extraFiles);
    if (job.kind === 'firmware' || job.kind === 'whole' || job.kind === 'armbian-keep' || job.kind === 'factory' || job.kind === 'upgrade' || job.kind === 'settings') job.resetAfter = settingsNow.resetAfterMaskrom;
    const chip = board!;
    const at = (p: string) => new URL(p, document.baseURI).href;
    let vmTold = false;
    /** After USB disk mode failed: wait until the board is in MaskROM, then write everything again that way. */
    const goBack = (usb: { cause: Cause; boot: boolean; ended: boolean; capacity: number; heads: string[] }) => {
      let live = true;
      const id = setInterval(() => {
        look(chip.maskromPid).then((s) => {
          if (!live || s.kind !== 'ready') return;
          backWait.current?.();
          run_(null, usb.heads.length ? { capacity: usb.capacity, heads: usb.heads } : undefined);
        }).catch(() => {});
      }, 1500);
      backWait.current = () => { live = false; clearInterval(id); backWait.current = null; };
      etas.current.clear();
      update((r) => ({ ...r, confirm: null, usb: { back: { say: FALLBACK[usb.cause].say, boot: usb.boot, ended: usb.ended, vm: vmTold } },
        stages: r.stages.map((s) => (['board', 'write', 'check'].includes(s.id) ? { ...s, percent: null, note: undefined, eta: undefined } : s)) }));
    };
    const run_ = (usbWay: { shown: boolean } | null, confirmed?: { capacity: number; heads: string[] }) => {
    const w = new Worker(api.testWorker ?? 'woa-worker.js', { type: 'module' });
    worker.current = w;
    if (!usbWay) update((r) => (r.usb ? { ...r, usb: { ...r.usb, back: null } } : r));
    w.onmessage = (e: MessageEvent<WoaWorkerEvent>) => {
      const m = e.data;
      if (m.type === 'log') addLog(m.line);
      else if (m.type === 'usb-tell') { const key = m.key; vmTold ||= key === 'usb.wait.vm'; update((r) => ({ ...r, usb: { ...r.usb, tell: key } })); if (key.startsWith('usb.wait')) setStage('board', { percent: 100, note: t('run.connected') }); }
      else if (m.type === 'usb-code') { const code = m.code; update((r) => ({ ...r, usb: { ...r.usb, code } })); }
      else if (m.type === 'usb-stage') {
        writing.current = true;
        if (m.stage === 'firmware') setStage('board', { percent: null, note: t('usb.stage.firmware') });
        else {
          // The disk is there: only what is worth knowing during the write stays.
          update((r) => ({ ...r, usb: { ...(r.usb?.tell === 'usb.usb2' ? { tell: r.usb.tell } : {}) } }));
          setStage('board', { percent: 100, note: t('run.connected') });
          if (m.stage === 'check') setStage('write', { percent: 100, note: t('run.written') });
          setStage(m.stage, { note: t(`usb.stage.${m.stage}`) });
        }
      } else if (m.type === 'stage') {
        if (m.stage === 'write') writing.current = true;
        if (m.stage === 'write' || m.stage === 'check' || m.stage === 'reset') setStage('board', { percent: 100, note: t('run.connected') });
        if (m.stage === 'check') setStage('write', { percent: 100, note: t('run.written') });
        const target = m.stage === 'write' ? 'write' : m.stage === 'check' || m.stage === 'reset' ? 'check' : 'board';
        setStage(target, { note: t(m.stage === 'probe' && board && !board.emmc ? 'stage.probe.spinor' : `stage.${m.stage as RegionStage}`) });
      } else if (m.type === 'progress') {
        const bar = m.of ?? 'write';
        setStage(bar, { percent: Math.min(100, Math.floor((m.done * 100) / Math.max(1, m.total))), note: t('run.of', { done: formatBytes(m.done), total: formatBytes(m.total) }), eta: etaFor(bar, m.done, m.total) });
      } else if (m.type === 'backup') {
        api.saveNvdata(m.boardId as BoardId, m.data).then((r) => {
          if ('path' in r) addLog(t('upgrade.backupSaved', { path: r.path }));
          w.postMessage({ type: 'woa-backup-saved', path: 'path' in r ? r.path : null, ...('error' in r ? { error: r.error } : {}) } satisfies WoaWorkerRequest);
        });
      } else if (m.type === 'pre-backup') {
        api.saveBeforeWrite(m.boardId as BoardId, m.files, m.notes).then((r) => {
          if ('path' in r) { const path = r.path; update((x) => ({ ...x, backup: path })); addLog(t(board?.spi ? 'backup.where.spinor' : 'backup.where', { path })); }
          w.postMessage({ type: 'woa-backup-saved', path: 'path' in r ? r.path : null, ...('error' in r ? { error: r.error } : {}) } satisfies WoaWorkerRequest);
        });
      } else if (m.type === 'settings-read') {
        setStage('board', { percent: 100, note: t('run.settings.read') });
        setStage('edit', { note: t('run.settings.waiting') });
        const l = settingsList;
        update((r) => ({ ...r, settings: { read: m.read, options: l?.options ?? null, why: l?.why ?? null, release: { tag: l?.tag ?? null, firmwareVersion: l?.firmwareVersion ?? null } } }));
      } else if (m.type === 'planned') {
        update((r) => ({ ...r, confirm: m.summary as Run['confirm'] }));
      } else if (m.type === 'result') {
        w.terminate();
        worker.current = null;
        const failedUsb = !m.result.ok && m.result.usb && 'cause' in m.result.usb ? m.result.usb : null;
        if (failedUsb) { goBack(failedUsb); return; }
        // The settings write was skipped (a store the app does not write): SDIO Wi-Fi stays as it was.
        const boot = m.result.ok && job.kind !== 'armbian-keep' ? (m.result.summary as { boot?: { skipped: string | null } } | null)?.boot : undefined;
        if (wifiValues && boot?.skipped) noteWifiSetting();
        // By hand while the board restarts: without it neither WinPE nor Windows starts.
        const byHand = m.result.ok && (m.result.summary as { acpi?: AcpiState } | null)?.acpi?.state === 'by-hand' ? [t('next.acpi')] : [];
        const wroteFresh = m.result.ok && !!(m.result.summary as { fresh?: unknown } | null)?.fresh;
        const wroteSettings = m.result.ok && (m.result.summary as { written?: boolean } | null)?.written === true;
        if (m.result.ok && onWritten) {
          // The run goes on (the Armbian card): the MaskROM part is done.
          update((r) => ({ ...r, stages: r.stages.map((s) => (['board', 'write', 'check'].includes(s.id) ? { ...s, percent: 100 } : s)) }));
          onWritten().catch((e: unknown) => finish({ ok: false, title: errorText(String((e as Error)?.message ?? e)) }));
          return;
        }
        const done = resultOf(m.result, job.kind === 'stage' ? t('result.staged') : job.kind === 'vhd' ? t('result.hostEmmc')
          : wroteFresh ? t('result.firmware') : job.kind === 'upgrade' ? t('result.upgrade')
          : job.kind === 'settings' ? t(wroteSettings ? 'result.settings' : 'result.settings.none')
          : job.kind === 'whole' ? t('result.restore.armbian') : job.kind === 'armbian-keep' ? t('result.armbianKeep')
          : job.kind === 'factory' ? t('result.restore.factory') : t('result.firmware'),
          wroteFresh ? [fwText(board!, firmwareTargets(board!).find((x) => x.id === 'uefi')!, 'done'), t('s.fresh.next')]
          : job.kind === 'stage' ? [...byHand, ...STAGE_NEXT] : job.kind === 'vhd' ? [...byHand, t('next.hostEmmc')]
          : job.kind === 'armbian-keep' ? [t('next.armbianKeep.1'), t('next.armbianKeep.2'), t('next.armbianKeep.3')] : undefined);
        finish(done);
        // The virtual disk is many GB: not kept until the result page is closed.
        if (job.kind === 'vhd') api.releaseServed(job.vhd.url.split('/').pop()!);
        if (m.result.ok) update((r) => ({ ...r, stages: r.stages.map((s) => ({ ...s, percent: 100 })) }));
      }
    };
    w.onerror = (e) => { finish({ ok: false, title: t('result.workerStopped'), detail: e.message }); w.terminate(); };
    // A session from the board's menu leaves the firmware and its settings alone; the way back writes all of the job.
    const { fresh: _fresh, boot: _boot, ...kept } = job as Extract<WoaJob, { kind: 'stage' }>;
    startWorker(w, { type: 'woa-start', job: usbWay?.shown ? kept as WoaJob : job, moduleUrl: at('wasm/rkdeveloptool.js'), wasmUrl: at('wasm/rkdeveloptool.wasm'), loaderUrl: loader.url, loaderMode: loader.loaderMode,
      ...(confirmed !== undefined ? { confirmed } : {}) }, usbWay);
    };
    run_(usbFirst && (job.kind === 'stage' || job.kind === 'vhd' || job.kind === 'armbian-keep' || job.kind === 'whole') ? { shown: fromShown } : null);
  };

  const answer = async (ok: boolean) => {
    update((r) => ({ ...r, confirm: null }));
    const w = worker.current;
    // The question can have been open for hours: the chosen file is compared once more before anything is erased.
    const own = upgrade && upgrade !== 'loading' ? [upgrade.served.token] : [];
    const why = ok ? await api.servedProblem([...servedTokens.current, ...own]).catch(() => null) : null;
    if (worker.current !== w) return;
    if (ok && !why) writing.current = true;
    w?.postMessage({ type: 'woa-confirm', ok: ok && !why, ...(why ? { why } : {}) } satisfies WoaWorkerRequest);
  };

  const storageWord = (b: WoaBoard, tk: Task) => t(tk !== 'windows' && b.firmwareStorage === 'spinor' ? 'storage.spinor' : 'storage.emmc');

  // The staged install over MaskROM: its stages, then the job (WinPE, the image, extras, Armbian on the eMMC).
  const windowsStages = (): Stage[] => [
    ...freshStage(),
    { id: 'winpe', label: t(releases?.winpe?.fromIso ? 'run.winpe.iso' : 'run.winpe', { tag: releases?.winpe?.tier.label ?? '' }), percent: null },
    { id: 'image', label: t('run.image', { file: windows!.fileName }), percent: null },
    ...(ssh || drivers || trim.chrome || rkTools || charsiuDesktop || packageThere || ehciOn ? [{ id: 'extras', label: t('run.extras'), percent: null }] : []),
    ...(hybridEmmc ? [{ id: 'armbian', label: t('run.restore.armbian'), percent: null }] : []),
    { id: 'board', label: t('run.board'), percent: null },
    { id: 'write', label: t('run.write'), percent: 0 },
    { id: 'check', label: t('run.check'), percent: null },
  ];
  /** What goes onto the staging volume beside the image: drivers, their firmware, tools. */
  const extrasFor = (b: WoaBoard, ed: EditionInfo): ExtrasWanted => ({ ssh, drivers: drivers?.token ?? null, chrome: trim.chrome, rkTools, charsiu: charsiuDesktop, ...(packageThere || releases?.driversNeeded !== false ? { boardId: b.id, build: ed.build ?? undefined, target: 'emmc' as const, wifiSetting: !!wifiValues, ...(optChosen.length ? { optional: optChosen } : {}), ...(driverRel ? { driverTag: driverRel.tag } : {}) } : {}), ...(ehciOn ? { ehci: { boardId: b.id, build: ed.build! } } : {}) });
  /** Stage Windows on the eMMC over MaskROM; `onWritten` runs after a good write instead of ending the run. */
  const stageWindows = async (b: WoaBoard, onWritten?: () => Promise<void>) => {
    const ed = edition!;
    const hash = await withProgress('image', () => api.hashWindows(windows!.token));
    if (stopHere()) return;
    if ('error' in hash) { finish({ ok: false, title: errorText(hash.error), reason: hash.error }); return; }
    await startMaskrom((s, extras) => ({
      kind: 'stage', boardId: b.id, appVersion: api.version, spotCheck: true, resetAfter: true, setup, extras,
      winpe: { url: s.winpe.url, size: s.winpe.size },
      image: { url: s.image.url, size: s.image.size, extents: windows!.extents, name: windows!.imageName, imageSize: windows!.imageSize,
        sha256: hash.sha256, index: ed.index, edition: ed.name, build: ed.build ?? 0 },
      ...(hybridEmmc && s.armbian ? { armbian: { url: s.armbian.url, size: s.armbian.size, partitionBytes: armbianBytes, label: hybridChoice?.file ?? s.armbian.name } } : {}),
      // With the firmware written here the default system goes into its settings; else the board's (hybridEmmc).
      // SDIO Wi-Fi is set the same way on every install of those boards.
      ...((hybridEmmc || (fresh && hybridSdEmmc) || wifiValues) && bootChoice ? { boot: bootChoice } : {}),
      ...freshJob(s),
    }), [
      ...freshPrep(b),
      { id: 'winpe', get: () => api.prepareWinpe(windows!.token, b.id, ehciOn) },
      { id: 'image', get: () => api.serveWindows(windows!.token) },
      ...(hybridEmmc ? [{ id: 'armbian', get: () => api.prepareArmbian(b.id, hybridId!) }] : []),
    ], extrasFor(b, ed), onWritten);
  };

  // Every failure ends on the run page with Try again, never in a run that waits for nothing.
  const start = () => { startedAt.current = Date.now(); stopped.current = false; writing.current = false; driveTouched.current = false; setSavedLog(null); return (assistantRef.current?.makeWay() ?? Promise.resolve()).then(startJob).catch((e: unknown) => {
    const reason = String((e as Error)?.message ?? e);
    setRun((r) => ({ ...(r ?? { title: t('run.stopped'), stages: [], log: [], confirm: null }), confirm: null,
      result: { ok: false, title: errorText(reason), reason } }));
  }); };
  const startJob = async () => {
    if (!board || !task) return;
    // The firmware image of a choice that was given up may still be loading, and one job runs at a time.
    if (upgradeLoad.current) { dropUpgrade(); api.cancel(); await upgradeLoad.current; }
    // Before any download: this computer cannot do the MaskROM part (shared/maskrom-host.ts).
    if (maskromOffHere) throw new Error(MASKROM_OFF);
    // The Partitions page has its own runs, one per thing done there.
    if (task === 'partitions') { setTools(true); return; }
    if (driveTask) {
      const isArmbian = task === 'armbian';
      setRun({ title: isArmbian ? t('run.drive.armbian') : t(factoryTask ? 'run.drive.factory' : 'run.drive.uefi'), log: [], confirm: null, result: null,
        stages: [
          // ROCK 4D, firmware kept: as the hybrid's first step, the SPL read and "Default Boot Entry" set to Armbian.
          ...(armbianKeepSd ? [{ id: 'board', label: t('run.hybridSd.check', { board: board.name }), percent: null }] : []),
          { id: 'write', label: isArmbian ? t('run.drive.armbian.stage') : t(factoryTask ? 'run.drive.factory.stage' : 'run.drive.uefi.stage'), percent: 0 },
        ] });
      if (armbianKeepSd) {
        const c = await checkArmbianOnce(board, 'board', true, bootChoice, true);
        if (!c.ok) { finish(resultOf(c, '')); return; }
        setStage('board', { percent: 100, note: t('run.keepSd.checked') });
      }
      const r = await withProgress('write', () => api.writeDrive(isArmbian
        ? { kind: 'armbian', board: board.id, id: armbianId!, device: stick!, drive: shownDrive(stick) }
        : task === 'factory-card' ? { kind: 'factory-card', board: board.id, token: factory!.token, device: stick!, drive: shownDrive(stick) } : { kind: 'uefi-sd', board: board.id, device: stick!, drive: shownDrive(stick) }));
      finish(resultOf(r, armbianKeepSd ? t('result.keepSd') : isArmbian ? t('result.drive.armbian') : t(factoryTask ? 'result.drive.factory' : 'result.drive.uefi'),
        armbianKeepSd ? [t('next.drive.format'), t('next.keepSd.1', { board: board.name }), t('next.armbianKeep.2'), t('next.hybridSd.keep')]
          : task === 'factory-card' ? [t('next.factoryCard.1', { board: board.name }), t('next.drive.format')] : [t('next.drive.format'), t(`next.drive.${board.sdBoot}`, { board: board.name })]));
      return;
    }
    if (task === 'stick') {
      setRun({ title: t('run.stick'), log: [], confirm: null, result: null, stages: [{ id: 'write', label: t('run.stick.stage'), percent: 0 }] });
      const r = await withProgress('write', () => api.writeWinpeStick(stick!, shownDrive(stick), board.id));
      finish(resultOf(r, t('result.stick'), [t('next.stick.1'), t('next.stick.2')]));
      return;
    }
    if (task === 'windows' && hybridSd) { await startHybridSd(board); return; }
    if (task === 'windows' && (dest !== 'emmc' || method === 'host')) {
      const req = { target: dest, boardId: board.id, windowsToken: windows!.token, index: index!, setup, drivers: drivers?.token ?? null, ...(driverRel ? { driverTag: driverRel.tag } : {}) };
      if (method === 'host') {
        setRun({ title: t('run.host'), log: driversLog(), confirm: null, result: null, stages: [
          { id: 'build', label: dest === 'emmc' ? t('run.host.vhd') : t('run.host.disk'), percent: null },
          ...(dest === 'emmc' ? [...freshStage(), { id: 'board', label: t('run.board'), percent: null }, { id: 'write', label: t('run.write'), percent: 0 }, { id: 'check', label: t('run.check'), percent: null }] : []),
        ] });
        if (dest !== 'emmc') driveTouched.current = true;
        const off = api.onProgress((p) => { if (p.note) addLog(p.note); setStage('build', { note: p.note ?? t(`progress.${p.stage}`, { done: formatBytes(p.bytes), total: formatBytes(p.total) }) }); });
        const r = await api.hostBuild({ ...req, wifiSetting: dest === 'emmc' && !!wifiValues, target: dest as HostBuildRequest['target'], ...(dest !== 'emmc' ? { device: disk!, drive: shownDrive(disk) } : {}) }).finally(off);
        if (!r.ok) { finish({ ok: false, title: errorText(r.reason), ...(r.detail ? { detail: r.detail } : {}) }); return; }
        noteAudit(r);
        setStage('build', { percent: 100, note: t('run.written') });
        if (dest !== 'emmc') { finish({ ok: true, title: t('result.hostDisk'), next: [t(`next.disk.${dest}`), t('next.disk.boot')] }); return; }
        servedTokens.current.push(r.vhd!.token);
        await startMaskrom((s) => ({ kind: 'vhd', boardId: board.id, vhd: { url: r.vhd!.url, size: r.vhd!.size }, spotCheck: true, resetAfter: true, ...(wifiValues && bootChoice ? { boot: bootChoice } : {}), ...freshJob(s) }), freshPrep(board), null);
        return;
      }
      setRun({ title: t('run.stagingDisk'), log: driversLog(), confirm: null, result: null, stages: [{ id: 'write', label: t('run.stagingDisk.stage'), percent: 0 }] });
      const r = await withProgress('write', () => api.writeBoard({ kind: 'stage-disk', ...req, target: dest as DriveTarget, device: disk!, drive: shownDrive(disk) }));
      noteAudit(r);
      finish(resultOf(r, t('result.stagedDisk'), dest === 'board-nvme'
        ? ['next.boardNvme.1', 'next.boardNvme.2', 'next.boardNvme.3', 'next.boardNvme.4', 'next.boardNvme.5'].map((k) => t(k, { board: board.name }))
        : [t(`next.disk.${dest}`), t('next.disk.boot'), ...STAGE_NEXT.slice(1)]));
      return;
    }
    if (task === 'usb-drive') {
      const token = crypto.getRandomValues(new Uint8Array(16));
      const changes = driveChanges;
      setRun({ title: t('ud.run'), log: [], confirm: null, result: null, stages: [
        { id: 'fw', label: t('ud.run.fw'), percent: null },
        { id: 'board', label: t('run.board'), percent: null },
        { id: 'write', label: t('ud.run.write'), percent: 0 },
        { id: 'check', label: t('run.check.full'), percent: null },
        { id: 'drive', label: t('ud.run.drive'), percent: null },
      ] });
      // Needed only when the board's own firmware is too old, so a failed download does not end the job.
      const fw = await withProgress('fw', () => api.prepareFirmware(board.id)).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
      if ('token' in fw) servedTokens.current.push(fw.token); else addLog(fw.error);
      if (stopHere()) return;
      setStage('fw', { percent: 100, note: 'token' in fw ? `${fw.name}, ${formatBytes(fw.size)}` : t('ud.fw.none') });
      await startMaskrom(() => ({ kind: 'usb-drive', boardId: board.id, token, changes, image: 'token' in fw ? { url: fw.url, size: fw.size } : null, resetAfter: true }), [], null,
        async () => { update((r) => ({ ...r, drive: { token, changes, state: 'wait' } })); });
      return;
    }
    if (task === 'settings') {
      const list = settingsList;
      setRun({ title: t('run.settings'), log: [], confirm: null, result: null, settings: null, stages: [
        { id: 'board', label: t('run.settings.board'), percent: null },
        { id: 'edit', label: t('run.settings.edit'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: storageWord(board, task) }), percent: 0 },
        { id: 'check', label: t('run.check.full'), percent: null },
      ] });
      await startMaskrom(() => ({ kind: 'settings', boardId: board.id, options: list?.options ?? [], firmwareVersion: list?.firmwareVersion ?? null, resetAfter: true }), [], null);
      return;
    }
    if (task === 'upgrade') {
      const up = upgrade as UpgradeImage;
      setRun({ title: t(orFresh.orFresh ? 'run.firmware' : 'run.upgrade'), log: [], confirm: null, result: null, stages: [
        { id: 'fw', label: t('run.upgrade.image', { origin: up.origin }), percent: 100, note: `${up.served.name}, ${formatBytes(up.served.size)}` },
        { id: 'board', label: t('run.upgrade.board'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: t('storage.emmc') }), percent: 0 },
        { id: 'check', label: t('run.check.full'), percent: null },
      ] });
      await startMaskrom(() => ({ kind: 'upgrade', boardId: board.id, image: { url: up.served.url, size: up.served.size }, keepSettings, resetAfter: true, ...flashSettings, ...orFresh }), [], null);
      return;
    }
    if (armbianKeepEmmc) {
      setRun({ title: t('run.restore', { what: armbianFound?.file ?? '' }), log: [], confirm: null, result: null, stages: [
        ...freshStage(),
        { id: 'img', label: t('run.restore.armbian'), percent: null },
        { id: 'board', label: t('run.board'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: t('storage.emmc') }), percent: 0 },
        { id: 'check', label: t('run.check'), percent: null },
      ] });
      await startMaskrom((sv) => ({ kind: 'armbian-keep', boardId: board.id, image: { url: sv.img.url, size: sv.img.size }, label: armbianFound?.file ?? sv.img.name,
        resetAfter: true, boot: bootChoice!, ...freshJob(sv) }),
      [...freshPrep(board), { id: 'img', get: () => api.prepareArmbian(board.id, armbianId!) }], null);
      return;
    }
    if (restoreTask) {
      const isArmbian = task === 'armbian';
      const what = isArmbian && armbian && typeof armbian === 'object' && 'file' in armbian ? armbian.file : factory?.fileName ?? '';
      setRun({ title: t('run.restore', { what }), log: [], confirm: null, result: null, stages: [
        { id: 'img', label: isArmbian ? t('run.restore.armbian') : t('run.restore.factory'), percent: null },
        { id: 'board', label: t('run.board'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: t('storage.emmc') }), percent: 0 },
        { id: 'check', label: t('run.check'), percent: null },
      ] });
      await startMaskrom((sv) => (isArmbian
        ? { kind: 'whole', boardId: board.id, image: { url: sv.img.url, size: sv.img.size }, label: 'The Armbian image', resetAfter: true }
        : { kind: 'factory', boardId: board.id, image: { url: sv.img.url, size: sv.img.size }, resetAfter: true }),
      [{ id: 'img', get: () => (isArmbian ? api.prepareArmbian(board.id, armbianId!) : api.prepareFactory(factory!.token)) }], null);
      return;
    }
    if (onBoard) {
      setRun({ title: task === 'windows' ? t('run.stagingHere') : t('run.firmware'), log: task === 'windows' ? driversLog() : [], confirm: null, result: null,
        stages: [{ id: 'write', label: task === 'windows' ? t('run.here.windows') : t('run.here.firmware', { storage: storageWord(board, task) }), percent: 0 }] });
      const device = board.firmwareStorage === 'spinor' && task !== 'windows' ? here!.mtd[0]?.device : here!.emmc?.device;
      const r = await withProgress('write', () => api.writeBoard(
        task === 'windows' ? { kind: 'stage', boardId: board.id, device: device!, drive: here!.emmc?.id ?? null, windowsToken: windows!.token, index: index!, setup, drivers: drivers?.token ?? null, ...(driverRel ? { driverTag: driverRel.tag } : {}) }
          : board.firmwareStorage === 'spinor' ? { kind: 'spinor', boardId: board.id, device: device!, targetId: task }
            : { kind: 'firmware', boardId: board.id, device: device!, drive: here!.emmc?.id ?? null, targetId: task },
      ));
      noteAudit(r);
      finish(resultOf(r, task === 'windows' ? t('result.stagedHere') : t('result.firmwareHere'),
        task === 'windows' ? [t('next.here.1'), ...STAGE_NEXT.slice(1)] : [t('next.fw.restart')]));
      return;
    }
    if (task === 'windows') {
      setRun({ title: t('run.staging'), log: [], confirm: null, result: null, stages: windowsStages() });
      await stageWindows(board);
      return;
    }
    setRun({ title: t('run.firmware'), log: [], confirm: null, result: null, stages: [
      { id: 'fw', label: board.otherUefi ? t('run.fw.other', { project: board.otherUefi.project, tag: otherFw?.tag ?? '' })
        : t('run.fw', { tag: releases?.firmware?.tier.label ?? '' }), percent: null },
      { id: 'board', label: t('run.board'), percent: null },
      { id: 'write', label: t('run.writeTo', { storage: storageWord(board, task) }), percent: 0 },
      { id: 'check', label: t('run.check'), percent: null },
    ] });
    await startMaskrom((s) => ({ kind: 'firmware', boardId: board.id, targetId: task, image: { url: s.fw.url, size: s.fw.size }, spotCheck: true, resetAfter: true, ...flashSettings, ...orFresh }),
      [{ id: 'fw', get: () => api.prepareFirmware(board.id) }], null);
  };

  /**
   * Read-only over MaskROM: does the board's SPL start Armbian once from the SD card (armbian-once.ts)?
   * The run's stage `stageId` shows it; the promise ends with the worker's result. With `resetAfter` false
   * the loader keeps running, so the staged install that follows needs no new MaskROM entry.
   */
  const checkArmbianOnce = async (b: WoaBoard, stageId = 'board', resetAfter = true, boot: BootChoice | null = null, bootRequired = false): Promise<JobOutcome> => {
    if (maskromOffHere) return { ok: false, written: 0, reason: MASKROM_OFF };
    const loader = await api.getLoader(b.loader, loaderJob);
    if (stopped.current) return { ok: false, written: 0, reason: 'Cancelled. Nothing was written.' };
    if ('error' in loader) return { ok: false, written: 0, reason: t('result.loader'), detail: loader.error };
    const w = new Worker(api.testWorker ?? 'woa-worker.js', { type: 'module' });
    worker.current = w;
    const at = (p: string) => new URL(p, document.baseURI).href;
    return new Promise<JobOutcome>((resolve) => {
      const done = (r: JobOutcome) => { w.terminate(); worker.current = null; resolve(r); };
      w.onmessage = (e: MessageEvent<WoaWorkerEvent>) => {
        const m = e.data;
        if (m.type === 'stage' && m.stage === 'write') writing.current = true;
        if (m.type === 'log') addLog(m.line);
        else if (m.type === 'stage' && m.stage !== 'write' && m.stage !== 'confirm') setStage(stageId, { note: t(m.stage === 'probe' && b.spi ? 'stage.probe.spinor' : `stage.${m.stage as RegionStage}`) });
        else if (m.type === 'pre-backup') {
          // With the default system set too: the copy of the board's settings, kept before that write.
          api.saveBeforeWrite(m.boardId as BoardId, m.files, m.notes).then((r) => {
            if ('path' in r) addLog(t(b.spi ? 'backup.where.spinor' : 'backup.where', { path: r.path }));
            w.postMessage({ type: 'woa-backup-saved', path: 'path' in r ? r.path : null, ...('error' in r ? { error: r.error } : {}) } satisfies WoaWorkerRequest);
          });
        } else if (m.type === 'result') done(m.result);
      };
      w.onerror = (e) => done({ ok: false, written: 0, reason: t('result.workerStopped'), detail: e.message });
      startWorker(w, { type: 'woa-start', job: { kind: 'armbian-once-check', boardId: b.id, resetAfter, ...(boot ? { boot } : {}), ...(bootRequired ? { bootRequired } : {}) },
        moduleUrl: at('wasm/rkdeveloptool.js'), wasmUrl: at('wasm/rkdeveloptool.wasm'), loaderUrl: loader.url, loaderMode: loader.loaderMode });
    });
  };

  /**
   * Its download first, before anything is erased: without a connection, or without room for it, a run ended
   * with Windows written and no Armbian. False: the run has ended.
   */
  const fetchArmbianSd = async (b: WoaBoard): Promise<boolean> => {
    const s = await withProgress('sd', () => api.prepareArmbian(b.id, hybridId!));
    if ('token' in s) servedTokens.current.push(s.token);
    if (stopHere()) return false;
    if ('error' in s) { finish({ ok: false, title: errorText(s.error) }); return false; }
    setStage('sd', { percent: 0, note: t('run.hybridSd.fetched') });
    return true;
  };
  /** Armbian's own image onto the SD card (downloaded and checked as for "Armbian onto an SD card"). */
  const writeArmbianSd = (b: WoaBoard) => withProgress('sd', () => api.writeDrive({ kind: 'armbian', board: b.id, id: hybridId!, device: sdDrive!, drive: shownDrive(sdDrive) }));
  const keepNext = (b: WoaBoard) => t(b.spi ? 'next.hybridSd.keep' : 'next.hybridSd.keep.emmc');

  /**
   * CM5-IO, Windows on the eMMC: check the board's firmware over MaskROM (nothing is written when it cannot
   * start Armbian; the loader keeps running), then Windows staged on the eMMC as without Armbian, then
   * Armbian's own image onto the SD card. The firmware on the eMMC is kept and writes the request itself.
   */
  const startHybridSdEmmc = async (b: WoaBoard) => {
    setRun({ title: t('run.hybridSd.emmc'), log: [], confirm: null, result: null, stages: [
      ...(fresh ? [] : [{ id: 'fwcheck', label: t('run.hybridSd.check', { board: b.name }), percent: null }]),
      ...windowsStages(),
      { id: 'sd', label: t('run.hybridSd.sd'), percent: 0 },
    ] });
    // A fresh install writes the firmware itself and checks its SPL in the same job (woa-worker.ts firmwareStep).
    if (!fresh) {
      const c = await checkArmbianOnce(b, 'fwcheck', false, bootChoice);
      if (!c.ok) { finish(resultOf(c, '')); return; }
      setStage('fwcheck', { percent: 100, note: t('run.hybridSd.checked') });
    }
    if (!await fetchArmbianSd(b)) return;
    await stageWindows(b, async () => {
      if (stopHere()) return;
      const a = await writeArmbianSd(b);
      finish(resultOf(a, t('result.hybridSd.emmc'), [t('next.stage.1'), t('next.stage.2'), t('next.stage.3'), t('next.hybridSd.card'), t('next.hybridSd.armbian'), keepNext(b), t('next.stage.4')]));
    });
  };

  /**
   * Armbian next to Windows on an SD card: check the board's firmware over MaskROM (nothing is written when it
   * cannot start Armbian), then Windows onto the NVMe drive as without Armbian, then Armbian's own image
   * onto the SD card. On the CM5-IO with Windows on the eMMC, startHybridSdEmmc.
   */
  const startHybridSd = async (b: WoaBoard) => {
    if (dest === 'emmc') { await startHybridSdEmmc(b); return; }
    const req = { target: dest, boardId: b.id, windowsToken: windows!.token, index: index!, setup, drivers: drivers?.token ?? null, ...(driverRel ? { driverTag: driverRel.tag } : {}) };
    setRun({ title: t('run.hybridSd'), log: driversLog(), confirm: null, result: null, stages: [
      { id: 'board', label: t('run.hybridSd.check', { board: b.name }), percent: null },
      { id: 'write', label: method === 'host' ? t('run.host.disk') : t('run.stagingDisk.stage'), percent: method === 'host' ? null : 0 },
      { id: 'sd', label: t('run.hybridSd.sd'), percent: 0 },
    ] });
    const c = await checkArmbianOnce(b, 'board', true, bootChoice);
    if (!c.ok) { finish(resultOf(c, '')); return; }
    // That step wrote the board's UEFI settings, SDIO Wi-Fi with them.
    const wifiSetting = !!wifiValues && !(c.summary as { boot?: { skipped: string | null } } | null)?.boot?.skipped;
    setStage('board', { percent: 100, note: t('run.hybridSd.checked') });
    if (!await fetchArmbianSd(b)) return;
    if (method === 'host') {
      driveTouched.current = true;
      const off = api.onProgress((p) => { if (p.note) addLog(p.note); setStage('write', { note: p.note ?? t(`progress.${p.stage}`, { done: formatBytes(p.bytes), total: formatBytes(p.total) }) }); });
      const r = await api.hostBuild({ ...req, wifiSetting, target: dest as HostBuildRequest['target'], device: disk!, drive: shownDrive(disk) }).finally(off);
      if (!r.ok) { finish({ ok: false, title: errorText(r.reason), ...(r.detail ? { detail: r.detail } : {}) }); return; }
      noteAudit(r);
    } else {
      const r = await withProgress('write', () => api.writeBoard({ kind: 'stage-disk', ...req, wifiSetting, target: dest as DriveTarget, device: disk!, drive: shownDrive(disk) }));
      if (!r.ok) { finish(resultOf(r, '')); return; }
      noteAudit(r);
    }
    writing.current = true;
    setStage('write', { percent: 100, note: t('run.written') });
    if (stopHere()) return;
    const a = await writeArmbianSd(b);
    finish(resultOf(a, t('result.hybridSd'), [t('next.disk.nvme'), t('next.hybridSd.windows'), t('next.hybridSd.card'), t('next.hybridSd.armbian'), keepNext(b), t('next.stage.4')]));
  };

  // While a write runs, closing the window asks first (main.ts), in the page's language.
  const [tools, setTools] = useState(false);
  const [toolsBusy, setToolsBusy] = useState(false);
  /** "Repair Windows on the board", from the Help menu. */
  const [repair, setRepair] = useState(false);
  // While the storage is open as a USB drive nothing of the app's runs: it can be closed, and the drive stays.
  const running = (!!run && !run.result && !run.drive) || toolsBusy;
  useEffect(() => {
    api.setBusy?.(running ? { title: t('stop.title'), text: t('stop.close'), stay: t('stop.stay'), leave: t('stop.leave') } : null);
  }, [running, t]);
  const [stopAsk, setStopAsk] = useState(false);
  const cancel = () => {
    setStopAsk(false);
    stopped.current = true;
    const waited = !!backWait.current;
    backWait.current?.();
    if (worker.current || waited) {
      worker.current?.terminate();
      worker.current = null;
      const storage = t(board?.spi ? 'storage.spinor' : 'storage.emmc');
      finish({ ok: false, title: writing.current ? t('result.cancelled', { storage }) : t('result.cancelled.before'), reason: writing.current ? 'Cancelled.' : 'Stopped before writing. Nothing was written.', ...(writing.current ? { partly: board?.spi ? 'SPI NOR flash' : 'eMMC' } : {}) });
    } else api.cancel();
  };
  // After a failure the wizard opens where the run was started (Confirm or Review), with every choice kept.
  /** Simple mode's page, for what the bar of an assistant says (assistant.tsx). */
  const [simplePage, setSimplePage] = useState(1);
  const [wizardStart, setWizardStart] = useState(1);
  // A new key opens the wizard anew, at wizardStart (assistant.tsx).
  const [wizardKey, setWizardKey] = useState(0);
  const wizardAt = (n: number) => { setWizardStart(n); setSimplePage(n); };
  // What a problem report says (shared/report.ts scrubs it in the main process).
  const reportFacts = () => {
    // A good run has no failed step, whatever its bars stopped at.
    const good = run?.result?.ok === true;
    const failed = good ? undefined : run?.stages.find((x) => x.percent !== 100);
    const secs = run?.started && run.ended ? Math.round((run.ended - run.started) / 1000) : null;
    return {
      ...(good ? { result: [run!.result!.title, run!.result!.text].filter(Boolean).join(' ') } : {}),
      ...(secs !== null ? { took: `${Math.floor(secs / 60)} min ${secs % 60} s, from ${new Date(run!.started!).toISOString()}` } : {}),
      steps: (run?.stages ?? []).map((x) => `${x.label}: ${[x.percent === null ? null : `${x.percent} %`, x.note].filter(Boolean).join(', ') || '-'}`),
      board: board?.name ?? null, mode: mode ?? '?', task: run?.title ?? null, step: failed?.label ?? null,
      error: good ? null : run?.result?.reason ?? run?.result?.title ?? null, detail: run?.result?.detail ?? null, log: run?.log ?? [],
    };
  };
  const saveLog = () => { api.saveLog(reportFacts()).then((r) => { if (r) setSavedLog(r); }).catch((e: unknown) => setSavedLog({ error: String((e as Error)?.message ?? e) })); };
  // What this job writes is a card or drive in this computer.
  const drivesOfPc = driveTask || task === 'stick' || onPc || hybridSd;
  const closeRun = (again = false) => {
    for (const tok of servedTokens.current) api.releaseServed(tok);
    servedTokens.current = [];
    const failed = !!run?.result && !run.result.ok;
    // Back to the list of the drives, which is read anew: the drive counts as another one once its table changed.
    const pickAgain = failed && drivesOfPc && driveTouched.current;
    wizardAt(failed ? (pickAgain && mode === 'simple' ? 3 : lastStep) : 1);
    if (pickAgain) { if (task === 'windows') refreshDisks(); else refreshDrives(); }
    setRun(null);
    // Try again: as pressing Start or the Review button once more; what is erased was confirmed on that page.
    if (again) start();
  };

  // --- steps -------------------------------------------------------------------
  const boardStep = (
    <StepPage title={t('step.board')} lead={t('board.lead')}>
      {here?.rk3576 && (
        <Alert isInline variant="info" title={here.boardName ? t('board.here.title', { board: here.boardName }) : t('board.here.unknown')}>
          {here.boardName ? t('board.here.text') : t('board.here.notRecognised', { ids: here.compatible.join(', ') || '-' })}
        </Alert>
      )}
      <Form onSubmit={(e) => e.preventDefault()}>
        <FormGroup role="radiogroup" fieldId="board" label={t('board.label')} isStack>
          {WOA_BOARDS.map((b) => (
            <Radio key={b.id} id={`board-${b.id}`} name="board" label={boardNames(b.name, lang)} isChecked={boardId === b.id}
              description={boardDesc(b)}
              onChange={() => {
                setBoardId(b.id);
                if (b.id !== here?.boardId) setVia('maskrom');
                if (!b.windowsTargets.includes(dest)) setDest(b.windowsTargets[0] ?? 'emmc');
                // A board without edk2-rk3576 (TaishanPi 1M) has the Armbian task, the two firmware writes of its
                // own UEFI firmware and Windows behind it (staged only: the PC build is edk2-rk3576's layout).
                if (!hasUefi(b) && task !== 'armbian' && task !== 'factory-card' && !(task === 'windows' && hasWindows(b)) && !(b.otherUefi && (task === 'uefi' || task === 'uefi-keep'))) setTask(null);
                // The image's editions were checked for the old board's SoC (24H2 and later only with ARMv8.1): choose it again.
                dropWindows(b);
                if (!hasUefi(b)) setMethod('stage');
                if ((task === 'uefi' || task === 'uefi-keep') && !firmwareTargets(b).some((x) => x.id === task)) setTask(null);
                if (task === 'uefi-sd' && !releases?.firmware?.sdcard?.[b.id]) setTask(null);
                if ((task === 'armbian' && !armbianTargets(b).length) || (task === 'factory' && (!ARMBIAN_RESTORE[b.id] || !b.emmc || !b.factoryPage)) || (task === 'factory-card' && !b.factoryCard)) setTask(null);
                if (task === 'usb-drive' && !driveOffered(b.id, releases?.firmware?.features, api.usbDiskTest === true)) setTask(null);
                setFactory(null);
                dropUpgrade();
                if (task === 'upgrade' && b.firmwareStorage !== 'emmc') setTask(null);
              }} />
          ))}
        </FormGroup>
        {board && here?.boardId === board.id && (
          <FormGroup role="radiogroup" fieldId="via" label={t('via.label')} isStack>
            <Radio id="via-here" name="via" label={t('via.here')} isChecked={via === 'here'} onChange={() => setVia('here')} description={t('via.here.desc')} />
            <Radio id="via-maskrom" name="via" label={t('via.maskrom')} isChecked={via === 'maskrom'} onChange={() => setVia('maskrom')} description={t('via.maskrom.desc')} />
          </FormGroup>
        )}
      </Form>
    </StepPage>
  );

  // The Windows task, the same radio for every board that takes Windows (hasWindows).
  const windowsRadio = board && (
    <Radio id="task-windows" name="task" label={t('task.windows.any')} isChecked={task === 'windows'} isDisabled={(onBoard && !board.emmc) || otherFwMissing}
      onChange={() => { setTask('windows'); if (!board.windowsTargets.includes(dest)) setDest(board.windowsTargets[0]); }}
      description={otherFwMissing ? t('task.windows.noFw', { project: board.otherUefi?.project ?? '', board: board.name })
        : t(board.otherUefi ? 'task.windows.short.other' : 'task.windows.short', { where: whereText(board.windowsTargets), project: board.otherUefi?.project ?? '' })} />
  );
  // WinPE for installing with woa-rockchip's script instead of this app. On the boards with another project's firmware only when it is made from the ISO here.
  const stickRadio = board && board.emmc && (hasUefi(board) || releases?.winpe?.fromIso) && (
    <Radio id="task-stick" name="task" label={t('task.stick')} isChecked={task === 'stick'} isDisabled={onBoard}
      onChange={() => { setTask('stick'); refreshDrives(); }} description={withHelp(t('task.stick.short'), 'winpe')} />
  );
  // The third-party USB 2.0 driver downloaded at install time (TaishanPi 1M): said and asked in both modes.
  const ehciGroup = ehciAsked && (
    <Alert isInline variant="info" id="ehci-download" title={t('ehci.title')}>
      <Content component="p">{t('ehci.text', { board: board?.name ?? '', url: EHCI_NOINTERLOCKED.url })}</Content>
      <Checkbox id="ehci-on" label={t('ehci.check')} isChecked={ehciWanted} onChange={(_e, v) => setEhciWanted(v)} />
    </Alert>
  );
  // The release's firmware has no Windows: in both modes.
  const windowsReadyAlert = board && fwNoWindows && (
    <Alert isInline variant="danger" id="fw-no-windows" title={t('noWindows.title', { board: board.name, tag: fwTag })}>
      <Content component="p">{t('noWindows.text', { board: board.name, tag: fwTag })}</Content>
      <Content component="p">{t(releases?.firmware?.tier.used === 'ci' ? 'noWindows.ci' : 'noWindows.useCi')}</Content>
    </Alert>
  );
  // The lists this board needs: GitHub's, a saved copy, or none. Said wherever something is chosen by them.
  const needed = board && releases ? [hasUefi(board) ? releases.lists.firmware : null, releases.lists.uefi[board.id] ?? null, hasWindows(board) ? releases.lists.winpe : null].filter((x): x is ListState => !!x) : [];
  const listFailed = needed.find((x) => x.failed) ?? null;
  const listSaved = listFailed ? null : needed.find((x) => x.saved !== null) ?? null;
  const listFault = (x: ListState) => t(`list.fault.${x.fault ?? 'offline'}`);
  const listAlert = board && (listFailed || listSaved) && (
    <Alert isInline variant={listFailed ? 'warning' : 'info'} id={listFailed ? 'list-failed' : 'list-saved'}
      title={listFailed ? t('list.failed.title') : t('list.saved.title', { date: new Date(listSaved!.saved!).toLocaleDateString(lang === 'en' ? 'en-GB' : 'zh-CN') })}
      actionLinks={<AlertActionLink id="list-retry" onClick={() => loadLists(true)}>{t('task.retry')}</AlertActionLink>}>
      {listsLoading && <p id="list-trying" role="status"><strong>{t('list.loading')}</strong></p>}
      <Content component="p">{listFault((listFailed ?? listSaved)!)} {t(listFailed ? 'list.failed.text' : 'list.saved.text')}</Content>
    </Alert>
  );
  // By itself again: when the computer is back online, when another board or task needs a missing list, and now and then.
  const listTries = useRef(0);
  const listBad = !!listFailed && !run;
  useEffect(() => {
    if (!listBad) { listTries.current = 0; return undefined; }
    const wait = Math.min(300, 20 * 2 ** listTries.current) * 1000;
    const again = () => { listTries.current++; loadLists(false); };
    const id = setTimeout(again, wait);
    window.addEventListener('online', again);
    return () => { clearTimeout(id); window.removeEventListener('online', again); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listBad, releases]);
  useEffect(() => {
    if (listBad && !listsLoading) loadLists(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, task]);
  // One line when the board's firmware release does not have it (FEATURES.json usbDiskWrite).
  const driveDesc = driveOk || !releases ? withHelp(t('ud.desc'), 'usbDrive') : t(fwUnknown ? 'list.wait' : 'ud.later');
  const taskStep = board && (
    <StepPage title={t('step.task')} lead={t('task.lead', { board: board.name })}>
      {listAlert}
      {releases && !listFailed && releases.problems.length > 0 && (
        <Alert isInline variant="warning" title={t('task.problems')}
          actionLinks={<AlertActionLink onClick={() => loadLists(true)}>{t('task.retry')}</AlertActionLink>}>
          <List>{releases.problems.map((p) => <ListItem key={p}>{errorText(p)}</ListItem>)}</List>
        </Alert>
      )}
      {tierNotice}
      {!hasUefi(board) && (board.otherUefi
        ? <Content component="p" id="task-other-uefi">{t('task.otherUefi', { board: board.name, soc: board.soc, project: board.otherUefi.project })}</Content>
        : <Content component="p" id="task-linux-only">{t('task.linuxOnly', { board: board.name, soc: board.soc })}</Content>)}
      <Form onSubmit={(e) => e.preventDefault()}>
        {/* edk2-rk3576's tasks: Windows and the USB stick, its firmware and its settings. The TaishanPi 1M's are below. */}
        {hasUefi(board) && (<>
        <FormGroup role="radiogroup" fieldId="task-win" label={t('task.group.windows')} isStack>
          {windowsRadio}
          {stickRadio}
        </FormGroup>
        <FormGroup role="radiogroup" fieldId="task-fw" label={t('task.group.firmware')} labelHelp={<Help id="uefi" />} isStack>
          {firmwareTargets(board).map((tg) => (
            <Radio key={tg.id} id={`task-${tg.id}`} name="task" label={fwText(board, tg, 'label')} isChecked={task === tg.id}
              onChange={() => setTask(tg.id as Task)} description={tg.id === 'uefi-keep' ? withHelp(fwText(board, tg, 'note'), 'keepParts') : fwText(board, tg, 'note')} />
          ))}
          {board.firmwareStorage === 'emmc' && (
            <Radio id="task-upgrade" name="task" label={t('task.upgrade')} isChecked={task === 'upgrade'} isDisabled={onBoard}
              onChange={() => setTask('upgrade')} description={onBoard ? t('task.upgrade.here') : t('task.upgrade.short')} />
          )}
          {sdRelease && (
            <Radio id="task-uefi-sd" name="task" label={t('task.uefiSd')} isChecked={task === 'uefi-sd'} isDisabled={onBoard}
              onChange={() => { setTask('uefi-sd'); setStick(null); refreshDrives(); }}
              description={t(`sd.boot.${board.sdBoot}.uefi`, { board: board.name })} />
          )}
          {/* What the release's image for this board supports (FEATURES.json, or the built-in table for older releases). */}
          {fwRelease && fwFeatureText() && (
            <FormHelperText><HelperText><HelperTextItem id="fw-features" variant={fwNoWindows ? 'warning' : 'default'}>
              {t('fwFeatures.lead', { tag: fwTag, list: fwFeatureText()! })}{fwNoWindows ? ` ${t('fwFeatures.noWindows')}` : ''}
            </HelperTextItem></HelperText></FormHelperText>
          )}
        </FormGroup>
        <FormGroup role="radiogroup" fieldId="task-settings" label={t('task.group.settings')} labelHelp={<Help id="uefiSettings" />} isStack>
          <Radio id="task-settings" name="task" label={t('task.settings')} isChecked={task === 'settings'} isDisabled={onBoard}
            onChange={() => setTask('settings')} description={onBoard ? t('task.settings.here') : t('task.settings.short')} />
        </FormGroup>
        </>)}
        {/* Another project's UEFI firmware (TaishanPi 1M): Windows onto the eMMC behind it, the whole image or its two partitions. */}
        {board.otherUefi && hasWindows(board) && (
          <FormGroup role="radiogroup" fieldId="task-win" label={t('task.group.windows')} isStack>{windowsRadio}{stickRadio}</FormGroup>
        )}
        {board.otherUefi && (
          <FormGroup role="radiogroup" fieldId="task-fw" label={t('task.group.firmware')} labelHelp={<Help id="uefi" />} isStack>
            {firmwareTargets(board).map((tg) => (
              <Radio key={tg.id} id={`task-${tg.id}`} name="task" label={fwText(board, tg, 'label')} isChecked={task === tg.id}
                onChange={() => setTask(tg.id as Task)} description={tg.id === 'uefi-keep' ? withHelp(fwText(board, tg, 'note'), 'keepParts') : fwText(board, tg, 'note')} />
            ))}
            {board.otherUefi.layout === 'rk356x' && <FormHelperText><HelperText><HelperTextItem id="fw-other-limit" variant="warning">{t('fw.other.limit')}</HelperTextItem></HelperText></FormHelperText>}
          </FormGroup>
        )}
        {driveBoard(board.id) && (
          <FormGroup role="radiogroup" fieldId="task-drive" label={t('task.group.drive')} isStack>
            <Radio id="task-usb-drive" name="task" label={t('s.what.usb-drive')} isChecked={task === 'usb-drive'} isDisabled={onBoard || !driveOk}
              onChange={() => setTask('usb-drive')} description={onBoard ? t('task.settings.here') : driveDesc} />
          </FormGroup>
        )}
        {partsShown && (
          <FormGroup role="radiogroup" fieldId="task-parts" label={t('task.group.parts')} labelHelp={<Help id="partitions" />} isStack>
            <Radio id="task-partitions" name="task" label={t('task.partitions')} isChecked={task === 'partitions'} isDisabled={onBoard}
              onChange={() => setTask('partitions')} description={onBoard ? t('task.settings.here') : t('task.partitions.short')} />
          </FormGroup>
        )}
        {/* Armbian alone: onto the eMMC or a card; on a board without an eMMC (ROCK 4D) onto a card. The factory restore writes the eMMC. */}
        {armbianTargetList.length > 0 && (
          <FormGroup role="radiogroup" fieldId="task-other" label={t('task.group.other')} isStack>
            <Radio id="task-armbian" name="task" label={t('task.armbian')} isChecked={task === 'armbian'} isDisabled={onBoard}
              onChange={() => setTask('armbian')} description={onBoard ? t('task.restore.here')
                : withHelp(t(!armbianTargetList.includes('drive') ? 'task.armbian.short.emmc' : board.emmc ? 'task.armbian.short' : 'task.armbian.short.sd'), 'armbian')} />
            {board.emmc && board.factoryPage && factoryShown && (
              <Radio id="task-factory" name="task" label={t('task.factory')} isChecked={task === 'factory'} isDisabled={onBoard}
                onChange={() => pickFactoryTask('factory')} description={onBoard ? t('task.restore.here') : withHelp(t('task.factory.short'), 'updateImg')} />
            )}
            {board.factoryCard && (
              <Radio id="task-factory-card" name="task" label={t('task.factoryCard')} isChecked={task === 'factory-card'} isDisabled={onBoard}
                onChange={() => pickFactoryTask('factory-card')} description={onBoard ? t('task.restore.here') : t('task.factoryCard.short')} />
            )}
          </FormGroup>
        )}
      </Form>
      {task === 'usb-drive' && <Form onSubmit={(e) => e.preventDefault()}><DriveChoice changes={driveChanges} onChanges={setDriveChanges} /></Form>}
      {task === 'windows' && (
        <Form onSubmit={(e) => e.preventDefault()}>
          <FormGroup role="radiogroup" fieldId="dest" label={t('dest.label')} labelHelp={<Help id="storage" />} isStack>
            {/* Only the places this board can take Windows (boards.ts windowsTargets). */}
            {board.windowsTargets.map((x) => (x === 'emmc'
              ? <Radio key={x} id="dest-emmc" name="dest" label={t('dest.emmc')} isChecked={dest === 'emmc'} onChange={() => setDest('emmc')} description={t('dest.emmc.desc')} />
              : <Radio key={x} id={`dest-${x}`} name="dest" label={t(`dest.${x}`)} isChecked={dest === x} isDisabled={onBoard}
                onChange={() => { setDest(x); setDisk(null); refreshDisks(); }}
                description={x === 'sd' ? t(`dest.sd.desc.${board.sdBoot}`, { board: board.name }) : t(`dest.${x}.desc`, { board: board.name })} />))}
          </FormGroup>
          {/* Built on this PC needs a Windows PC (DISM); elsewhere the board installs, and that is said once, not offered greyed out. */}
          {WIN_HOST && !onBoard && hasUefi(board) && dest !== 'board-nvme' ? (
            <FormGroup role="radiogroup" fieldId="method" label={t('method.label')} labelHelp={<Help id="winpe" />} isStack>
              <Radio id="method-stage" name="method" label={t('method.stage')} isChecked={method === 'stage'} onChange={() => setMethod('stage')}
                description={t('method.stage.desc')} />
              <Radio id="method-host" name="method" label={t('method.host')} isChecked={method === 'host'} onChange={() => setMethod('host')}
                description={t('method.host.desc')} />
            </FormGroup>
          ) : (
            <FormGroup fieldId="method" label={t('method.label')} labelHelp={<Help id="winpe" />}>
              <Content component="p" id="method-stage-only">{t('method.stage.only')}</Content>
              {!onBoard && (
                <FormHelperText><HelperText><HelperTextItem>{t('method.host.notHere')}</HelperTextItem></HelperText></FormHelperText>
              )}
            </FormGroup>
          )}
          {windowsReadyAlert}
          {hybridNoFirmware && <Content component="p" className="muted" id="hybrid-no-firmware">{t('hybrid.noFirmware', { board: board.name, tag: fwTag })}</Content>}
        </Form>
      )}
      {maskromOffHere && <MaskromOffNote note={offNote} reason={closed?.reason?.[lang]} board={board?.name ?? ''} web={maskromJob !== null && onWebflash(maskromJob, !!board?.webflash)} />}
      {onBoard && task === 'windows' && here?.emmcRefusal && (
        <Alert isInline variant="danger" title={t('task.emmcRefused')}>{msg(here.emmcRefusal)}</Alert>
      )}
      {onBoard && task !== 'windows' && board.firmwareStorage === 'spinor' && here?.mtd.length === 0 && (
        <Alert isInline variant="warning" title={t('task.noMtd')}>{msg(here.noMtdHelp)}</Alert>
      )}
    </StepPage>
  );

  const flashPicker = flashPossible && (
    <ExpandableSection id="flash-settings-toggle" toggleText={t('uefi.flash.toggle', { n: Object.keys(flashEdits).length })}>
      <FlashSettingsPicker options={settingsList!.options!} edits={flashEdits} onChange={setFlashEdits} keep={flashKeep} />
    </ExpandableSection>
  );
  const loadUpgrade = async (from: 'release' | 'file') => {
    if (!board) return;
    const mine = ++upgradeAsked.current;
    setUpgradeError(null);
    setUpgradeFrom(from);
    setUpgrade('loading');
    // The image of the board chosen before may still be loading: one at a time, and only the last answer counts.
    if (upgradeLoad.current) { api.cancel(); await upgradeLoad.current; }
    if (mine !== upgradeAsked.current) return;
    setUpgradeNote(null);
    const off = api.onProgress((x) => { if (mine === upgradeAsked.current) setUpgradeNote(t(`progress.${x.stage}`, { done: formatBytes(x.bytes), total: formatBytes(x.total) })); });
    const load = api.prepareUpgrade(board.id, from).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    upgradeLoad.current = load.then(() => { off(); upgradeLoad.current = null; });
    const r = await load;
    if (mine !== upgradeAsked.current) { if (r && 'served' in r) api.releaseServed(r.served.token); return; }
    if (!r) { setUpgrade(null); return; }
    if ('error' in r) { setUpgrade(null); setUpgradeError(errorText(r.error)); return; }
    setUpgrade(r);
  };
  useEffect(() => {
    if (task === 'upgrade' && board && upgrade === null && !upgradeError && fwRelease) loadUpgrade('release');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task, boardId, fwRelease]);
  const upgradeReady = typeof upgrade === 'object' && upgrade !== null;
  // What is chosen needs a list that is not there: Next waits for it (the page tries again by itself).
  const listWaits = !!board && !!task && ((task === 'windows' && (!releases?.winpe || fwUnknown || otherFwUnknown)) || (task === 'stick' && !releases?.winpe)
    || (armbianKeep && keepUnknown) || (task === 'upgrade' && fwUnknown && !upgradeReady)
    || ((task === 'uefi' || task === 'uefi-keep' || task === 'uefi-sd') && (board.otherUefi ? otherFwUnknown : fwUnknown)));
  const upgradeStep = board && (
    <StepPage title={t('step.upgrade')} lead={withHelp(t('upgrade.lead'), 'uefi')}>
      <Alert isInline variant="info" title={t('upgrade.kept.title')}>{t('upgrade.kept.text')}</Alert>
      <Card isPlain>
        <CardTitle>{t('upgrade.card')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            {upgrade === 'loading' && <Content component="p">{t('upgrade.loading')}{upgradeNote && <><br />{upgradeNote}</>}</Content>}
            {upgradeError && <Alert isInline variant="danger" title={upgradeError} />}
            {upgradeReady && (
              <DescriptionList isCompact isHorizontal aria-label={t('upgrade.card')}>
                {([
                  [t('upgrade.installed'), t('upgrade.installed.value')],
                  [t('upgrade.new'), `${upgrade.version ?? t('upgrade.noVersion')} (${upgrade.origin})`],
                  [t('upgrade.for'), upgrade.dt],
                  [t('upgrade.settingsAt'), t('upgrade.settingsAt.value', { lba: upgrade.nvdataLba, n: upgrade.nvdataSectors })],
                ] as Array<[string, string]>).map(([k, v]) => (
                  <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>
                ))}
              </DescriptionList>
            )}
            <Flex spaceItems={{ default: 'spaceItemsMd' }}>
              <FlexItem><Button variant="secondary" isDisabled={upgrade === 'loading' || !fwRelease} onClick={() => loadUpgrade('release')}>{t('upgrade.useRelease', { tag: releases?.firmware?.tier.label ?? '' })}</Button></FlexItem>
              <FlexItem><Button variant="secondary" isDisabled={upgrade === 'loading'} onClick={() => loadUpgrade('file')}>{t('upgrade.useFile')}</Button></FlexItem>
            </Flex>
            <Switch id="keep-settings" label={t('upgrade.keep')} isChecked={keepSettings} onChange={(_e, v) => setKeepSettings(v)} />
            <Content component="p" className="muted">{keepSettings ? t('upgrade.keep.desc') : t('upgrade.reset.desc')}</Content>
            {flashPicker}
            {upgradeReady && upgradeFrom === 'file' && !!settingsList?.options?.length && <Content component="p" className="muted">{t('uefi.flash.fileOnly')}</Content>}
          </Stack>
        </CardBody>
      </Card>
    </StepPage>
  );

  const armbianAgain = <AlertActionLink className="armbian-again" onClick={() => setArmbianTry((n) => n + 1)}>{t('task.retry')}</AlertActionLink>;
  const armbianFound = armbian && typeof armbian === 'object' && 'file' in armbian && armbian.id === armbianId ? armbian : null;
  // The board's eMMC is smaller than the image and its room to grow (never so far: 32 and 64 GB).
  const armbianTooBig = !!armbianFound?.minBytes && restoreTo === 'emmc' && !!board?.emmc && board.emmc.bytes < armbianFound.minBytes;
  const offerWords = (o: { desktop: boolean; variant: string }) => (o.desktop ? t('restore.desktop', { name: variantWords(o.variant) })
    : t(o.variant === 'server' ? 'restore.server' : 'restore.minimal'));
  const factoryPage = task === 'factory-card' ? board?.factoryCard?.page : board?.factoryPage;
  const factoryLink = factoryPage ? (lang === 'en' ? factoryPage.en : factoryPage.zh) : undefined;
  const chooseFactory = async () => {
    setFactoryError(null);
    const r = await api.pickFactory(board!.id, task === 'factory-card' ? 'card' : 'emmc');
    if (!r) return;
    if ('error' in r) { setFactory(null); setFactoryError(errorText(r.error)); return; }
    setFactory(r);
  };
  // The factory image: where to get it, the chooser and what was read from it (both modes).
  const factoryGroup = board && (
    <>
      {task === 'factory-card' ? <Alert isInline variant="info" id="factory-card-boot" title={t('sd.factory.title', { board: board.name })}>{t(`sd.factory.${board.id}`)}</Alert>
        : <Content component="p" className="muted">{t('restore.factory.emmcOnly')}</Content>}
      <Content component="p">{t(`restore.factory.${board.id}`)}{' '}
        <Button variant="link" isInline component="a" href={factoryLink} target="_blank">{t('restore.factory.where')}</Button></Content>
      <Flex><FlexItem><Button variant="secondary" id="choose-factory" onClick={chooseFactory}>{t('restore.factory.choose')}</Button></FlexItem></Flex>
      {factoryError && <Alert isInline variant="danger" title={factoryError} />}
      {factory && (
        <DescriptionList isCompact isHorizontal aria-label={t('restore.factory.choose')}>
          {([
            [t('restore.file'), `${factory.fileName}, ${formatBytes(factory.size)}`],
            [t('restore.factory.chip'), factory.loaderChip && factory.loaderChip !== factory.chip ? `${factory.chip} (loader ${factory.loaderChip})` : factory.chip],
            [t('restore.factory.model'), [factory.manufacturer, factory.model].filter(Boolean).join(' ') || '?'],
            [t('restore.factory.version'), `${factory.version}, ${factory.released}`],
            [t('restore.factory.parts'), factory.partitions.map((p) => `${p.name} (${formatBytes(p.bytes)})`).join(', ')],
            [t('restore.factory.md5'), factory.hasMd5 ? t('restore.factory.md5.yes') : t('restore.factory.md5.no')],
            ...(task === 'factory-card' ? [[t('restore.factory.card'), t('restore.factory.card.value', { size: formatBytes(factory.cardBytes) })] as [string, string]] : []),
          ] as Array<[string, string]>).map(([k, v]) => (
            <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>
          ))}
        </DescriptionList>
      )}
      {factory?.refuse && <Alert isInline variant="danger" title={t(task === 'factory-card' ? 'restore.factory.refused.card' : 'restore.factory.refused')}>{msg(factory.refuse)}</Alert>}
    </>
  );
  // Advanced mode: the fresh install and the UEFI settings it keeps (Simple mode always uses both defaults).
  const freshGroup = freshPossible && mode === 'advanced' && (
    <FormSection title={withHelp(t('fresh.title'), 'fresh')} titleElement="h3">
      <Checkbox id="fresh-on" label={t('fresh.on')} isChecked={freshOn} onChange={(_e, v) => setFreshOn(v)}
        description={freshOn ? t(armbianKeep ? 'fresh.on.desc.armbian' : 'fresh.on.desc', { tag: fwTag }) : t('fresh.off.desc')} />
      {freshOn && <Checkbox id="fresh-keep" label={t('fresh.keep')} isChecked={freshKeepUefi} onChange={(_e, v) => setFreshKeepUefi(v)}
        description={freshKeepUefi ? t('fresh.keep.desc') : t('fresh.reset.desc')} />}
    </FormSection>
  );
  // How Armbian starts, in both modes: the UEFI firmware kept (its "Armbian (U-Boot)" as the default system) or
  // Armbian's own image as Armbian ships it. On the eMMC where the board's SPL takes the slot request; on the
  // ROCK 4D's SD card, where the SPL on the SPI NOR flash takes the request on the card (armbian-alone.ts).
  const onCard = restoreTo === 'drive';
  const armbianBootGroup = keepOffered && board && (
    <FormGroup role="radiogroup" fieldId="armbian-boot" label={t('armbian.boot')} isStack>
      <Radio id="armbian-boot-keep" name="armbian-boot" label={t('armbian.boot.keep')} isChecked={armbianKeep} isDisabled={!keepFirmwareOk}
        onChange={() => setArmbianBoot('keep')} description={keepUnknown ? t('list.wait') : keepFirmwareOk ? t(onCard ? 'armbian.boot.keep.desc.sd' : 'armbian.boot.keep.desc')
          : t('armbian.boot.keep.no', { board: board.name, tag: fwTag })} />
      <Radio id="armbian-boot-replace" name="armbian-boot" label={t(onCard ? 'armbian.boot.card' : 'armbian.boot.replace')} isChecked={!armbianKeep}
        onChange={() => setArmbianBoot('replace')} description={t(onCard ? 'armbian.boot.card.desc' : 'armbian.boot.replace.desc')} />
      {/* ROCK 4D: Windows on an NVMe drive stays, but no longer starts by default. */}
      {armbianKeepSd && (
        <FormHelperText><HelperText><HelperTextItem id="armbian-keep-windows" variant="warning">{t('armbian.boot.keep.windows')}</HelperTextItem></HelperText></FormHelperText>
      )}
    </FormGroup>
  );
  const restoreStep = board && (
    <StepPage title={t('step.restore')} lead={t('restore.lead')}>
      {task === 'armbian' && (
        <>
          {armbianOffers === 'looking' && <Content component="p">{t('restore.list.looking')}</Content>}
          {armbianOffers && typeof armbianOffers === 'object' && 'error' in armbianOffers && <Alert isInline variant="danger" title={errorText(armbianOffers.error)} actionLinks={armbianAgain} />}
          {offerList.length > 0 && (
            <Table aria-label={t('restore.list')} variant="compact" id="armbian-offers">
              <Thead><Tr>
                <Th screenReaderText={t('restore.list.pick')} />
                <Th>{t('restore.col.desktop')}</Th><Th>{t('restore.col.system')}</Th><Th>{withHelp(t('restore.col.kernel'), 'kernel')}</Th>
                <Th modifier="nowrap">{t('restore.col.download')}</Th><Th modifier="nowrap">{t('restore.col.date')}</Th>
              </Tr></Thead>
              <Tbody>
                {offerList.map((o, i) => (
                  <Tr key={o.id} id={`offer-${o.id}`} isClickable isRowSelected={armbianId === o.id} onRowClick={() => setArmbianId(o.id)}>
                    <Td select={{ rowIndex: i, onSelect: () => setArmbianId(o.id), isSelected: armbianId === o.id, variant: 'radio' }} />
                    <Td dataLabel={t('restore.col.desktop')}>{o.promoted ? t('restore.withNote', { what: offerWords(o), note: t('restore.promoted') }) : offerWords(o)}</Td>
                    <Td dataLabel={t('restore.col.system')}>{distroWords(o.distro)}</Td>
                    <Td dataLabel={t('restore.col.kernel')}>{t('restore.withNote', { what: o.kernel, note: t(`restore.branch.${o.branch}`) === `restore.branch.${o.branch}` ? o.branch : t(`restore.branch.${o.branch}`) })}</Td>
                    <Td dataLabel={t('restore.col.download')} modifier="nowrap">{formatBytes(o.size)}</Td>
                    <Td dataLabel={t('restore.col.date')} modifier="nowrap">{o.date}</Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          )}
          <Content component="p" className="muted">{t('restore.branches')}</Content>
          <Form onSubmit={(e) => e.preventDefault()}>
            <FormGroup role="radiogroup" fieldId="restore-to" label={t('restore.to')} isStack>
              {armbianTargetList.includes('emmc') && (
                <Radio id="restore-to-emmc" name="restore-to" label={t('restore.to.emmc')} isChecked={restoreTo === 'emmc'} onChange={() => setRestoreTo('emmc')}
                  description={t(!hasUefi(board) ? 'restore.to.emmc.desc.linux' : armbianKeepsFirmware(board) ? 'restore.to.emmc.desc.boot' : 'restore.to.emmc.desc')} />
              )}
              {armbianTargetList.includes('drive') && (
                <Radio id="restore-to-drive" name="restore-to" label={t(board.emmc ? 'restore.to.drive' : 'restore.to.card')} isChecked={restoreTo === 'drive'}
                  onChange={() => { setRestoreTo('drive'); setStick(null); refreshDrives(); }}
                  description={t(board.emmc ? 'restore.to.drive.desc' : keepOffered ? 'restore.to.card.desc.boot' : 'restore.to.card.desc')} />
              )}
            </FormGroup>
            {armbianBootGroup}
            {armbianKeep && freshGroup}
          </Form>
          {restoreTo === 'drive' && !armbianKeepSd && (
            <Alert isInline variant="info" title={t(`sd.boot.${board.sdBoot}.title`, { board: board.name })}>{t(`sd.boot.${board.sdBoot}.armbian`, { board: board.name })}</Alert>
          )}
          {armbian === 'looking' && <Content component="p">{t('restore.looking')}</Content>}
          {armbian && typeof armbian === 'object' && 'error' in armbian && <Alert isInline variant="danger" title={errorText(armbian.error)} actionLinks={armbianAgain} />}
          {armbianFound && (
            <DescriptionList isCompact isHorizontal aria-label={t('restore.found')}>
              {([
                [t('restore.file'), armbianFound.file],
                [t('restore.version'), armbianFound.version],
                [t('restore.kernel'), t('restore.withNote', { what: armbianFound.kernel, note: armbianFound.branch })],
                [t('restore.distro'), `${distroWords(armbianFound.distro)}, ${variantWords(armbianFound.variant)}`],
                [t('restore.signed'), armbianFound.signed ?? '?'],
                [t('restore.download'), formatBytes(armbianFound.size)],
                [t('restore.image'), armbianFound.imageBytes === null ? t('restore.image.later') : formatBytes(armbianFound.imageBytes)],
                [t('restore.needs'), armbianFound.minBytes === null ? t('restore.image.later') : t('restore.needs.value', { size: formatBytes(armbianFound.minBytes) })],
              ] as Array<[string, string]>).map(([k, v]) => (
                <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>
              ))}
            </DescriptionList>
          )}
          {armbianTooBig && <Alert isInline variant="danger" title={t('restore.tooBig', { need: formatBytes(armbianFound!.minBytes!), have: formatBytes(board.emmc!.bytes) })} />}
          <Content component="p">{t('restore.checks')}</Content>
          <Content component="p"><Button variant="link" isInline component="a" href={ARMBIAN_RESTORE[board.id]!.page} target="_blank">{t('restore.armbianPage')}</Button></Content>
        </>
      )}
      {factoryTask && factoryGroup}
    </StepPage>
  );
  const restoreReady = task === 'armbian' ? !!armbianFound && !armbianTooBig : factoryTask ? !!factory && !factory.refuse : true;

  // What was read from the chosen image, before anything is written.
  const windowsFound = (w: WindowsChoice) => {
    const uniq = (xs: string[]) => [...new Set(xs)];
    const builds = uniq(w.editions.map(versionText));
    const boot = w.container !== 'iso' ? null
      : !w.boot ? t('win.found.boot.none')
      : (['arm64', 'x64', 'x86'] as const).filter((k) => w.boot![k]).map((k) => t(`win.found.boot.${k}`)).join(', ') || t('win.found.boot.none');
    const rows: Array<[string, string]> = [
      [t('win.found.file'), `${w.fileName}, ${formatBytes(w.fileSize)}`],
      [t('win.found.image'), `${w.container === 'iso' ? t('win.inIso', { name: w.imageName }) : w.imageName}, ${formatBytes(w.imageSize)}`],
      [t('win.found.arch'), uniq(w.editions.map((e) => e.archName)).join(', ')],
      [t('win.found.build'), builds.join(', ')],
      ...(boot ? [[t('win.found.boot'), boot] as [string, string]] : []),
      [t('win.found.languages'), uniq(w.editions.flatMap((e) => e.languages)).join(', ') || '?'],
      [t('win.found.editions'), t('win.found.editions.value', { all: String(w.editions.length), ok: String(w.editions.filter((e) => !e.refuse).length) })],
    ];
    return (
      <DescriptionList isCompact isHorizontal aria-label={t('win.found')}>
        {rows.map(([k, v]) => (
          <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>
        ))}
      </DescriptionList>
    );
  };

  /** The image's editions with a radio each, in both modes (Simple mode lists only those it installs). */
  const editionTable = (list: NonNullable<typeof windows>['editions']) => (
    <Table aria-label={t('win.col.edition')} variant="compact">
      <Thead><Tr><Th screenReaderText={t('restore.list.pick')} /><Th>{t('win.col.edition')}</Th><Th>{t('win.col.version')}</Th><Th>{t('win.col.build')}</Th><Th>{t('win.col.installed')}</Th></Tr></Thead>
      <Tbody>
        {list.map((e) => (
          <Tr key={e.index}>
            <Td select={{ rowIndex: e.index, isSelected: index === e.index, onSelect: () => setIndex(e.index), isDisabled: !!e.refuse, variant: 'radio' }} />
            <Td dataLabel={t('win.col.edition')}>{e.name}{!windows?.refuse && checkText(e) && <div className="muted">{checkText(e)}</div>}</Td>
            <Td dataLabel={t('win.col.version')}>{unsure(e) ?? (e.version ? e.version.name : (e.release ?? t('win.preview')))}</Td>
            <Td dataLabel={t('win.col.build')}>{e.build ?? '?'}{e.spBuild ? `.${e.spBuild}` : ''}</Td>
            <Td dataLabel={t('win.col.installed')}>{e.totalBytes > 1e6 ? formatBytes(e.totalBytes) : ''}</Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );

  const windowsStep = (
    <StepPage title={t('step.windows')} lead={withHelp(soc === 'RK3588' ? t('win.lead.rk3588') : t(armv81 ? 'win.lead.armv81' : 'win.lead'), 'windowsVersion')}>
      {armv81 ? <Alert isInline variant="info" title={t('win.24h2.ok.title', { soc })}>{t('win.24h2.ok.text', { soc })}</Alert>
        : <Alert isInline variant="info" title={t('win.24h2.title')}>{t('win.24h2.text')}</Alert>}
      <ExpandableSection toggleText={t('win.get')} isIndented className="sources">
        <Content component="p">{t('win.get.text')}</Content>
        <DescriptionList isCompact>
          {WINDOWS_SOURCES.map((src) => (
            <DescriptionListGroup key={src.id}>
              <DescriptionListTerm>
                <Button variant="link" isInline component="a" href={src.url} target="_blank">{src.title[lang]}</Button>
                {src.recommended && <span className="muted"> ({src.recommended[lang]})</span>}
                {!sourceFits(src, soc) && <span className="muted"> ({t('win.get.unsuitable', { soc })})</span>}
              </DescriptionListTerm>
              <DescriptionListDescription>{boardNames(src.text[lang], lang)}</DescriptionListDescription>
            </DescriptionListGroup>
          ))}
        </DescriptionList>
      </ExpandableSection>
      <Flex spaceItems={{ default: 'spaceItemsMd' }} alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem><Button variant="secondary" onClick={() => chooseWindows(() => api.pickWindows(board?.soc))}>{t('win.choose')}</Button></FlexItem>
      </Flex>
      <div className="drop" onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) chooseWindows(() => api.dropWindows(f, board?.soc)); }}>
        {t('win.drop')}
      </div>
      {windowsError && <Alert isInline variant="danger" title={windowsError} />}
      {windows && windowsFound(windows)}
      {windows && (windows.refuse || windows.editions.every((e) => e.refuse)) && (
        <Alert isInline variant="danger" title={t('win.refused', { soc })}>
          {windows.refuse ? msg(windows.refuse) : checkText(windows.editions[0])}
        </Alert>
      )}
      {imageTooBig && <Alert isInline variant="danger" id="win-too-big" title={imageTooBig}>{t('win.tooBig.text')}</Alert>}
      {/* What this version still lacks on the board (Windows 10: NVMe and Wi-Fi drivers; 21H2: run less). */}
      {board && edition && noteTexts(board, edition, board.windowsTargets).length > 0 && (
        <Alert isInline variant="info" id="ver-notes" title={t('ver.notes.title', { version: versionText(edition) })}>
          {noteTexts(board, edition, board.windowsTargets).map((x) => <Content component="p" key={x}>{x}</Content>)}
        </Alert>
      )}
      {windows && editionTable(windows.editions)}
    </StepPage>
  );

  const languages = useMemo(() => languageChoices(lang), [lang]);
  const keyboards = useMemo(() => keyboardChoices(lang), [lang]);
  const imageLanguages = windows ? [...new Set(windows.editions.flatMap((e) => e.languages))] : [];
  // Regional formats are fine in any image; Windows' menus only come in a language the image has.
  const localeElsewhere = !!windows && imageLanguages.length > 0 && !imageHasLanguage(account.locale, imageLanguages);
  const field = (id: keyof Account, label: string, type: 'text' | 'password' = 'text') => (
    <FormGroup label={label} fieldId={`acc-${id}`} isRequired={id === 'user' || id === 'password'}>
      <TextInput id={`acc-${id}`} type={type} value={account[id] as string} autoComplete="off" spellCheck={false}
        onChange={(_e, v) => setAccount((a) => ({ ...a, [id]: v }))} />
    </FormGroup>
  );

  const GBs = (n: number) => `${(n / GiB).toFixed(1)} GB`;
  // The disk after the install, as [partition, size] rows.
  const layoutRows = (): Array<[string, string]> => {
    const rows: Array<[string, string]> = [];
    if (dest === 'emmc') rows.push([t('layout.part.firmware'), t('layout.size.kept', { size: '64 MiB' })]);
    rows.push([t('layout.part.esp'), '260 MiB'], [t('layout.part.msr'), '16 MiB']);
    if (hybridEmmc) {
      const win = layoutFree && !Number.isNaN(armbianBytes) ? layoutFree - (ESP_MIB + MSR_MIB) * MiB - armbianBytes : null;
      rows.push([t('layout.part.windows'), win !== null && win > 0 ? GBs(win) : t('layout.size.rest')]);
      rows.push([t('layout.part.armbian'), Number.isNaN(armbianBytes) ? '?' : GBs(armbianBytes)]);
      return rows;
    }
    if (!layoutChoice) { rows.push([t('layout.part.windows'), t('layout.size.rest')]); return rows; }
    if (layoutPlan && !('problem' in layoutPlan)) {
      rows.push([t('layout.part.windows'), GBs(layoutPlan.windowsBytes)]);
      if (layoutPlan.data) rows.push([t('layout.part.data', { fs: layoutPlan.data.fs === 'ntfs' ? 'NTFS' : 'exFAT', label: layoutPlan.data.label }), GBs(layoutPlan.data.bytes)]);
      if (layoutPlan.linuxReserveBytes > 0) rows.push([t('layout.part.linux'), GBs(layoutPlan.linuxReserveBytes)]);
      const other = layoutPlan.unallocatedBytes - layoutPlan.linuxReserveBytes;
      if (other >= 512 * MiB) rows.push([t('layout.part.free'), GBs(other)]);
    }
    return rows;
  };
  const layoutList = (
    <DescriptionList isCompact isHorizontal horizontalTermWidthModifier={{ default: '14rem' }} aria-label={t('layout.label')}>
      {layoutRows().map(([k, v]) => (
        <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>
      ))}
    </DescriptionList>
  );
  const hybridOffers = offerList;
  // Which system starts by default: chosen in both modes, none preselected (decided 2026-11-25).
  const hybridDefaultGroup = (
    <FormGroup role="radiogroup" fieldId="hybrid-default" label={t('hybrid.default')} isRequired isStack>
      <Radio id="hybrid-default-windows" name="hybrid-default" label="Windows" isChecked={hybridDefault === 'windows'} onChange={() => setHybridDefault('windows')}
        description={t(hybridSd ? 'hybrid.default.windows.sd' : 'hybrid.default.windows')} />
      <Radio id="hybrid-default-armbian" name="hybrid-default" label="Armbian" isChecked={hybridDefault === 'armbian'} isDisabled={!bootSup?.armbian}
        onChange={() => setHybridDefault('armbian')} description={t(keepUnknown ? 'list.wait' : bootSup?.armbian ? (hybridSd ? 'hybrid.default.armbian.on.sd' : 'hybrid.default.armbian.on') : 'hybrid.default.armbian')} />
      <FormHelperText><HelperText><HelperTextItem variant={hybridDefault ? 'default' : 'warning'}>{hybridDefault
        ? t(bootSup ? 'hybrid.default.help' : keepUnknown ? 'list.wait' : 'hybrid.default.help.none') : t('why.hybrid.default')}</HelperTextItem></HelperText></FormHelperText>
    </FormGroup>
  );
  const hybridGroup = hybridPossible && (
    <FormSection title={withHelp(t('hybrid.title'), 'dualBoot')} titleElement="h3">
      <Checkbox id="hybrid-on" label={t(sdKind ? 'hybrid.on.sd' : 'hybrid.on')}
        description={hybridKind === 'windows-and-sd' ? spaced(t('hybrid.wsd.on.desc', { where: t(`where.${dest}`) })) : t(sdKind ? 'hybrid.on.sd.desc' : 'hybrid.on.desc')} isChecked={withArmbian}
        onChange={(_e, v) => { setWithArmbian(v); if (v) { setHybridId(null); setSdDrive(null); setHybridDefault(null); if (sdKind) refreshDrives(SD_MIN); } }} />
      {/* The ROCK 4D: what the firmware must have, said before anything is chosen; the app checks it over MaskROM. */}
      {hybridKind === 'nvme-and-sd' && (
        <Alert isInline variant="warning" id="hybrid-firmware" title={t('hybrid.sd.fw.title')}>
          <Content component="p">{t('hybrid.sd.fw.text', { board: board?.name ?? '' })}</Content>
          <Content component="p">{t('hybrid.sd.flow', { board: board?.name ?? '' })}</Content>
        </Alert>
      )}
      {hybridKind === 'windows-and-sd' && (
        <Alert isInline variant="warning" id="hybrid-firmware" title={t('hybrid.sd.fw.title')}>
          <Content component="p">{t('hybrid.wsd.fw.text', { board: board?.name ?? '' })}</Content>
          <Content component="p">{spaced(t('hybrid.wsd.flow', { board: board?.name ?? '', where: t(`where.${dest}`) }))}</Content>
        </Alert>
      )}
      {hybridOn && (
        <>
          <FormGroup role="radiogroup" fieldId="hybrid-image" label={t('hybrid.image')} isRequired isStack>
            {armbianOffers === 'looking' && <Content component="p">{t('restore.list.looking')}</Content>}
            {armbianOffers && typeof armbianOffers === 'object' && 'error' in armbianOffers && <Alert isInline variant="danger" title={errorText(armbianOffers.error)} actionLinks={armbianAgain} />}
            {hybridOffers.map((o) => (
              <Radio key={o.id} id={`hybrid-${o.id}`} name="hybrid-image" isChecked={hybridId === o.id} onChange={() => setHybridId(o.id)}
                label={`${offerWords(o)}, ${distroWords(o.distro)}`}
                description={t('hybrid.image.desc', { kernel: o.kernel, branch: o.branch, size: formatBytes(o.size) }) + (o.nightly ? ` ${t('hybrid.image.nightly')}` : '')} />
            ))}
            <FormHelperText><HelperText><HelperTextItem variant={hybridId ? 'default' : 'warning'}>{hybridId ? t('hybrid.image.help') : t('why.hybrid.pick')}</HelperTextItem></HelperText></FormHelperText>
          </FormGroup>
          {hybridFound === 'looking' && <Content component="p">{t('restore.looking')}</Content>}
          {hybridFound && typeof hybridFound === 'object' && 'error' in hybridFound && <Alert isInline variant="danger" title={errorText(hybridFound.error)} actionLinks={armbianAgain} />}
          {hybridChoice && <Content component="p" className="muted">{t('hybrid.found', { file: hybridChoice.file, image: hybridChoice.imageBytes === null ? '?' : formatBytes(hybridChoice.imageBytes) })}</Content>}
          {hybridSizeGroup}
          {hybridSd && <Content component="p" id="hybrid-sd-size">{t('hybrid.sd.size', { need: hybridChoice?.minBytes ? formatBytes(hybridChoice.minBytes) : '?' })}</Content>}
          {hybridDefaultGroup}
          {bootSup?.timeout && (
            <FormGroup label={t('hybrid.timeout')} fieldId="hybrid-timeout" isRequired>
              <TextInput id="hybrid-timeout" value={pickerSecs} onChange={(_e, v) => setPickerSecs(v)} type="text" inputMode="numeric"
                validated={pickerTimeout === null ? 'error' : 'default'} />
              <FormHelperText><HelperText><HelperTextItem variant={pickerTimeout === null ? 'error' : 'default'}>
                {t(pickerTimeout === null ? 'why.hybrid.timeout' : 'hybrid.timeout.help', { min: bootSup.timeout.min, max: bootSup.timeout.max })}
              </HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
          )}
          <Alert isInline variant="info" title={t('hybrid.first.title')}>{t('hybrid.first.text')}</Alert>
        </>
      )}
    </FormSection>
  );
  const layoutGroup = staged && (
    <FormSection title={withHelp(t('layout.label'), 'layout')} titleElement="h3">
      {!hybridEmmc && <FormGroup role="radiogroup" fieldId="layout" label={t('layout.size')} isStack>
        <Radio id="layout-whole" name="layout" label={t('layout.whole')} isChecked={layoutMode === 'whole'} onChange={() => setLayoutMode('whole')} description={t('layout.whole.desc')} />
        <Radio id="layout-custom" name="layout" label={t('layout.custom')} isChecked={layoutMode === 'custom'} isDisabled={!customPossible}
          onChange={() => { setLayoutMode('custom'); if (!winGb && layoutMaxWin) setWinGb(String(Math.max(32, Math.floor(layoutMaxWin / GiB / 2)))); }}
          description={customPossible ? t('layout.custom.desc', { min: GBs(MIN_WINDOWS_CHOSEN) }) : t('layout.custom.tooSmall', { min: GBs(MIN_WINDOWS_CHOSEN) })} />
      </FormGroup>}
      {layoutMode === 'custom' && !hybridEmmc && (
        <>
          <FormGroup label={t('layout.windowsSize')} fieldId="layout-win" isRequired>
            <TextInput id="layout-win" value={winGb} onChange={(_e, v) => setWinGb(v)} type="text" inputMode="decimal" validated={layoutErr ? 'error' : 'default'} />
            <FormHelperText><HelperText><HelperTextItem variant={layoutErr ? 'error' : 'default'}>{layoutErr
              ?? (layoutMaxWin ? t('layout.windowsSize.help', { min: GBs(MIN_WINDOWS_CHOSEN), max: GBs(layoutMaxWin) }) : t('layout.windowsSize.helpNoDisk', { min: GBs(MIN_WINDOWS_CHOSEN) }))}</HelperTextItem></HelperText></FormHelperText>
          </FormGroup>
          <FormGroup role="radiogroup" fieldId="layout-rest" label={t('layout.rest')} isStack>
            <Radio id="rest-free" name="rest" label={t('layout.rest.free')} isChecked={rest === 'unallocated'} onChange={() => setRest('unallocated')} />
            <Radio id="rest-ntfs" name="rest" label={t('layout.rest.ntfs')} isChecked={rest === 'ntfs'} onChange={() => setRest('ntfs')} />
            <Radio id="rest-exfat" name="rest" label={t('layout.rest.exfat')} isChecked={rest === 'exfat'} onChange={() => setRest('exfat')} description={t('layout.rest.exfat.desc')} />
          </FormGroup>
          {rest !== 'unallocated' && (
            <FormGroup label={t('layout.dataLabel')} fieldId="layout-label">
              <TextInput id="layout-label" value={dataLabel} onChange={(_e, v) => setDataLabel(v)} />
            </FormGroup>
          )}
          <FormGroup label={t('layout.linux')} fieldId="layout-linux">
            <TextInput id="layout-linux" value={linuxGb} onChange={(_e, v) => setLinuxGb(v)} type="text" inputMode="decimal" />
            <FormHelperText><HelperText><HelperTextItem>{t('layout.linux.help')}</HelperTextItem></HelperText></FormHelperText>
          </FormGroup>
        </>
      )}
      <FormGroup fieldId="layout-preview" label={layoutDisk ? t(dest === 'emmc' ? 'layout.preview.emmc' : 'layout.preview.drive', { size: GBs(layoutDisk) }) : t('layout.preview.later')}>
        {layoutDisk && layoutList}
      </FormGroup>
    </FormSection>
  );

  // For a Windows 10 image: why the drivers come from another release, or that the chosen ones are not for Windows 10.
  const safeWin10 = defaultDriverRelease(driverList, null, edition?.build, boardId);
  const safeWin10Rel = safeWin10.why === 'win10' ? driverList.find((r) => r.tag === safeWin10.tag) ?? null : null;
  const driverAlert = !edition ? null : driverNotice === 'warn' ? (
    <Alert isInline variant="warning" id="drivers-win10" title={t('drv.win10.warn.title', { label: driverWords })}
      actionLinks={mode === 'advanced' && safeWin10Rel ? <AlertActionLink onClick={() => setDriverPick(safeWin10Rel.tag)}>{t('drv.win10.use', { label: driverName(safeWin10Rel) })}</AlertActionLink> : undefined}>
      {t(safeWin10Rel ? 'drv.win10.warn' : 'drv.win10.warn.none')}
    </Alert>
  ) : driverNotice === 'unknown' ? (
    <Alert isInline variant="info" id="drivers-win10" title={t('drv.win10.unknown', { label: driverWords })} />
  ) : driverAuto.why === 'win10' && driverTag === driverAuto.tag ? (
    <Alert isInline variant="info" id="drivers-win10" title={t('drv.win10.switched', { label: driverWords, winpe: releases?.winpe?.tier.label ?? '' })} />
  ) : null;
  const driverOption = (r: DriverRelease) => t(`drv.opt.${win10Support(r, isWin10 ? edition!.build! : WIN10_REFERENCE, boardId)}`, { name: t(`drv.kind.${r.kind}`, { name: driverName(r) }) });
  const toolsGroup = (
    <FormGroup label={t('tools.label')} fieldId="rk-tools" role="group">
      <Checkbox id="rk-tools" label={t('tools.on')} isChecked={rkTools} isDisabled={!toolsThere} onChange={(_e, v) => setRkToolsOn(v)}
        description={board && !toolsBoard ? t('tools.notBoard', { board: board.name, soc: board.soc }) : toolsThere ? t('tools.desc') : t(releases?.winpe ? 'tools.missing' : 'list.wait')} />
      <Checkbox id="charsiu-desktop" label={t('charsiu.on')} isChecked={charsiuDesktop} isDisabled={!charsiuThere} onChange={(_e, v) => setCharsiuOn(v)}
        description={board && !board.npu ? t('charsiu.noNpu', { board: board.name, soc: board.soc })
          : releases?.charsiu ? t('charsiu.desc', { tag: releases.charsiu.tag, size: formatBytes(releases.charsiu.size) }) : t('charsiu.missing')} />
    </FormGroup>
  );
  const setupStep = (
    <StepPage title={t('step.setup')} lead={t('setup.lead')}>
      <Form onSubmit={(e) => e.preventDefault()} className="setup-form">
        <FormGroup role="radiogroup" fieldId="first" label={t('setup.first')} labelHelp={<Help id="windowsSetup" />} isStack>
          <Radio id="first-oobe" name="first" label={t('setup.oobe')} isChecked={!skip} onChange={() => setSkip(false)} description={t('setup.oobe.desc')} />
          <Radio id="first-skip" name="first" label={t('setup.skip')} isChecked={skip} onChange={() => setSkip(true)} description={t('setup.skip.desc')} />
        </FormGroup>
        {skip && (
          <>
            {field('user', t('setup.user'))}
            {field('password', t('setup.password'), 'password')}
            <FormGroup label={t('setup.password2')} fieldId="acc-password2" isRequired>
              <TextInput id="acc-password2" type="password" value={password2} autoComplete="off" onChange={(_e, v) => setPassword2(v)}
                validated={passwordMismatch && password2 ? 'error' : 'default'} />
            </FormGroup>
            {field('computerName', t('setup.computer'))}
            <FormGroup label={t('setup.locale')} fieldId="acc-locale">
              <Picker id="acc-locale" value={account.locale} choices={languages} none={t('setup.locale.none')} clearLabel={t('picker.clear')} noMatch={t('picker.none')}
                onChange={(v) => { localePicked.current = true; setAccount((a) => ({ ...a, locale: v })); }} />
              <FormHelperText><HelperText><HelperTextItem variant={localeElsewhere ? 'warning' : 'default'}>
                {localeElsewhere ? t('setup.locale.notInImage', { tag: account.locale, has: imageLanguages.join(', ') }) : t('setup.locale.help')}
              </HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
            <FormGroup label={t('setup.keyboard')} fieldId="acc-keyboard">
              <Picker id="acc-keyboard" value={account.keyboard} choices={keyboards} none={t('setup.keyboard.none')} clearLabel={t('picker.clear')} noMatch={t('picker.none')}
                onChange={(v) => setAccount((a) => ({ ...a, keyboard: v }))} />
            </FormGroup>
            <FormGroup label={t('setup.timezone')} fieldId="acc-timeZone">
              <Picker id="acc-timeZone" value={account.timeZone} choices={TIME_ZONES} none={t('setup.timezone.none')} clearLabel={t('picker.clear')} noMatch={t('picker.none')}
                showDetail={false} onChange={(v) => setAccount((a) => ({ ...a, timeZone: v }))} />
            </FormGroup>
            <Checkbox id="acc-auto" label={t('setup.autologon')} description={t('setup.autologon.desc')} isChecked={account.autoLogonAlways}
              onChange={(_e, v) => setAccount((a) => ({ ...a, autoLogonAlways: v }))} />
            {(accountErr || (passwordMismatch && password2)) && (
              <HelperText><HelperTextItem variant="error">{accountErr ? t(accountErr) : t('setup.password.mismatch')}</HelperTextItem></HelperText>
            )}
            <Content component="p" className="muted">{t('setup.secret')}</Content>
          </>
        )}
        <FormGroup label={t('setup.updates')} fieldId="oobe-updates" role="group">
          <Switch id="oobe-updates" label={t('setup.updates.off')} isChecked={oobeSkipPick} onChange={(_e, v) => setOobeSkipPick(v)} />
          <FormHelperText><HelperText><HelperTextItem>{t('setup.updates.desc')}</HelperTextItem></HelperText></FormHelperText>
        </FormGroup>
        <FormGroup label={t('setup.ssh')} labelHelp={<Help id="ssh" />} fieldId="ssh" role="group">
          <Switch id="ssh" label={t('setup.ssh.on')} isChecked={ssh} onChange={(_e, v) => setSsh(v)} />
          <FormHelperText><HelperText><HelperTextItem>{t('setup.ssh.desc', { version: OPENSSH.version })}</HelperTextItem></HelperText></FormHelperText>
        </FormGroup>
        {ssh && (
          <FormGroup label={t('setup.ssh.key')} fieldId="ssh-key">
            <TextArea id="ssh-key" value={sshKey} onChange={(_e, v) => setSshKey(v)} rows={2} resizeOrientation="vertical" spellCheck={false}
              validated={keyErr ? 'error' : 'default'} />
            <FormHelperText><HelperText><HelperTextItem variant={keyErr ? 'error' : 'default'}>{keyErr ? t(keyErr) : t('setup.ssh.key.help')}</HelperTextItem></HelperText></FormHelperText>
          </FormGroup>
        )}
        {freshGroup}
        {hybridGroup}
        {layoutGroup}
        <FormGroup label={t('setup.drivers')} labelHelp={<Help id="driverPackage" />} fieldId="drivers" role="group">
          {driverList.length > 0 && (
            <>
              <FormSelect id="driver-release" aria-label={t('drv.select')} value={driverTag ?? ''} onChange={(_e, v) => setDriverPick(v || null)}>
                {!driverTag && <FormSelectOption value="" label={t('drv.opt.winpe', { label: releases?.winpe?.tier.label ?? '' })} />}
                {driverList.map((r) => <FormSelectOption key={r.tag} value={r.tag} label={driverOption(r)} />)}
              </FormSelect>
              <FormHelperText><HelperText><HelperTextItem>{board && !board.npu ? t('drv.select.help.nonpu', { soc: board.soc }) : t('drv.select.help')}{driverPick && driverPick !== driverAuto.tag && (
                <>{' '}<Button variant="link" isInline onClick={() => setDriverPick(null)}>{t('drv.reset')}</Button></>)}</HelperTextItem></HelperText></FormHelperText>
            </>
          )}
          {driverAlert}
          {optOffered.length > 0 && (
            <FormGroup role="group" fieldId="opt-drivers" label={t('drv.optional.label')} isStack>
              {optOffered.map((o) => (
                <Checkbox key={o.dir} id={`opt-driver-${o.dir}`} label={`${o.what} (${o.dir})`} isChecked={optChosen.includes(o.dir)}
                  onChange={(_e, v) => setOptPick((p) => (v ? [...p.filter((d) => d !== o.dir), o.dir] : p.filter((d) => d !== o.dir)))} />
              ))}
              <FormHelperText><HelperText><HelperTextItem variant={optChosen.length ? 'warning' : 'default'}>{t('drv.optional.help')}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
          )}
          {ehciGroup}
          <Content component="p" id="drivers-auto">{packageThere
            ? t('setup.drivers.auto', { all: t(board ? BOARD_BASE_KIND[board.id] : 'drivers.kind.all'), board: board?.name ?? '', soc: board?.soc ?? '', extra: boardKinds })
            : t('setup.drivers.winpe')}</Content>
          <Content component="p" className="muted">{t('setup.drivers.desc')}</Content>
          <Flex spaceItems={{ default: 'spaceItemsMd' }} alignItems={{ default: 'alignItemsCenter' }}>
            <FlexItem><Button variant="secondary" onClick={chooseDrivers}>{t('setup.drivers.choose')}</Button></FlexItem>
            {drivers && (
              <FlexItem>
                {t('setup.drivers.chosen', { name: drivers.name, infs: drivers.infs, files: drivers.files, size: formatBytes(drivers.bytes) })}{' '}
                <Button variant="link" isInline onClick={() => setDrivers(null)}>{t('setup.drivers.remove')}</Button>
              </FlexItem>
            )}
          </Flex>
          {driversError && <Alert isInline variant="danger" title={driversError} />}
        </FormGroup>
        {toolsGroup}
        <FormGroup label={t('trim.label')} fieldId="trim" role="group" isStack>
          <Content component="p" className="muted">{t('trim.desc')}</Content>
          {trimKeys.map((k) => (
            <Checkbox key={k} id={`trim-${k}`} label={t(`trim.${k}`)} description={t(`trim.${k}.desc`)} isChecked={trimPick[k]}
              onChange={(_e, v) => setTrimPick((x) => ({ ...x, [k]: v }))} />
          ))}
          {(trimPick.removeEdge || trimPick.removeStore) && <Alert isInline variant="warning" title={t('trim.warn.title')}>
            {[trimPick.removeEdge ? t('trim.warn.edge') : '', trimPick.removeStore ? t('trim.warn.store') : ''].filter(Boolean).join(' ')}</Alert>}
          <Flex><FlexItem><Button variant="link" isInline onClick={() => setTrimPick(RECOMMENDED_TRIM)}>{t('trim.recommended')}</Button></FlexItem>
            <FlexItem><Button variant="link" isInline onClick={() => setTrimPick(NO_TRIM)}>{t('trim.none')}</Button></FlexItem></Flex>
        </FormGroup>
      </Form>
    </StepPage>
  );

  // Armbian next to Windows on an SD card reads the board's firmware over MaskROM first, though Windows may go to a drive.
  const maskromCard = maskromOffHere ? <MaskromOffNote note={offNote} reason={closed?.reason?.[lang]} board={board?.name ?? ''} web={maskromJob !== null && onWebflash(maskromJob, !!board?.webflash)} /> : board && needsMaskrom && (
    <Card>
      <CardTitle>{withHelp(t('maskrom.title'), 'maskrom')}</CardTitle>
      <CardBody>
        <Stack hasGutter>
          <RockusbTestNote />
          {usbJob && <WriteWayPicker way={way} onWay={setWay} shown={shownOffered ? usbShown : null} onShown={setUsbShown} />}
          <List component="ol" type={OrderType.number}>{maskromSteps(board).map((s) => <ListItem key={s}>{s}</ListItem>)}</List>
          {maskromNote(board) && <Content component="p">{maskromNote(board)}</Content>}
          <MaskromLive board={board.name} soc={board.soc} pid={board.maskromPid} loaderModeOff={loaderModeOff} />
          <DriversNote />
        </Stack>
      </CardBody>
    </Card>
  );

  // "Armbian; the list of systems shows for 3 s at boot. Written to the board's UEFI settings." and the like.
  const bootReview = (): string => {
    if (!hybridDefault) return t('review.notChosen');
    const name = hybridDefault === 'armbian' ? 'Armbian' : 'Windows';
    if (!bootValues || !bootChoice) return t('review.hybrid.default.none', { name });
    const secs = bootChoice.edits.OsPickerTimeout;
    return t(secs === undefined ? 'review.hybrid.default.value.notimeout' : secs === 0 ? 'review.hybrid.default.value.nolist' : 'review.hybrid.default.value', { name, secs: secs ?? 0 });
  };
  let reviewRows: Array<[string, React.ReactNode]> = [];
  let why: string | null = null;
  let goLabel = t('go.connect');
  if (board && task) {
    reviewRows.push([t('review.board'), onBoard ? t('review.board.here', { board: board.name }) : t('review.board.maskrom', { board: board.name })]);
    if (task === 'windows') {
      reviewRows = reviewRows.concat(([
        [t('review.windows'), edition ? t('review.windows.value', { edition: edition.name, version: versionText(edition), build: `${edition.build}${edition.spBuild ? `.${edition.spBuild}` : ''}`, file: windows!.fileName }) : t('review.notChosen')],
        [t('review.winpe'), releases?.winpe ? `woa-rockchip ${releases.winpe.tier.label} (${releases.winpe.file})${tierWord(releases.winpe.tier)}` : t('review.unavailable')],
        [t('review.setup'), skipOn ? t('review.setup.skip', { user: account.user, auto: account.autoLogonAlways ? t('review.setup.auto') : '' }) : t('review.setup.oobe')],
        // The codes the answer file gets, as picked on the setup step.
        ...(skipOn ? [[t('review.intl'), t('review.intl.value', {
          locale: account.locale || t('setup.locale.none'),
          keyboard: account.keyboard || (account.locale ? account.locale : t('setup.locale.none')),
          zone: account.timeZone || t('setup.timezone.none'),
        })] as [string, string]] : []),
        [t('setup.updates'), t(oobeSkip ? 'review.updates.off' : 'review.updates.on')],
        [t('review.ssh'), ssh ? t('review.ssh.on', { key: sshKey.trim() ? t('review.ssh.key') : '' }) : t('review.ssh.off')],
        [t('review.drivers'), t(packageThere ? 'review.drivers.package' : 'review.drivers.value', { label: driverWords, file: driverFile, extra: drivers ? t('review.drivers.extra', { name: drivers.name }) : '' })
          + (driverNotice === 'warn' ? t('review.drivers.win10') : '') + (optChosen.length ? t('review.drivers.optional', { list: optChosen.join(', ') }) : '')
          + (ehciAsked ? t(ehciOn ? 'review.drivers.ehci' : 'review.drivers.ehci.off') : '')],
        [t('review.trim'), anyTrim(trim) ? trimKeys.filter((k) => trim[k]).map((k) => t(`trim.${k}`)).join('; ') : t('review.trim.none')],
        [t('review.tools'), rkTools ? t('tools.on') : t('review.trim.none')],
        [t('review.charsiu'), charsiuDesktop ? t('review.charsiu.on', { tag: releases?.charsiu?.tag ?? '' }) : t('review.trim.none')],
        [t('review.target'), t(`review.target.${dest}.${method}`)],
        ...(hybridOn ? [[t('review.armbian'), hybridChoice ? t('review.armbian.value', { what: `${offerWords(hybridChoice)}, ${distroWords(hybridChoice.distro)}`, version: hybridChoice.version, kernel: hybridChoice.kernel }) : t('review.notChosen')] as [string, string]] : []),
        ...(hybridOn ? [[t('review.hybrid.default'), bootReview()] as [string, string]] : []),
        ...(staged ? [[t('layout.label'), layoutDisk ? layoutRows().map(([k, v]) => `${k}: ${v}`).join('; ') : t('layout.preview.later')] as [string, string]] : []),
        ...(freshPossible ? [[t('review.fresh'), fresh ? t('review.fresh.on', { tag: fwTag, file: fwRelease?.file ?? '' }) : t('review.fresh.off')] as [string, string]] : []),
        ...(fresh ? [[t('review.fresh.settings'), t(freshKeep ? 'review.fresh.settings.keep' : 'review.fresh.settings.reset')
          + (hybridOn && bootChoice ? ` ${t('review.fresh.settings.boot')}` : '')] as [string, string]] : []),
        [t('review.erased'), dest === 'emmc' ? t(fresh ? 'review.erased.fresh' : board?.otherUefi ? otherKey('review.erased.windows.other') : 'review.erased.windows') : disk ? t('review.erased.disk', { drive: driveName(disk)! }) : t('review.disk.choose')],
        // From an SD card: the board's NVMe drive is erased too, on the board, after ERASE is typed there (stage-scripts.ts).
        ...(dest === 'board-nvme' ? [[t('review.erased.boardNvme.label'), t('review.erased.boardNvme', { board: board.name })] as [string, string]] : []),
        ...(hybridSd ? [
          [t('review.erased.sd.label'), sdDrive ? t('review.erased.disk', { drive: driveName(sdDrive)! }) : t('review.sd.choose')],
          [t('review.hybrid.check'), fresh && hybridSdEmmc ? t('review.hybrid.check.fresh') : t('review.hybrid.check.value', { board: board.name })],
        ] as Array<[string, string]> : []),
        ...(method === 'stage' ? [
          [t('review.written'), t(dest === 'emmc' ? 'review.written.windows' : `review.written.windows.${dest}`, { size: windows ? formatBytes(windows.imageSize + 560e6) : '' }) + (onBoard || dest !== 'emmc' ? '' : t('review.written.maskrom'))],
          [t('review.checked'), dest !== 'emmc' ? t('review.checked.disk') : onBoard ? t('review.checked.here') : t('review.checked.maskrom')],
          [t('review.then'), t(dest === 'emmc' ? 'review.then.windows' : dest === 'board-nvme' ? 'review.then.windows.board-nvme' : 'review.then.windows.disk') + (hybridSd ? ` ${t('review.then.armbian.sd')}` : hybridOn ? ` ${t('review.then.armbian')}` : '')],
        ] as Array<[string, string]> : [
          [t('review.checked'), dest === 'emmc' ? t('review.checked.host.emmc') : t('review.checked.host.disk')],
          ...(hybridSd ? [[t('review.then'), t('review.then.armbian.sd')] as [string, string]] : []),
        ] as Array<[string, string]>),
      ] as Array<[string, string]>));
      if (!edition) why = t('why.windows');
      else if (imageTooBig) why = imageTooBig;
      else if (hybridOn && !hybridId) why = t('why.hybrid.pick');
      else if (hybridOn && !hybridDefault) why = t('why.hybrid.default');
      else if (hybridOn && bootSup?.timeout && pickerTimeout === null) why = t('why.hybrid.timeout', { min: bootSup.timeout.min, max: bootSup.timeout.max });
      else if (!setupOk) why = t('why.setup');
      if (!releases?.winpe) why = t('why.winpe');
      else if (releases.winpe.fromIso && method !== 'host' && windows && windows.container !== 'iso') why = t('why.winpeIso');
      else if (noPackage) why = t('why.drivers');
      if (otherFwMissing) why = t('task.windows.noFw', { project: board.otherUefi?.project ?? '', board: board.name });
      if (fwNoWindows) why = t('why.noWindows', { board: board.name, tag: fwTag });
      if (onBoard && here?.emmcRefusal) why = msg(here.emmcRefusal);
      if (fresh && !fwRelease) why = t('why.fresh.noFirmware', { tag: fwTag });
      if (dest !== 'emmc' && !disk) why = t('review.disk.choose');
      else if (hybridSd && (!sdDrive || sdDrive === disk)) why = t('review.sd.choose');
      goLabel = hybridSd ? t('go.connect') : onBoard || dest !== 'emmc' || method === 'host' ? t('go.erase') : t('go.connect');
    } else if (task === 'upgrade') {
      reviewRows = reviewRows.concat([
        [t('review.firmware'), upgradeReady ? `${upgrade.version ?? t('upgrade.noVersion')} (${upgrade.origin})` : t('review.notChosen')],
        [t('review.written'), t('review.upgrade.written')],
        [t('review.upgrade.kept'), keepSettings ? t('review.upgrade.kept.keep') : t('review.upgrade.kept.reset')],
        ...(flashOn ? [[t('review.uefiSettings'), flashLines(settingsList!.options!, flashEdits, settingWords).join('; ')] as [string, string]] : []),
        [t('review.checked'), t('review.upgrade.checked')],
        [t('review.then'), t('review.upgrade.then')],
      ] as Array<[string, string]>);
      if (!upgradeReady) why = t('why.upgrade');
      goLabel = t('go.connect');
    } else if (task === 'settings') {
      reviewRows = reviewRows.concat([
        [t('review.settings.read'), t(board.spi ? 'review.settings.read.spinor' : 'review.settings.read.emmc')],
        [t('review.settings.list'), settingsList?.options ? t('review.settings.list.value', { tag: settingsList.tag ?? '?', n: settingsList.options.length }) : releases && fwUnknown ? t('list.wait') : msg(settingsList?.why ?? t('review.unavailable'))],
        [t('review.written'), t('review.settings.written')],
        [t('review.checked'), t('review.settings.checked')],
      ]);
      goLabel = t('go.connect');
    } else if (task === 'usb-drive') {
      reviewRows = reviewRows.concat([
        [t('ud.happens'), t(driveChanges ? 'ud.what.changes' : 'ud.what.read')],
        [t('review.written'), t('ud.fw.maybe')],
        [t('review.checked'), t('ud.checked')],
        [t('review.then'), t('s.after.usb-drive')],
      ]);
      if (!driveOk) why = t(fwUnknown ? 'list.wait' : 'ud.later');
      goLabel = t('s.start');
    } else if (task === 'partitions') {
      reviewRows = reviewRows.concat([
        [t('review.settings.read'), t('review.parts.read', { storage: storageWord(board, task) })],
        [t('review.written'), t('review.parts.written')],
        [t('review.checked'), t('review.parts.checked')],
      ]);
      goLabel = t('go.read');
    } else if (driveTask) {
      const drive = driveName(stick);
      reviewRows = reviewRows.concat([
        [t('review.written'), task === 'armbian'
          ? (armbianFound ? `${t('review.restore.armbian', { what: `${offerWords(armbianFound)}, ${distroWords(armbianFound.distro)}`, version: armbianFound.version, kernel: armbianFound.kernel, branch: armbianFound.branch, file: armbianFound.file })}. ${t('review.drive.written.armbian')}` : t('review.unavailable'))
          : task === 'factory-card' ? (factory ? `${t('review.restore.factory', { file: factory.fileName, chip: factory.chip, model: factory.model, version: factory.version })}. ${t('review.drive.written.factory')}` : t('review.notChosen'))
          : (sdRelease ? t('review.drive.written.uefi', { tag: releases!.firmware!.tier.label, file: sdRelease.file }) : t('review.unavailable'))],
        ...(keepOffered ? [[t('armbian.boot'), armbianKeep ? `${t('armbian.boot.keep')}. ${t('armbian.boot.keep.windows')}` : t('armbian.boot.card')] as [string, string]] : []),
        ...(armbianKeepSd ? [
          [t('review.hybrid.default'), t('review.keepSd.default')],
          [t('review.hybrid.check'), t('review.keepSd.check', { board: board.name })],
        ] as Array<[string, string]> : []),
        [t('review.erased'), drive ? t('review.stick.erased', { drive }) : t('review.drive.choose')],
        [t('review.checked'), t('review.stick.checked')],
        [t('review.then'), armbianKeepSd ? t('review.keepSd.then') : task === 'factory-card' ? t(`sd.factory.${board.id}`) : t(`sd.boot.${board.sdBoot}.${task === 'armbian' ? 'armbian' : 'uefi'}`, { board: board.name })],
      ] as Array<[string, string]>);
      if (task === 'uefi-sd') reviewRows.splice(2, 0, ...fwFeatureRow());
      if (restoreTask && !restoreReady) why = t(task === 'armbian' ? 'why.restore.armbian' : 'why.restore.factory');
      else if (armbianKeepSd && !bootChoice) why = t('why.keep.boot');
      else if (!stick) why = t('review.drive.choose');
      goLabel = armbianKeepSd ? t('go.connect') : t('go.erase');
    } else if (armbianKeep) {
      reviewRows = reviewRows.concat([
        [t('review.written'), armbianFound ? `${t('review.restore.armbian', { what: `${offerWords(armbianFound)}, ${distroWords(armbianFound.distro)}`, version: armbianFound.version, kernel: armbianFound.kernel, branch: armbianFound.branch, file: armbianFound.file })}. ${t('review.keep.written')}` : t('review.unavailable')],
        [t('review.fresh'), fresh ? t('review.fresh.on.armbian', { tag: fwTag, file: fwRelease?.file ?? '' }) : t('review.fresh.off')],
        ...(fresh ? [[t('review.fresh.settings'), `${t(freshKeep ? 'review.fresh.settings.keep' : 'review.fresh.settings.reset')} ${t('review.fresh.settings.boot')}`] as [string, string]] : []),
        [t('review.hybrid.default'), t('review.keep.default')],
        [t('review.hybrid.check'), fresh ? t('review.keep.check.fresh') : t('review.keep.check', { board: board.name })],
        [t('review.erased'), t('review.keep.erased')],
        [t('review.checked'), t('review.restore.checked')],
        [t('review.then'), t('review.keep.then')],
      ] as Array<[string, string]>);
      if (!restoreReady) why = t('why.restore.armbian');
      else if (!bootChoice) why = t('why.keep.boot');
      if (fresh && !fwRelease) why = t('why.fresh.noFirmware', { tag: fwTag });
      goLabel = t('go.connect');
    } else if (restoreTask) {
      reviewRows = reviewRows.concat([
        [t('review.written'), task === 'armbian'
          ? (armbianFound ? `${t('review.restore.armbian', { what: `${offerWords(armbianFound)}, ${distroWords(armbianFound.distro)}`, version: armbianFound.version, kernel: armbianFound.kernel, branch: armbianFound.branch, file: armbianFound.file })}. ${t('review.restore.written.armbian')}` : t('review.unavailable'))
          : (factory ? `${t('review.restore.factory', { file: factory.fileName, chip: factory.chip, model: factory.model, version: factory.version })}. ${t('review.restore.written.factory', { n: factory.partitions.filter((p) => p.lba !== null).length })}` : t('review.notChosen'))],
        [t('review.erased'), t(erasedKey)],
        [t('review.checked'), t('review.restore.checked')],
        [t('review.then'), task === 'armbian' ? t('review.restore.then.armbian') : t('review.restore.then.factory')],
      ]);
      if (!restoreReady) why = task === 'armbian' ? t('why.restore.armbian') : t('why.restore.factory');
      goLabel = t('go.connect');
    } else if (task === 'stick') {
      reviewRows = reviewRows.concat([
        [t('review.written'), releases?.winpe ? t(releases.winpe.fromIso ? 'review.stick.iso' : 'review.stick.written', { tag: releases.winpe.tier.label, file: releases.winpe.file }) : t('review.unavailable')],
        [t('review.erased'), stick ? t('review.stick.erased', { drive: driveName(stick)! }) : t('review.stick.choose')],
        [t('review.checked'), t('review.stick.checked')],
      ]);
      if (!stick) why = t('why.stick');
      goLabel = t('go.erase');
    } else if (board.otherUefi) {
      // Another project's firmware (TaishanPi 1M): no features list, settings editor or on-board write.
      const tg = firmwareTargets(board).find((x) => x.id === task)!;
      reviewRows = reviewRows.concat([
        [t('review.firmware'), otherFw ? `${otherFw.project} ${otherFw.tag}, ${otherFw.file}` : t('review.unavailable')],
        [t('review.written'), task === 'uefi-keep' ? t(otherKey('review.fw.parts')) : t('review.fw.whole', { lba: 0 })],
        [t('review.erased'), fwText(board, tg, 'erases')],
        [t('review.checked'), t('review.checked.fw.maskrom')],
        [t('review.then'), fwText(board, tg, 'done')],
      ] as Array<[string, string]>);
      if (!otherFw) why = t('why.firmware.other', { project: board.otherUefi.project });
      goLabel = t('go.connect');
    } else {
      const tg = firmwareTargets(board).find((x) => x.id === task)!;
      reviewRows = reviewRows.concat([
        [t('review.firmware'), fwRelease ? `edk2-rk3576 ${releases!.firmware!.tier.label}, ${fwRelease.file}${tierWord(releases!.firmware!.tier)}` : t('review.unavailable')],
        [t('review.written'), tg.slice ? t('review.fw.slice', { a: tg.slice[0], b: tg.slice[1], lba: tg.lba }) : t('review.fw.whole', { lba: tg.lba })],
        [t('review.erased'), fwText(board, tg, 'erases')],
        ...(flashOn ? [[t('review.uefiSettings'), flashLines(settingsList!.options!, flashEdits, settingWords).join('; ')] as [string, string]] : []),
        [t('review.checked'), onBoard ? t('review.checked.fw.here') : board.spi ? t('review.checked.fw.spi') : t('review.checked.fw.maskrom')],
        [t('review.then'), fwText(board, tg, 'done')],
      ] as Array<[string, string]>);
      if (fwRelease) reviewRows.splice(2, 0, ...fwFeatureRow());
      if (!fwRelease) why = t('why.firmware');
      if (onBoard && board.firmwareStorage === 'emmc' && here?.emmcRefusal) why = msg(here.emmcRefusal);
      if (onBoard && board.firmwareStorage === 'spinor' && !here?.mtd.length) why = t('why.mtd');
      goLabel = onBoard ? t('go.erase') : t('go.connect');
    }
    // Whatever else is missing: without the list nothing can be said to be unsupported or ready.
    if (listWaits) why = t('list.why');
  }

  const erases = task !== 'upgrade' && task !== 'settings' && task !== 'partitions' && task !== 'usb-drive';
  const askTitle = !board || !task ? '' : driveTask ? t('ask.drive.title') : armbianKeep ? t('ask.keep.title') : restoreTask ? t('ask.restore.title') : task === 'stick' ? t('ask.stick.title')
    : hybridSdEmmc ? t('ask.hybridSd.emmc.title') : hybridSd ? t('ask.hybridSd.title') : onPc ? t('ask.disk.title') : task === 'windows' && method === 'host' ? t('ask.host.title')
    : onBoard ? t('ask.here.title', { storage: storageWord(board, task) }) : t('ask.connect.title');
  const askText = !board || !task ? '' : driveTask ? t(armbianKeepSd ? 'ask.keepSd.text' : 'ask.drive.text', { drive: driveName(stick) ?? '' })
    : armbianKeep ? t('ask.keep.text') : restoreTask ? t('ask.restore.text')
    : task === 'stick' ? t('ask.stick.text')
    : hybridSdEmmc ? t('ask.hybridSd.emmc.text', { board: board.name, card: driveName(sdDrive) ?? '' })
    : hybridSd ? t('ask.hybridSd.text', { board: board.name, drive: driveName(disk) ?? '', card: driveName(sdDrive) ?? '' })
    : onPc ? t('ask.disk.text', { drive: driveName(disk) ?? '' })
      : task === 'windows' && method === 'host' ? t('ask.host.text')
    : onBoard ? `${here?.emmc && (task === 'windows' || board.firmwareStorage === 'emmc') ? `${here.emmc.model}, ${here.emmc.device}, ${GB(here.emmc.bytes)}. ` : ''}${task === 'windows' ? t('ask.here.windows') : ''}${t('ask.here.password')}`
      : t('ask.connect.text');

  // The drive Windows goes onto and the SD card Armbian goes onto, each picked by name (Review, and Simple mode's Confirm).
  const drivePickers = (
    <>
      {onPc && (
        <FormGroup role="radiogroup" fieldId="disk" label={t(`review.drive.${dest}`)} isStack>
          {drives === null ? <Content component="p">{t('review.usb.looking')}</Content>
            : diskChoices.length === 0 ? <Content component="p">{t(dest === 'board-nvme' ? 'review.drive.none.card' : 'review.drive.none')}</Content>
              : diskChoices.map((x) => (
                <Radio key={x.device} id={`disk-${x.device}`} name="disk" isChecked={disk === x.device} isDisabled={hybridSd && sdDrive === x.device}
                  onChange={() => setDisk(x.device)} label={`${x.description} (${sizeWords(x.size)})`} description={driveNote(x, dest === 'nvme')} />
              ))}
          <Button variant="link" isInline onClick={refreshDisks}>{t('refresh')}</Button>
        </FormGroup>
      )}
      {/* ROCK 4D and CM5-IO: the SD card Armbian goes onto (beside the NVMe drive, or alone with Windows on the eMMC). */}
      {hybridSd && (
        <FormGroup role="radiogroup" fieldId="sd-drive" label={t('review.drive.armbianSd')} isStack>
          {drives === null ? <Content component="p">{t('review.usb.looking')}</Content>
            : drives.length === 0 ? <Content component="p">{t('review.usb.none')}</Content>
              : drives.map((x) => {
                const small = !!hybridChoice?.minBytes && x.size < hybridChoice.minBytes;
                const taken = x.device === disk;
                return (
                  <Radio key={x.device} id={`sd-${x.device}`} name="sd-drive" isChecked={sdDrive === x.device && !small && !taken} isDisabled={small || taken}
                    onChange={() => setSdDrive(x.device)} label={`${x.description} (${sizeWords(x.size)})`}
                    description={taken ? t('drive.forWindows', { device: x.device }) : small ? t('drive.tooSmall', { device: x.device, need: sizeWords(hybridChoice!.minBytes!) }) : driveNote(x)} />
                );
              })}
          <Button variant="link" isInline onClick={refreshDisks}>{t('refresh')}</Button>
        </FormGroup>
      )}
      {/* The WinPE stick, or the card or drive an image goes onto (Armbian, the SD card firmware). */}
      {(task === 'stick' || driveTask) && (
        <FormGroup role="radiogroup" fieldId="stick" label={t(cardOnly ? 'review.card' : driveTask ? 'review.drive' : 'review.usb')} isStack>
          {drives === null ? <Content component="p">{t('review.usb.looking')}</Content>
            : drives.length === 0 ? <Content component="p">{t('review.usb.none')}</Content>
              : drives.map((x) => {
                const need = task === 'armbian' ? armbianFound?.minBytes : task === 'factory-card' ? factory?.cardBytes : null;
                const small = !!need && x.size < need;
                return (
                  <Radio key={x.device} id={`stick-${x.device}`} name="stick" isChecked={stick === x.device && !small} isDisabled={small} onChange={() => setStick(x.device)}
                    label={`${x.description} (${sizeWords(x.size)})`}
                    description={small ? t('drive.tooSmall', { device: x.device, need: sizeWords(need!) }) : driveNote(x)} />
                );
              })}
          <Button variant="link" isInline onClick={() => refreshDrives()}>{t('refresh')}</Button>
        </FormGroup>
      )}
    </>
  );
  // Over any other reason: nothing else to choose would make it work here.
  if (maskromOffHere) why = maskromOffText(t, board?.name ?? '', offNote);
  const reviewStep = () => (
    <StepPage title={t('step.review')}>
      {facts ? <ConfirmBody facts={facts} /> : <Rows rows={reviewRows as Row[]} />}
      {board && task && <Content component="p" id="review-erase"><strong>{askTitle}</strong> {askText}</Content>}
      {drivePickers}
      {(task === 'uefi' || task === 'uefi-keep') && flashPicker}
      {maskromCard}
    </StepPage>
  );

  // --- Simple mode -------------------------------------------------------------
  // Simple mode's boards, tasks and targets come from simple-mode.ts: every board with every task Advanced mode
  // has for it, Windows on the eMMC or (ROCK 4D) the NVMe drive, the firmware writes for the board's storage.
  const simpleTarget: Dest = board ? simpleWindowsTarget(board, withArmbian && simpleHybrid(board)) ?? 'emmc' : 'emmc';
  const simpleTaskList: Task[] = board ? simpleTasks(board) : ['windows', 'armbian', 'upgrade'];
  const fwTasks: Task[] = board ? simpleFirmwareTasks(board) : [];
  // The Armbian kernel branch: of the image for the Armbian task, or for the Armbian half of "Windows and Armbian".
  const simpleArmbianPick = task === 'windows' ? hybridId : armbianId;
  const simpleBranch: SimpleBranch = branchOf(offerList, simpleArmbianPick) ?? RECOMMENDED_BRANCH;
  const branchList = simpleBranches(offerList);
  const branchOffers = simpleOffers(offerList, simpleBranch);
  /** What Advanced mode has set that Simple mode would put back to the recommended choice. */
  const nonDefaults = async (): Promise<string[]> => {
    const st = await api.getSettings();
    const out: string[] = [];
    if (task && !simpleTaskList.includes(task)) out.push(t('mode.reset.task'));
    if (layoutMode !== 'whole') out.push(t('mode.reset.layout'));
    if (st.firmwareChannel !== 'stable') out.push(t('mode.reset.tier'));
    if (restoreTo !== (armbianTargetList[0] ?? 'emmc') || dest !== simpleTarget || method !== 'stage') out.push(t('mode.reset.target'));
    if (offerList.length && ((armbianId && !simpleArmbianIds.includes(armbianId)) || (withArmbian && hybridId && !simpleArmbianIds.includes(hybridId)))) out.push(t('mode.reset.branch'));
    if (!keepSettings) out.push(t('mode.reset.keep'));
    if (via === 'here') out.push(t('mode.reset.here'));
    if (withArmbian && !(board && simpleHybrid(board))) out.push(t('mode.reset.hybrid'));
    else if (withArmbian && pickerSecs !== String(PICKER_TIMEOUT_DEFAULT)) out.push(t('mode.reset.hybridSplit'));
    if (!freshOn || !freshKeepUefi) out.push(t('mode.reset.fresh'));
    if (ssh !== DEFAULT_SETUP.ssh || sshKey.trim()) out.push(t('mode.reset.ssh'));
    if (drivers) out.push(t('mode.reset.drivers', { name: drivers.name }));
    if (Object.keys(flashEdits).length) out.push(t('mode.reset.uefi'));
    return out;
  };
  const toSimple = async () => {
    if (task && !simpleTaskList.includes(task)) setTask(null);
    setLayoutMode('whole'); setRestoreTo('emmc'); setMethod('stage');
    if (dest !== simpleTarget) { setDest(simpleTarget); setDisk(null); }
    if (!(board && simpleHybrid(board))) setWithArmbian(false);
    setPickerSecs(String(PICKER_TIMEOUT_DEFAULT));
    if (armbianId && offerList.length && !simpleArmbianIds.includes(armbianId)) setArmbianId(simpleArmbian.recommended);
    if (hybridId && offerList.length && !simpleArmbianIds.includes(hybridId)) setHybridId(simpleArmbian.recommended);
    setKeepSettings(true); setVia('maskrom'); setFreshOn(true); setFreshKeepUefi(true);
    // Simple mode has no field for these, so none of them stays in force there.
    setSsh(DEFAULT_SETUP.ssh); setSshKey(''); setDrivers(null); setDriversError(null); setFlashEdits({});
    const st = await api.getSettings();
    if (st.firmwareChannel !== 'stable') { await api.setSettings({ firmwareChannel: 'stable' }); dropUpgrade(); loadLists(true); }
    await api.setSettings({ uiMode: 'simple' });
    wizardAt(1);
    setModeState('simple');
  };
  const requestMode = async (m: UiMode) => {
    if (m === 'advanced') { await api.setSettings({ uiMode: 'advanced' }); setModeState('advanced'); return; }
    const list = await nonDefaults();
    if (list.length) setModeAsk(list); else await toSimple();
  };
  // "Windows and Armbian": the recommended image of the recommended branch, until another card is chosen.
  useEffect(() => {
    if (mode === 'simple' && hybridOn && !hybridId && offerList.length) setHybridId(simpleOffers(offerList, RECOMMENDED_BRANCH).recommended);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, hybridOn, hybridId, offerList.length]);
  // A card or drive that has become too small for the image chosen after it is no choice any more.
  const enough = (dev: string | null, need: number | null | undefined) => { const x = drives?.find((d) => d.device === dev); return !x || !need || x.size >= need; };
  const stickNeeds = task === 'armbian' ? armbianFound?.minBytes : task === 'factory-card' ? factory?.cardBytes : null;
  useEffect(() => {
    if (!enough(stick, stickNeeds)) setStick(null);
    if (!enough(sdDrive, hybridChoice?.minBytes)) setSdDrive(null);
    if (!enough(disk, diskMin(dest))) setDisk(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drives, stick, sdDrive, disk, stickNeeds, hybridChoice?.minBytes, dest]);
  // Windows onto a drive of this computer, or Armbian onto an SD card: the drives, listed for the Confirm step.
  const simpleDrives = mode === 'simple' && ((task === 'windows' && (onPc || hybridSd)) || (restoreTask && driveTask));
  useEffect(() => {
    if (simpleDrives && task === 'windows') refreshDisks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simpleDrives, boardId, hybridSd]);
  const simpleHybridReady = !hybridOn || (!!hybridChoice && !hybridErr && !!hybridDefault);
  const simpleReady = listWaits ? false : task === 'windows' ? !!edition && !imageTooBig && simpleHybridReady && !otherFwMissing
    : task === 'armbian' ? !!armbianFound && !armbianTooBig
    : factoryTask ? !!factory && !factory.refuse
    : task === 'upgrade' ? upgradeReady
    : task === 'usb-drive' ? driveOk
    : task === 'uefi' || task === 'uefi-keep' ? (board?.otherUefi ? !!otherFw : !!fwRelease) : false;
  const [sourcesOpen, setSourcesOpen] = useState<boolean | null>(null);
  /** What the page "What to do" still waits for; null where the page itself says it. */
  const whatMissing = !task || !simpleTaskList.includes(task) ? t('s.why.task') : listWaits ? t('list.why')
    : task === 'windows' && !edition ? t('s.why.windows') : factoryTask && !factory ? t('s.why.factory') : null;
  const [understood2, setUnderstood2] = useState(false);
  useEffect(() => { setUnderstood2(false); setUnderstood(false); }, [driveChanges, task, boardId, dest, disk, stick, method, restoreTo, sdDrive, withArmbian, armbianId, armbianBoot, hybridId, windows, index, factory]);
  const pickSimpleTask = (id: Task) => {
    if (id === 'factory' || id === 'factory-card') pickFactoryTask(id); else setTask(id);
    if (id === 'windows' && dest !== simpleTarget) { setDest(simpleTarget); setDisk(null); }
    if (id === 'armbian') { setRestoreTo('emmc'); if (armbianId && offerList.length && !simpleArmbianIds.includes(armbianId)) setArmbianId(simpleArmbian.recommended); }
  };
  const pickSimpleBoard = (b: WoaBoard) => {
    setBoardId(b.id); setVia('maskrom');
    dropWindows(b);
    // The same board again (an assistant's next plan) keeps the file and the firmware image that were for it.
    if (b.id !== boardId) { setFactory(null); dropUpgrade(); }
    const to = simpleWindowsTarget(b, withArmbian && simpleHybrid(b)) ?? 'emmc';
    if (dest !== to) { setDest(to); setDisk(null); }
    setSdDrive(null);
    if (task && (!(simpleTasks(b) as Task[]).includes(task) || (task === 'usb-drive' && !driveOffered(b.id, releases?.firmware?.features, api.usbDiskTest === true)))) setTask(null);
    if (!simpleHybrid(b)) setWithArmbian(false);
  };
  const simpleChoice = (id: Task, title: string, desc: React.ReactNode, disabled = false) => (
    <Radio key={id} id={`s-task-${id}`} name="s-task" label={title} description={desc} isChecked={task === id} isDisabled={disabled}
      onChange={() => pickSimpleTask(id)} />
  );
  // Vendor or edge, for the Armbian task or the Armbian half of "Windows and Armbian"; the same kind of image on the other branch.
  const branchGroup = (onPick: (id: string | null) => void) => branchList.length > 1 && (
    <FormGroup role="radiogroup" fieldId="s-branch" label={t('s.branch.label')} labelHelp={<Help id="kernel" />} isStack>
      {branchList.map((br) => (
        <Radio key={br} id={`s-branch-${br}`} name="s-branch" isChecked={simpleBranch === br}
          label={br === RECOMMENDED_BRANCH ? t('s.branch.recommended', { name: t(`s.branch.${br}`) }) : t(`s.branch.${br}`)} description={t(`s.branch.${br}.desc`)}
          onChange={() => onPick(switchBranch(offerList, simpleArmbianPick, br, simpleOffers(offerList, br)))} />
      ))}
    </FormGroup>
  );
  // One card per desktop and one without, on the chosen branch.
  const armbianCards = (selected: string | null, onSelect: (id: string) => void) => (
    <Gallery hasGutter minWidths={{ default: '12rem' }}>
      {[...branchOffers.desktops, ...(branchOffers.cli ? [branchOffers.cli] : [])].map((o) => {
        const pic = o.desktop ? DESKTOPS[o.variant]?.picture : undefined;
        const title = o.desktop
          ? t(o.id === branchOffers.recommended ? 's.armbian.desktop.recommended' : 's.armbian.desktop', { name: variantWords(o.variant) })
          : t('s.armbian.cli');
        const line = o.desktop ? (t(`s.desk.${o.variant}`) === `s.desk.${o.variant}` ? t('s.desk.other') : t(`s.desk.${o.variant}`)) : t('s.armbian.cli.desc');
        return (
          <Card key={o.id} id={`s-armbian-${o.id}`} isSelectable isSelected={selected === o.id} isCompact>
            <CardHeader selectableActions={{ selectableActionId: `s-armbian-input-${o.id}`, selectableActionAriaLabelledby: `s-armbian-${o.id}`, name: 's-armbian',
              variant: 'single', onChange: () => onSelect(o.id), isChecked: selected === o.id }}>
              <CardTitle>{title}</CardTitle>
            </CardHeader>
            <CardBody>
              <Stack hasGutter>
                {pic ? <img src={`resources/desktops/${pic}`} alt={t('s.armbian.picture', { name: variantWords(o.variant) })} className="desktop-picture" />
                  : <div className={`desktop-picture desktop-plain${o.desktop ? '' : ' desktop-cli'}`} aria-hidden="true">{o.desktop ? variantWords(o.variant) : '$ _'}</div>}
                <Content component="small">{line}</Content>
                <Content component="small" className="muted">{t('s.armbian.size', { size: sizeWords(o.size) })}</Content>
              </Stack>
            </CardBody>
          </Card>
        );
      })}
    </Gallery>
  );
  const armbianAgainLink = <Button variant="link" isInline className="armbian-again" onClick={() => setArmbianTry((n) => n + 1)}>{t('task.retry')}</Button>;
  const armbianLooking = (
    <>
      {armbianOffers === 'looking' && <Content component="p">{t('s.armbian.looking')}</Content>}
      {armbianOffers && typeof armbianOffers === 'object' && 'error' in armbianOffers && <Alert isInline variant="danger" title={errorText(armbianOffers.error)} actionLinks={armbianAgain} />}
    </>
  );
  const branchWords = (br: string) => (t(`restore.branch.${br}`) === `restore.branch.${br}` ? br : t(`restore.branch.${br}`));
  const simpleBoardStep = (
    <StepPage title={t('s.step.board')} lead={t('s.board.lead')}>
      <Gallery hasGutter minWidths={{ default: '14rem' }} id="s-boards">
        {SIMPLE_BOARDS.map((id) => {
          const b = woaBoard(id)!;
          return (
            <Card key={id} id={`s-board-${id}`} isSelectable isSelected={boardId === id} isCompact>
              <CardHeader selectableActions={{ selectableActionId: `s-board-input-${id}`, selectableActionAriaLabelledby: `s-board-${id}`, name: 's-board',
                variant: 'single', isChecked: boardId === id, onChange: () => pickSimpleBoard(b) }}>
                <CardTitle>{boardNames(b.name, lang)}</CardTitle>
              </CardHeader>
              {/* The card is labelled by its whole text; the title already names the board, so the photo adds no words. */}
              <CardBody><img src={`resources/boards/${id}.png`} alt="" className="board-photo" /></CardBody>
            </Card>
          );
        })}
      </Gallery>
    </StepPage>
  );
  // The editions Simple mode lists: every one it can install, as Advanced mode; the tested one is preselected (chooseWindows).
  const simpleEditions = windows?.editions.filter((e) => !e.refuse) ?? [];
  const simpleWhatStep = board && (
    <StepPage title={t('s.step.what')} lead={t('s.what.lead', { board: board.name })}>
      {listAlert}
      <Form onSubmit={(e) => e.preventDefault()}>
        <FormGroup role="radiogroup" fieldId="s-task" id="s-tasks" aria-label={t('s.step.what')} isStack>
          {/* Every board that takes Windows; behind another project's firmware (TaishanPi 1M) that firmware goes first. */}
          {hasWindows(board) && simpleChoice('windows', t('s.what.windows'), t(board.otherUefi ? 's.what.windows.desc.other'
            : simpleWindowsTarget(board) === 'nvme' || simpleWindowsTarget(board) === 'board-nvme' ? `s.what.windows.desc.${simpleWindowsTarget(board)}` : 's.what.windows.desc',
          { board: board.name, project: board.otherUefi?.project ?? '' }), !simpleTaskList.includes('windows') || otherFwMissing)}
          {hasWindows(board) && otherFwMissing && <Content component="p" id="s-windows-nofw">{t('task.windows.noFw', { project: board.otherUefi?.project ?? '', board: board.name })}</Content>}
          {/* Armbian alone goes onto the eMMC; on a board without one it is the SD card beside Windows. */}
          {simpleChoice('armbian', t('s.what.armbian'), simpleTaskList.includes('armbian') ? withHelp(t(!hasUefi(board) ? 's.what.armbian.desc.linux' : board.emmc ? 's.what.armbian.desc' : 's.what.armbian.desc.sd'), 'armbian')
            : simpleHybrid(board) ? withHelp(t('s.what.armbian.desc.hybrid', { board: board.name }), 'dualBoot') : t('s.what.armbian.desc'), !simpleTaskList.includes('armbian'))}
          {/* The firmware: one update on edk2-rk3576 boards; another project's firmware (TaishanPi 1M) has Advanced mode's two writes, with its words. */}
          {board.otherUefi ? firmwareTargets(board).filter((tg) => fwTasks.includes(tg.id as Task)).map((tg) => simpleChoice(tg.id as Task, fwText(board, tg, 'label'), withHelp(fwText(board, tg, 'note'), tg.id === 'uefi' ? 'uefi' : 'keepParts')))
            : hasUefi(board) && simpleChoice(fwTasks[0] ?? 'upgrade', t('s.what.upgrade'), withHelp(t('s.what.upgrade.desc'), 'uefi'), !fwTasks.length)}
          {simpleTaskList.includes('factory') && factoryShown && simpleChoice('factory', t('s.what.factory'), withHelp(t('task.factory.short'), 'updateImg'))}
          {simpleTaskList.includes('usb-drive') && simpleChoice('usb-drive', t('s.what.usb-drive'), driveDesc, !driveOk)}
          {simpleTaskList.includes('factory-card') && simpleChoice('factory-card', t('s.what.factory-card'), withHelp(t('task.factoryCard.short'), 'updateImg'))}
        </FormGroup>
        {task === 'windows' && (
          <FormGroup fieldId="s-win" label={t('s.windows.label')} labelHelp={<Help id="windowsVersion" />}>
            <Flex><FlexItem><Button id="s-win" variant="secondary" onClick={() => chooseWindows(() => api.pickWindows(board?.soc))}>{t('s.windows.choose')}</Button></FlexItem></Flex>
            <FormHelperText><HelperText>
              {windowsError ? <HelperTextItem variant="error">{t('s.windows.bad')} {windowsError}</HelperTextItem>
                : windows && !edition ? <HelperTextItem variant="error">{t('s.windows.bad')} {windows.refuse ? msg(windows.refuse) : checkText(windows.editions[0])}</HelperTextItem>
                : edition ? <HelperTextItem variant="success" id="s-win-ok">{t('s.windows.ok', { edition: edition.name, version: versionText(edition) })}</HelperTextItem>
                : edition ? null : <HelperTextItem>{soc === 'RK3588' ? t('s.windows.which.rk3588') : t(armv81 ? 's.windows.which.armv81' : 's.windows.which')}</HelperTextItem>}
              {imageTooBig && <HelperTextItem variant="error" id="s-win-too-big">{imageTooBig} {t('win.tooBig.text')}</HelperTextItem>}
              {/* Only what the version lacks on the place Simple mode writes. */}
              {edition && noteTexts(board, edition, [simpleTarget]).map((x) => <HelperTextItem key={x} id="s-ver-note">{x}</HelperTextItem>)}
            </HelperText></FormHelperText>
            {/* The edition: Pro is preselected (chooseWindows); the same table as Advanced mode, when the image has others it can install. */}
            {simpleEditions.length > 1 && editionTable(simpleEditions)}
            {windowsReadyAlert}
            {/* Open until a file is there: without one, this is what the person needs next. */}
            <ExpandableSection toggleText={t('win.get')} className="sources" isExpanded={sourcesOpen ?? !edition} onToggle={(_e, v) => setSourcesOpen(v)}>
              <Content component="p">{t('win.get.text')}</Content>
              <DescriptionList isCompact>
                {WINDOWS_SOURCES.filter((src) => sourceFits(src, soc)).map((src) => (
                  <DescriptionListGroup key={src.id}>
                    <DescriptionListTerm><Button variant="link" isInline component="a" href={src.url} target="_blank">{src.title[lang]}</Button>
                      {src.recommended && <span className="muted"> ({src.recommended[lang]})</span>}</DescriptionListTerm>
                    <DescriptionListDescription>{boardNames(src.text[lang], lang)}</DescriptionListDescription>
                  </DescriptionListGroup>
                ))}
              </DescriptionList>
            </ExpandableSection>
          </FormGroup>
        )}
        {/* Windows only, or Windows and Armbian (boards.ts hybrid), where the board's layout fits Simple mode's target. */}
        {task === 'windows' && (hybridPossible || hybridNoFirmware) && (
          <FormGroup role="radiogroup" fieldId="s-systems" label={t('s.systems.label')} labelHelp={<Help id="dualBoot" />} isStack>
            <Radio id="s-systems-windows" name="s-systems" label={t('s.systems.windows')} isChecked={!withArmbian}
              onChange={() => { setWithArmbian(false); const to = simpleWindowsTarget(board) ?? 'emmc'; if (dest !== to) { setDest(to); setDisk(null); } }} />
            <Radio id="s-systems-both" name="s-systems" label={t('s.systems.both')} isChecked={withArmbian && hybridPossible} isDisabled={!hybridPossible}
              onChange={() => {
                setWithArmbian(true); setHybridId(null); setSdDrive(null); setHybridDefault(null);
                const to = simpleWindowsTarget(board, true) ?? 'emmc'; if (dest !== to) { setDest(to); setDisk(null); }
              }}
              description={spaced(t(sdKind ? 's.systems.both.sd' : 's.systems.both.emmc', { board: board.name, where: t(`where.${simpleTarget}`) }))} />
            <FormHelperText><HelperText>
              {hybridNoFirmware ? <HelperTextItem id="s-hybrid-no-firmware">{t('hybrid.noFirmware', { board: board.name, tag: fwTag })}</HelperTextItem>
                : null}
            </HelperText></FormHelperText>
          </FormGroup>
        )}
        {task === 'windows' && hybridOn && (
          <FormGroup fieldId="s-hybrid" role="radiogroup" label={t('s.armbian.label')}>
            {armbianLooking}
            {branchGroup((id) => setHybridId(id))}
            {offerList.length > 0 && armbianCards(hybridId, (id) => setHybridId(id))}
            <FormHelperText><HelperText>
              {hybridFound === 'looking' && <HelperTextItem>{t('s.armbian.checking')}</HelperTextItem>}
              {hybridFound && typeof hybridFound === 'object' && 'error' in hybridFound && <HelperTextItem variant="error">{errorText(hybridFound.error)} {armbianAgainLink}</HelperTextItem>}
              {hybridChoice && <HelperTextItem>{hybridEmmc
                ? t('s.hybrid.emmc', { armbian: GBs(armbianBytes) })
                : t('hybrid.sd.size', { need: hybridChoice.minBytes ? formatBytes(hybridChoice.minBytes) : '?' })}</HelperTextItem>}
              {sdKind && <HelperTextItem>{t('s.hybrid.check', { board: board.name })}</HelperTextItem>}
            </HelperText></FormHelperText>
            {hybridSizeGroup}
            {hybridDefaultGroup}
          </FormGroup>
        )}
        {task === 'windows' && (
          <FormGroup fieldId="s-trim" label={t('trim.label')} labelHelp={<Help id="trim" />} isStack>
            <Switch id="s-trim" label={t('trim.simple')} isChecked={trimSimple} onChange={(_e, v) => setTrimSimple(v)} />
            <FormHelperText><HelperText><HelperTextItem>{t('trim.simple.short')}</HelperTextItem></HelperText></FormHelperText>
            <ExpandableSection toggleText={t('trim.simple.all')}><Content component="p">{t(isWin10 ? 'trim.simple.desc.win10' : 'trim.simple.desc')}</Content></ExpandableSection>
            {toolsGroup}
            {ehciGroup}
            <Para id="s-drivers">{packageThere ? t('s.drivers', { board: board?.name ?? '', label: driverWords, what: t(`drivers.short.${board?.soc ?? 'RK3576'}`) }) : t('setup.drivers.winpe')} <Help id="driverPackage" /></Para>
            {driverAlert}
          </FormGroup>
        )}
        {task === 'armbian' && (
          <FormGroup fieldId="s-armbian" role="radiogroup" label={t('s.armbian.label')}>
            {armbianLooking}
            {branchGroup((id) => setArmbianId(id))}
            {offerList.length > 0 && armbianCards(armbianId, (id) => setArmbianId(id))}
            <FormHelperText><HelperText><HelperTextItem>
              {armbianFound ? t('s.armbian.info', { version: armbianFound.version, kernel: armbianFound.kernel, branch: branchWords(armbianFound.branch), distro: distroWords(armbianFound.distro),
                need: armbianFound.minBytes ? sizeWords(armbianFound.minBytes) : '?' })
                : armbian && typeof armbian === 'object' && 'error' in armbian ? <>{errorText(armbian.error)} {armbianAgainLink}</> : armbian === 'looking' ? t('s.armbian.checking') : ''}
            </HelperTextItem></HelperText></FormHelperText>
          </FormGroup>
        )}
        {task === 'usb-drive' && <DriveChoice changes={driveChanges} onChanges={setDriveChanges} />}
        {task === 'armbian' && armbianBootGroup}
        {task === 'upgrade' && (
          <FormGroup fieldId="s-upgrade" label={t('s.what.upgrade')}>
            {upgradeError && !upgradeReady
              ? <Alert isInline variant="danger" id="s-upgrade-failed" title={upgradeError} actionLinks={<AlertActionLink onClick={() => loadUpgrade('release')}>{t('task.retry')}</AlertActionLink>} />
              : <Content component="p">{upgradeReady ? t('s.upgrade.info', { version: upgrade.version ?? upgrade.origin }) : t(releases && fwUnknown ? 'list.wait' : 's.upgrade.loading')}{upgrade === 'loading' && upgradeNote && <><br />{upgradeNote}</>}</Content>}
          </FormGroup>
        )}
        {/* Another project's firmware (TaishanPi 1M): the release, and the known limit Advanced mode shows. */}
        {board.otherUefi && (task === 'uefi' || task === 'uefi-keep') && (
          <FormGroup fieldId="s-upgrade" label={fwText(board, firmwareTargets(board).find((x) => x.id === task)!, 'label')}>
            <Content component="p" id="s-fw-other">{otherFw ? `${otherFw.project} ${otherFw.tag}, ${otherFw.file}` : !releases ? t('s.upgrade.loading') : otherFwUnknown ? t('list.wait') : t('why.firmware.other', { project: board.otherUefi.project })}</Content>
            {board.otherUefi.layout === 'rk356x' && <FormHelperText><HelperText><HelperTextItem variant="warning">{t('fw.other.limit')}</HelperTextItem></HelperText></FormHelperText>}
          </FormGroup>
        )}
        {factoryTask && <FormGroup fieldId="s-factory" label={t(`s.what.${task}`)}>{factoryGroup}</FormGroup>}
        {/* SPI NOR boards (ROCK 4D): the release's image without the saved UEFI settings, as "UEFI firmware, keep the settings". */}
        {!board.otherUefi && task === 'uefi-keep' && (
          <FormGroup fieldId="s-upgrade" label={t('s.what.upgrade')}>
            <Content component="p">{fwRelease ? t('s.upgrade.info.spi', { version: fwTag }) : !releases ? t('s.upgrade.loading') : t(fwUnknown ? 'list.wait' : 'why.firmware')}</Content>
          </FormGroup>
        )}
      </Form>
      {maskromOffHere && <MaskromOffNote note={offNote} reason={closed?.reason?.[lang]} board={board?.name ?? ''} web={maskromJob !== null && onWebflash(maskromJob, !!board?.webflash)} />}
      <Content component="p" className="muted">{t('s.more')}</Content>
    </StepPage>
  );
  const eraseText = task === 'windows'
    ? [onPc ? t(dest === 'board-nvme' ? 's.erase.installer' : 's.erase.drive', { drive: driveName(disk) ?? t(`s.erase.drive.${dest}`) }) : t('s.erase.windows'),
      ...(dest === 'board-nvme' && board ? [t('s.erase.boardNvme', { board: board.name })] : []),
      ...(hybridSd ? [t('s.erase.card', { card: driveName(sdDrive) ?? t('s.erase.card.later') })] : [])].join(' ')
    : task === 'usb-drive' ? t(driveChanges ? 'ud.keep.changes' : 'ud.keep')
    : driveTask ? t(factoryTask ? 's.erase.card.factory' : 's.erase.card', { card: driveName(stick) ?? t('s.erase.card.later') })
    : board?.otherUefi && (task === 'uefi' || task === 'uefi-keep') ? fwText(board, firmwareTargets(board).find((x) => x.id === task)!, 'erases')
    : task === 'upgrade' ? t('s.erase.upgrade') : task === 'uefi-keep' ? t('s.erase.upgrade.spi') : armbianKeep ? t('s.erase.armbianKeep') : t(board && !hasUefi(board) ? 's.erase.all.linux' : 's.erase.all');
  // Windows onto a drive of this computer needs no MaskROM; Armbian on an SD card beside it does (the firmware is read first).
  // The ROCK 4D's Armbian card with the firmware kept reads and sets the board first; a plain card does not.
  const simpleMaskrom = !(task === 'windows' && onPc && !hybridSd) && !(driveTask && !armbianKeepSd);
  /** A card or drive still has to be named on the page "Get ready". */
  const driveMissing = simpleDrives && ((onPc && !disk) || (hybridSd && (!sdDrive || sdDrive === disk)) || (driveTask && !stick));
  const simpleReadyStep = board && (
    <StepPage title={t('s.step.ready')} lead={t(!simpleMaskrom ? 's.ready.lead.drive' : simpleDrives ? 's.ready.lead.both' : 's.ready.lead')}>
      {simpleDrives && (
        <Card isPlain id="s-ready-drives">
          <CardTitle>{withHelp(t('s.ready.drives.title'), 'chosenPlace')}</CardTitle>
          <CardBody>
            <List component="ol" type={OrderType.number}>
              {onPc && <ListItem>{t(`s.ready.drive.${dest}`)}</ListItem>}
              {(hybridSd || driveTask) && <ListItem>{t(factoryTask ? 's.ready.drive.card.factory' : 's.ready.drive.card')}</ListItem>}
              <ListItem>{t('s.ready.drive.pick')}</ListItem>
            </List>
            {/* Picked by name, as in Advanced mode's review: nothing is chosen for the user. */}
            <Form onSubmit={(e) => e.preventDefault()} id="s-drives">{drivePickers}</Form>
          </CardBody>
        </Card>
      )}
      {maskromOffHere && <MaskromOffNote note={offNote} reason={closed?.reason?.[lang]} board={board?.name ?? ''} web={maskromJob !== null && onWebflash(maskromJob, !!board?.webflash)} />}
      {simpleMaskrom && !maskromOffHere && <RockusbTestNote />}
      {usbJob && <WriteWayPicker way={way} onWay={setWay} shown={shownOffered ? usbShown : null} onShown={setUsbShown} />}
      {simpleMaskrom && !maskromOffHere && <MaskromLive board={board.name} soc={board.soc} pid={board.maskromPid} loaderModeOff={loaderModeOff} />}
      {simpleMaskrom && !maskromOffHere && (
        <Card isPlain>
          <CardTitle>{withHelp(t('s.ready.title'), 'maskrom')}</CardTitle>
          <CardBody>
            <Stack hasGutter>
              <ReadySteps board={board} />
              <DriversNote />
            </Stack>
          </CardBody>
        </Card>
      )}
      <Alert isInline variant={erases || installsOrUpdates ? 'warning' : 'info'} title={t(installsOrUpdates ? 's.erase.depends.title' : erases ? 's.erase.title' : 's.erase.none.title')}>{eraseText}</Alert>
    </StepPage>
  );
  const fwKeeps = task === 'upgrade' || task === 'uefi-keep';
  const fwTask = fwKeeps || task === 'uefi' || task === 'uefi-sd';
  /** How what was written is checked, in the same words on the page, in the window and for an assistant. */
  const checkedText = (): string => (task === 'usb-drive' ? t('ud.checked') : task === 'upgrade' ? t('review.upgrade.checked') : fwTask && needsMaskrom ? t(board?.spi ? 'review.checked.fw.spi' : 'review.checked.fw.maskrom')
    : !needsMaskrom || onBoard || onPc || driveTask || usbFirst ? t('cf.checked.full') : t(task === 'windows' ? 'cf.checked.maskrom' : 'cf.checked.maskrom.other'));
  const simpleFrom = task === 'windows' ? windows?.fileName : factoryTask ? factory?.fileName
    : task === 'armbian' ? armbianFound?.file : task === 'upgrade' && upgradeReady ? `edk2-rk3576 ${upgrade.version ?? upgrade.origin}`
    : board?.otherUefi && (task === 'uefi' || task === 'uefi-keep') ? (otherFw ? `${otherFw.project} ${otherFw.tag} (${otherFw.file})` : '')
    : task === 'uefi-keep' && fwRelease ? `edk2-rk3576 ${fwTag} (${fwRelease.file})` : '';
  // The firmware update has one name in Simple mode, on the eMMC or the SPI NOR flash; another project's
  // firmware (TaishanPi 1M) keeps Advanced mode's names and words for its two writes.
  const simpleWhat = task === 'uefi-keep' ? 'upgrade' : task;
  const otherTarget = board?.otherUefi && (task === 'uefi' || task === 'uefi-keep') ? firmwareTargets(board).find((x) => x.id === task) ?? null : null;
  const simpleRows: Array<[string, string, Row[2]?]> = !board || !task ? [] : [
      [t('s.confirm.board'), boardNames(board.name, lang)],
      [t('s.confirm.what'), otherTarget ? fwText(board, otherTarget, 'label') : t(hybridOn ? 's.what.both' : `s.what.${simpleWhat}`)],
      ...(task === 'usb-drive' ? [[t('ud.happens'), t(driveChanges ? 'ud.what.changes' : 'ud.what.read')] as [string, string]] : [[t('s.confirm.file'), simpleFrom ?? ''] as [string, string]]),
      ...(task === 'windows' && edition ? [[t('s.confirm.version'), `${edition.name}, ${versionText(edition)}`] as [string, string]] : []),
      ...(task === 'windows' ? [[t('s.confirm.where'), t(`s.where.${dest}`), 'storage'] as [string, string, Row[2]]] : []),
      ...(hybridOn && hybridChoice ? [[t('s.confirm.armbian'), spaced(t('s.confirm.armbian.value', { what: `${offerWords(hybridChoice)}, ${distroWords(hybridChoice.distro)}`, kernel: hybridChoice.kernel,
        branch: branchWords(hybridChoice.branch), where: t(hybridSd ? 's.where.card' : 's.where.emmc.short') }))] as [string, string],
      [t('review.hybrid.default'), bootReview()] as [string, string]] : []),
      ...(task === 'armbian' && keepOffered ? [[t('armbian.boot'), t(armbianKeep ? 'armbian.boot.keep' : onCard ? 'armbian.boot.card' : 'armbian.boot.replace')
        + (armbianKeepSd ? `. ${t('armbian.boot.keep.windows')}` : '')] as [string, string]] : []),
      [t('s.confirm.erased'), eraseText],
      [t('s.confirm.checked'), checkedText()],
      ...(task === 'windows' ? [[t('setup.updates'), t('review.updates.off')] as [string, string]] : []),
      ...(task === 'windows' ? [[t('s.confirm.time'), t(onPc ? 's.time.windows.drive' : 's.time.windows')] as [string, string]]
        : task === 'armbian' && armbianFound ? [[t('s.confirm.time'), t('s.time.armbian', { size: sizeWords(armbianFound.size) })] as [string, string]] : []),
      [t('s.confirm.after'), [otherTarget ? fwText(board, otherTarget, 'done') : t(task === 'windows' && onPc ? 's.after.windows.drive' : armbianKeepSd ? 's.after.armbianKeepSd' : armbianKeep ? 's.after.armbianKeep'
        : driveTask && !factoryTask ? 's.after.armbianCard' : `s.after.${simpleWhat}`, { board: board.name }),
        ...(hybridOn ? [t(hybridSd ? 's.after.armbian.card' : 's.after.armbian.emmc')] : [])].join(' ')],
  ];
  const simpleConfirmStep = () => board && task && (
    <StepPage title={t('s.step.confirm')} lead={t('s.confirm.lead')}>
      <span id="s-confirm-page" />
      {facts && <ConfirmBody facts={facts} />}
    </StepPage>
  );
  const simpleWizard = () => (
    <Wizard key={wizardKey} navAriaLabel={t('steps')} isVisitRequired startIndex={wizardStart} onStepChange={(_e, to) => setSimplePage(to.index)}>
      <WizardStep name={t('s.step.board')} id="s-board" footer={<StepFooter first disabled={!board || !SIMPLE_BOARDS.includes(board.id)} why={t('s.why.board')} />}>{simpleBoardStep}</WizardStep>
      <WizardStep name={t('s.step.what')} id="s-what" isDisabled={!board} footer={<StepFooter disabled={!task || !simpleTaskList.includes(task) || !simpleReady} why={whatMissing} />}>{simpleWhatStep}</WizardStep>
      <WizardStep name={t('s.step.ready')} id="s-ready" isDisabled={!simpleReady} footer={<StepFooter disabled={driveMissing} why={t('s.why.drive')} />}>{simpleReadyStep}</WizardStep>
      <WizardStep name={t('s.step.confirm')} id="s-confirm" isDisabled={!simpleReady || driveMissing}
        footer={<ReviewFooter label={t('s.start')} disabled={!simpleReady || !!why || (erases && !understood2)} why={why}
          tick={erases && facts ? { id: 's-understand', label: facts.tick, on: understood2, set: setUnderstood2 } : null} onGo={() => { setUnderstood2(false); start(); }} />}>
        {simpleConfirmStep()}
      </WizardStep>
    </Wizard>
  );

  const windowsNeeded = task === 'windows';
  /** The board installs Windows after this computer is done: "Done" alone made people switch it off. */
  const boardGoesOn = task === 'windows' && dest === 'emmc' && method === 'stage' && via !== 'here' && !hybridSd;
  const lastStep = mode === 'simple' ? 4 : 3 + (windowsNeeded ? 2 : 0) + (task === 'upgrade' ? 1 : 0) + (restoreTask ? 1 : 0);
  // Opened at the last step once; afterwards the wizard starts at the first step as before.
  useEffect(() => {
    if (run || wizardStart === 1) return undefined;
    const id = setTimeout(() => setWizardStart(1), 0);
    return () => clearTimeout(id);
  }, [run, wizardStart]);
  const c = run?.confirm;
  // The firmware part of a write that keeps or writes it (the staged install, Armbian with the firmware kept).
  const firmwareRows = (f: StageSummary['firmware']): Array<[string, string]> => (f?.mode === 'fresh' ? [
    [t('confirm.fresh'), t('confirm.fresh.value', { next: f.next ?? '?', size: formatBytes(f.bytes),
      installed: f.installed ? t('confirm.fresh.installed', { v: f.installed }) : t('confirm.fresh.none') })],
    [t('confirm.fresh.settings'), f.settings === 'kept' ? t('confirm.fresh.settings.kept') : f.why
      ? t('confirm.fresh.settings.default.why', { why: f.why }) : t('confirm.fresh.settings.default')],
  ] : [
    [t('confirm.kept'), board?.otherUefi ? (f?.mode === 'kept' ? t(otherKey('confirm.kept.checked.other'), { v: f.installed || board.otherUefi.project }) : t(otherKey('confirm.kept.value.other')))
      : f?.mode === 'kept' ? t('confirm.kept.checked', { v: f.installed || '?' }) : t('confirm.kept.value')],
  ]);
  const lostText = (l: Lost): string => (l.table === 'gpt' || l.table === 'mbr'
    ? (l.partitions.length ? l.partitions.map((p) => `${partName(p.name)} (${formatBytes(p.bytes)})`).join(', ') : t('s.fresh.found.table.empty'))
    : t(l.table === 'damaged' ? 'confirm.lost.damaged' : 'confirm.lost.none'));
  const lostRow = (l: Lost | undefined): Array<[string, string]> => (l ? [[t('confirm.lost'), lostText(l)]] : []);
  const usbRow: Array<[string, string]> = c && (c as { usb?: boolean }).usb ? [[t('way.label'), t('confirm.usb')]] : [];
  const confirmRows: Row[] = !c ? [] : c.kind === 'usb-drive' ? [
      [t('confirm.storage'), c.capacity ? GB(c.capacity) : t('confirm.storage.unknown')],
      ...(c.firmware ? [
        [t('ud.fw.old'), t('confirm.upgrade.versions.value', { installed: c.firmware.installed ?? t('upgrade.noVersion'), next: c.firmware.next ?? t('upgrade.noVersion') })] as [string, string],
        [t('review.upgrade.kept'), c.firmware.backup ? t('confirm.upgrade.kept', { path: c.firmware.backup }) : t('confirm.upgrade.none')] as [string, string],
      ] : []),
  ] : c.kind === 'upgrade' ? [
      [t('confirm.upgrade.emmc'), `${c.manufacturer ?? '?'}, ${c.capacity ? `${GB(c.capacity)} (${c.capacity / 512} ${t('confirm.sectors')})` : t('confirm.storage.unknown')}`],
      [t('confirm.upgrade.versions'), t('confirm.upgrade.versions.value', { installed: c.installed ?? t('upgrade.noVersion'), next: c.next ?? t('upgrade.noVersion') })],
      [t('confirm.write'), t('confirm.upgrade.write', { lba: c.lba, size: formatBytes(c.bytes) })],
      [t('review.upgrade.kept'), c.settings === 'kept' ? t('confirm.upgrade.kept', { path: c.backup ?? '' }) : c.settings === 'none' ? t('confirm.upgrade.none') : t('review.upgrade.kept.reset')],
      ...(c.applied?.length ? [[t('review.uefiSettings'), c.applied.join(', ')] as [string, string]] : []),
  ] : c.kind === 'whole' ? [
      [t('confirm.write'), t('confirm.restore.whole', { label: armbianFound?.file ?? c.label, size: formatBytes(c.bytes) })],
      ...lostRow(c.lost),
      [t('confirm.storage'), c.capacity ? GB(c.capacity) : t('confirm.storage.unknown')],
      [t('review.erased'), t(erasedKey)],
      ...usbRow,
  ] : c.kind === 'armbian-keep' ? [
        ...firmwareRows(c.firmware),
        [t('confirm.removed'), c.removed.length ? c.removed.map((p) => `${partName(p.name)} (${GB(p.bytes)})`).join(', ') : c.lost && c.lost.table !== 'gpt' ? lostText(c.lost) : t('confirm.removed.none')],
        [t('confirm.armbian'), t('confirm.keep.armbian', { size: GB(c.armbian.bytes), lba: c.armbian.firstLba, file: c.armbian.label })],
        [t('confirm.boot'), c.boot.variables.length ? t('confirm.boot.value', { vars: c.boot.variables.join(', ') }) : t('confirm.boot.same')],
        [t('confirm.sent'), formatBytes(c.totalBytes)],
        ...usbRow,
  ] : c.kind === 'factory' ? [
      [t('confirm.write'), t('confirm.restore.factory', { n: c.partitions.length, model: c.model, version: c.version, size: formatBytes(c.bytes) })],
      [t('restore.factory.parts'), c.partitions.map((p) => `${p.name} @ ${p.lba}`).join(', ')],
      ...lostRow(c.lost),
      [t('confirm.storage'), c.capacity ? GB(c.capacity) : t('confirm.storage.unknown')],
      [t('review.erased'), t('review.restore.erased')],
  ] : c.kind === 'stage' ? [
        ...firmwareRows(c.firmware),
        [t('confirm.removed'), c.removed.length ? c.removed.map((p) => `${partName(p.name)} (${GB(p.bytes)})`).join(', ') : c.lost && c.lost.table !== 'gpt' ? lostText(c.lost) : t('confirm.removed.none')],
        [t('confirm.windowsGets'), c.chosen && c.layout ? t('confirm.windowsGets.chosen', {
          size: GB(c.windowsBytes), win: GB(c.layout.windowsBytes),
          data: c.layout.data ? t('confirm.layout.data', { size: GB(c.layout.data.bytes), fs: c.layout.data.fs === 'ntfs' ? 'NTFS' : 'exFAT', label: c.layout.data.label }) : '',
          free: c.layout.unallocatedBytes >= 512 * MiB ? t('confirm.layout.free', { size: GB(c.layout.unallocatedBytes) }) : '',
        }) : t('confirm.windowsGets.value', { size: GB(c.windowsBytes) })],
        ...(c.armbian ? [[t('confirm.armbian'), t('confirm.armbian.value', { size: GB(c.armbian.bytes), file: c.armbian.label })] as [string, string]] : []),
        ...(c.boot ? [[t('confirm.boot'), c.boot.skipped ? t('confirm.boot.skipped', { why: c.boot.skipped }) : c.boot.variables.length ? t('confirm.boot.value', { vars: c.boot.variables.join(', ') }) : t('confirm.boot.same')] as [string, string]] : []),
        ...(c.acpi ? [[t('confirm.boot'), t(`confirm.acpi.${c.acpi.state}`, c.acpi.state === 'by-hand' ? { why: c.acpi.why } : {})] as [string, string]] : []),
        ...(c.clock === 'limit' || c.clock === 'custom' ? [[t('confirm.clock'), t('confirm.clock.value')] as [string, string]] : []),
        [t('confirm.sent'), formatBytes(c.totalBytes)],
        ...usbRow,
  ] : [
      [t('confirm.write'), t('confirm.write.value', { target: c.target, size: formatBytes(c.bytes), lba: c.lba })],
      [t('confirm.storage'), c.capacity ? (c.spi ? `${t('storage.spinor')}, ${formatBytes(c.capacity)}` : GB(c.capacity)) : t('confirm.storage.unknown')],
      ...(c.spi ? [
        [t('confirm.spi.next'), c.spi.next ?? t('confirm.spi.unknown')] as [string, string],
        [t('confirm.spi.settings'), t(`confirm.spi.settings.${c.spi.settings}`)] as [string, string],
      ] : []),
      ...(c.settings ? [[t('confirm.spi.settings'), c.settings.kept ? t('confirm.uefi.settings.kept', { a: c.settings.first, b: c.settings.last }) : t('confirm.uefi.settings.reset')] as [string, string]] : []),
      // A GPT's partitions are the ones dropped; any other table, or none, is named here.
      ...(c.lost && c.lost.table !== 'gpt' ? lostRow(c.lost) : []),
      ...(c.dropped.length ? [[t('confirm.dropped'), c.dropped.map((p) => `${partName(p.name)} (${GB(p.bytes)})`).join(', ')] as [string, string]] : []),
      ...(c.applied?.length ? [[t('review.uefiSettings'), c.applied.join(', ')] as [string, string]] : []),
  ];

  // What the question before a write says, before the board was read (the last page) and after (the window): confirm.tsx.
  const audit = run?.audit ?? null;
  const factsNow = (): ConfirmFacts | null => {
    if (!board || !task || task === 'settings' || task === 'partitions') return null;
    const word = storageWord(board, task);
    const storage = word === t('storage.emmc') ? t('storage.board') : word;
    if (task === 'usb-drive') {
      const d = c?.kind === 'usb-drive' ? c : null;
      const changes = d?.changes ?? driveChanges;
      const how = t(changes ? 'ud.what.changes' : 'ud.what.read');
      const skip = [t('review.board'), t('ud.happens'), t('s.confirm.board'), t('s.confirm.erased')];
      return {
        board: boardNames(board.name, lang), where: d?.capacity ? `${storage}, ${GB(d.capacity)}` : storage, lost: eraseText, erases: false, question: t('ud.ask'),
        installsAs: t('ud.happens'), installs: d?.firmware ? `${t('ud.fw.first', { next: d.firmware.next ?? fwTag })} ${how}` : how, time: d?.firmware ? t('cf.time.short') : t('ud.time'),
        warnings: changes ? [t('ud.warn')] : [], tick: t(d?.firmware ? 'cf.tick.fw' : changes ? 'ud.tick.changes' : 'ud.tick.read', { what: storage }),
        more: d ? [...confirmRows, [t('cf.checked'), checkedText(), 'readBack'] as Row] : [...(mode === 'simple' ? simpleRows : reviewRows as Row[]).filter(([k]) => !skip.includes(k)), ...(mode === 'simple' ? [[t('review.written'), t('ud.fw.maybe')] as Row] : [])],
      };
    }
    const cards = [...(onPc ? [driveName(disk) ?? t(`s.erase.drive.${dest}`)] : []), ...(hybridSd ? [driveName(sdDrive) ?? t('s.erase.card.later')] : []),
      ...(driveTask || task === 'stick' ? [driveName(stick) ?? t('s.erase.card.later')] : [])];
    const size = c?.capacity ? (c.kind === 'firmware' && c.spi ? formatBytes(c.capacity) : GB(c.capacity)) : null;
    const own = !onPc && !driveTask && task !== 'stick' ? [size ? `${storage}, ${size}` : storage] : dest === 'board-nvme' && onPc ? [t('cf.board.nvme')] : [];
    const parts = !c ? null : c.kind === 'upgrade' || c.kind === 'usb-drive' ? null : c.kind === 'stage' || c.kind === 'armbian-keep' ? c.removed : c.lost ? c.lost.partitions : c.kind === 'firmware' ? c.fresh?.found.partitions ?? c.dropped : null;
    // A firmware write that finds its firmware leaves everything else alone; a fresh install (Simple mode) does not.
    const replaces = c ? c.kind === 'upgrade' || (c.kind === 'firmware' && fwKeeps && !c.fresh && !c.dropped.length) : fwKeeps;
    const names = parts ? whatIsThere(parts) : [];
    // Short: the exact words, with what stays, are under "Details".
    const lost = !c ? (installsOrUpdates ? eraseText : replaces ? t('cf.now.fw') : dest === 'board-nvme' && onPc ? t('cf.lost.board')
      : cards.length || task === 'windows' || armbianKeep ? t('cf.lost') : t('cf.lost.all'))
      : replaces ? t('cf.now.fw') : c.kind === 'firmware' && c.spi ? t('s.fresh.erased.spi')
      : [names.length ? t('cf.now', { names: names.join(', ') }) : parts?.length ? t('cf.now.any') : t('cf.now.empty'), ...(hybridSd ? [t('s.erase.card', { card: driveName(sdDrive) ?? '' })] : [])].join(' ');
    const minutes = (bytes: number) => t('cf.time.write', { n: Math.max(2, Math.round(bytes / 12e6 / 60)) });
    const bytes = c && 'totalBytes' in c ? c.totalBytes : c && 'bytes' in c ? c.bytes : null;
    const time = fwTask ? t(task === 'uefi-sd' ? 'cf.time.bar' : 'cf.time.short')
      : task === 'windows' ? `${needsMaskrom && !onPc && windows ? minutes(bytes ?? windows.imageSize + 560e6) : t('cf.time.bar')}${method === 'host' && onPc ? '' : ` ${t('cf.time.windows')}`}`
      : task === 'armbian' && armbianFound ? `${c ? '' : `${t('cf.time.download', { size: sizeWords(armbianFound.size) })} `}${!driveTask && (bytes ?? armbianFound.imageBytes) ? minutes(bytes ?? armbianFound.imageBytes!) : t('cf.time.bar')}`
      : bytes && !driveTask ? minutes(bytes) : t('cf.time.bar');
    const from = (what: string, file: string | undefined) => (file ? t('cf.from', { what, file }) : what);
    const linux = (x: ArmbianChoice) => `Armbian ${x.version}, ${offerWords(x)}`;
    const fwNext = c?.kind === 'firmware' ? c.fresh?.next ?? c.spi?.next : c?.kind === 'upgrade' ? c.next : null;
    const installs = task === 'windows' ? [edition ? from(`${edition.name}, ${versionText(edition).replace(/^Windows 1[01] /, '')}`, windows?.fileName) : t('review.notChosen'), ...(hybridOn && hybridChoice ? [linux(hybridChoice)] : [])].join('; ')
      : task === 'armbian' ? (armbianFound ? from(linux(armbianFound), armbianFound.file) : t('review.notChosen'))
      : factoryTask ? (factory ? from(`${factory.model} ${factory.version}`, factory.fileName) : t('review.notChosen'))
      : task === 'stick' ? `WinPE ${releases?.winpe?.tier.label ?? ''}`
      : board.otherUefi ? (otherFw ? from(`${otherFw.project} ${otherFw.tag}`, otherFw.file) : t('review.unavailable'))
      : task === 'upgrade' ? `edk2-rk3576 ${fwNext ?? (upgradeReady ? upgrade.version ?? upgrade.origin : '')}` : from(`edk2-rk3576 ${fwNext ?? fwTag}`, task === 'uefi-sd' ? sdRelease?.file : fwRelease?.file);
    const open = (drives ?? []).filter((x) => [onPc ? disk : null, hybridSd ? sdDrive : null, driveTask || task === 'stick' ? stick : null].includes(x.device)).flatMap((x) => x.mountpoints);
    const missing = audit?.leftOut.filter((x) => x.why === 'no-driver' || x.why === 'firmware-none') ?? [];
    const found = c?.kind === 'firmware' ? c.fresh?.found : undefined;
    const the = [...(!onPc && !driveTask && task !== 'stick' ? [lang === 'en' ? `the ${storage}` : storage] : []), ...(onPc ? [t(dest === 'nvme' ? 'cf.drive' : 'cf.card')] : []), ...(dest === 'board-nvme' && onPc ? [t('cf.board.nvme')] : []), ...(hybridSd ? [t('cf.card')] : []), ...(driveTask || task === 'stick' ? [t(task === 'stick' ? 'cf.drive' : 'cf.card')] : [])];
    const warnings = [
      ...(found ? [found.other ? t('s.fresh.other', { storage, other: found.other, board: board.name }) : t(found.badSettings ? 's.fresh.badSettings' : 's.fresh.none', { storage })] : []),
      ...(task === 'windows' && edition ? noteTexts(board, edition, [dest]) : []),
      ...(task === 'windows' && driverNotice === 'warn' ? [t('drv.win10.warn.title', { label: driverWords })] : []),
      ...(audit?.leftOut.filter((x) => x.why === 'freezes').map((x) => t('audit.why.freezes', { what: t(x.what), detail: x.detail })) ?? []),
      ...(missing.length > 2 ? [t('cf.drivers.more', { n: missing.length })] : missing.length ? [t('cf.drivers.missing', { list: missing.map((x) => t(x.what)).join(', ') })] : []),
      ...(c?.kind === 'stage' && c.acpi?.state === 'by-hand' ? [t('confirm.acpi.title')] : []),
      ...(open.length ? [t('cf.mounted', { list: open.join(', ') })] : []),
    ];
    const skip = [t('cf.board'), t('cf.install'), t('cf.time'), ...(mode === 'simple' ? [t('s.confirm.board'), t('s.confirm.file'), t('s.confirm.version'), t('s.confirm.time')] : [t('review.board')])];
    const page: Row[] = (mode === 'simple' ? simpleRows : reviewRows as Row[]).filter(([k]) => !skip.includes(k));
    const byHand = c?.kind === 'stage' && c.acpi?.state === 'by-hand';
    return {
      board: boardNames(board.name, lang), where: (dest === 'board-nvme' && onPc ? [...cards, ...own] : [...own, ...cards]).join(', '), lost, erases: !replaces, installs, ...(task === 'windows' && windows?.named ? { file: windows.named } : {}), time, warnings, backup: c ? run?.backup ?? null : null,
      ...(!c && installsOrUpdates ? { title: t('s.erase.depends.title') } : {}),
      tick: t(replaces ? 'cf.tick.fw' : 'cf.tick', { what: [...new Set(the)].join(lang === 'en' ? ' and ' : '和') }),
      more: c ? [...confirmRows, [t('cf.checked'), checkedText(), 'readBack'] as Row] : page.map((x) => (x[0] === t('review.checked') || x[0] === t('s.confirm.checked') ? [x[0], x[1], 'readBack'] as Row : x)),
      ...(audit || byHand ? { extra: <>{audit && <InstallSummary audit={audit} done={false} />}{byHand && <Alert isInline variant="warning" id="acpi-by-hand" title={t('confirm.acpi.title')}><p>{t('next.acpi')}</p></Alert>}</> } : {}),
    };
  };
  const facts = factsNow();
  // --- an AI assistant or the command line (assistant.tsx, docs/dev/ai-control.md) ---
  /** Whether Armbian leaves this board's firmware there, as the page would find it; not known counts as no. */
  const keepsFirmware: Host['keepsFirmware'] = async (b) => {
    if (!armbianKeepOffered(b, armbianTargets(b)[0] ?? 'emmc')) return false;
    if (b.id === boardId && task === 'armbian' && !keepUnknown) return keepFirmwareOk;
    if (hasFeature(releases?.firmware?.features, b.id, 'armbianOnce') === false) return false;
    const o = await api.settingsSchema(b.id).then((sc) => settingOptions(sc.section), () => '');
    return typeof o !== 'string' && !!bootSupport(o)?.armbian;
  };
  const taskWords: Host['taskWords'] = (b, id, keeps = true) => {
    const tg = b.otherUefi && (id === 'uefi' || id === 'uefi-keep') ? firmwareTargets(b).find((x) => x.id === id) : undefined;
    if (tg) return { name: fwText(b, tg, 'label'), what: fwText(b, tg, 'note'), erases: fwText(b, tg, 'erases') };
    const to = simpleWindowsTarget(b);
    const sd = !b.emmc;
    if (id === 'windows') return { name: t('s.what.windows'),
      what: t(b.otherUefi ? 's.what.windows.desc.other' : to === 'nvme' || to === 'board-nvme' ? `s.what.windows.desc.${to}` : 's.what.windows.desc', { board: b.name, project: b.otherUefi?.project ?? '' }),
      erases: to === 'board-nvme' ? `${t('s.erase.installer', { drive: t('s.erase.drive.board-nvme') })} ${t('s.erase.boardNvme', { board: b.name })}` : to === 'emmc' ? t('s.erase.windows') : t('s.erase.drive', { drive: t(`s.erase.drive.${to}`) }) };
    if (id === 'armbian') return { name: t('s.what.armbian'), what: t(!hasUefi(b) ? 's.what.armbian.desc.linux' : sd ? 's.what.armbian.desc.sd' : 's.what.armbian.desc'),
      erases: sd ? t('s.erase.card', { card: t('s.erase.card.later') }) : t(!hasUefi(b) ? 's.erase.all.linux' : keeps ? 's.erase.armbianKeep' : 's.erase.all') };
    if (id === 'usb-drive') return { name: t('s.what.usb-drive'), what: t('ud.desc'), erases: t('ud.keep') };
    if (id === 'factory-card') return { name: t('s.what.factory-card'), what: t('task.factoryCard.short'), erases: t('s.erase.card.factory', { card: t('s.erase.card.later') }) };
    if (id === 'factory') return { name: t('s.what.factory'), what: t('task.factory.short'), erases: t(hasUefi(b) ? 's.erase.all' : 's.erase.all.linux') };
    return { name: t('s.what.upgrade'), what: t('s.what.upgrade.desc'), erases: t(id === 'uefi-keep' ? 's.erase.upgrade.spi' : 's.erase.upgrade') };
  };
  const assistant = useAssistant({
    mode, releases, board, task, why: task === 'upgrade' && upgradeError ? upgradeError : why, listMissing: listWaits, erases: eraseText, usesFresh: fresh, run, taskWords, keepsFirmware, errorText, start,
    notYet: (b, id) => (id === 'usb-drive' && releases && !driveOffered(b.id, releases.firmware?.features, api.usbDiskTest === true) ? t('ud.later') : null),
    toolsOpen: tools || repair, minDrive: task === 'factory-card' ? factory?.cardBytes ?? null : null,
    aside: run?.drive && !run.result ? { free: true, waits: run.drive.state !== 'wait', text: t(run.drive.state === 'wait' ? 'ud.wait' : run.drive.state === 'open' ? 'ud.person' : 'ud.gone') } : run?.usb?.back ? { waits: true, text: t('ai.usb.back') } : run?.usb?.tell ? { waits: false, text: t(run.usb.tell) } : null,
    loading: !releases || listsLoading || ((driveTask || (task === 'windows' && onPc)) && drives === null) || (!!boardId && settingsList === null) || (task === 'armbian' && (armbianOffers === null || armbianOffers === 'looking' || armbian === 'looking' || (offerList.length > 0 && !armbian)))
      || (task === 'upgrade' && (upgrade === 'loading' || (upgrade === null && !upgradeError && !!fwRelease))),
    ready: simpleReady && !(task === 'windows' && noPackage),
    shows: (c) => boardId === c.board && task === c.task && !withArmbian && !(task === 'upgrade' && upgradeError) && (c.task !== 'armbian' || (armbianBoot === 'keep' && (c.image === undefined || c.image === armbianId))),
    rows: simpleRows.filter(([k]) => k !== t('s.confirm.erased')).map(([k, v]) => [k, v]),
    drive: task === 'windows' && onPc ? { min: diskMin(dest), chosen: disk } : driveTask ? { min: SD_MIN, chosen: stick } : null,
    usesBoard: needsMaskrom,
    file: task === 'windows' && windows && windows.soc === board?.soc ? { name: windows.fileName, token: windows.token, refuse: edition ? null : windows.refuse ? msg(windows.refuse) : (windows.editions[0] && checkText(windows.editions[0])) ?? t('s.windows.bad'),
        ...(!edition && !windows.refuse && windows.editions[0]?.check.code === 'unsure' ? { code: 'WINDOWS_UNSURE' as const } : {}), ...(windows.named ? { named: { asked: windows.named.asked, token: windows.token } } : {}) }
      : factoryTask && factory ? { name: factory.fileName, refuse: factory.refuse ? msg(factory.refuse) : null } : null,
    imageIds: [...(simpleArmbian.recommended ? [simpleArmbian.recommended] : []), ...simpleArmbianIds.filter((x) => x !== simpleArmbian.recommended)],
    image: armbianFound,
    steps: (id) => { const w = readyWords(t, id); return { steps: [...w.steps, ...(w.others.length ? [`${w.lead} ${w.others.join(' ')}`] : [])], cable: w.cable }; },
    pickBoard: (id) => pickSimpleBoard(woaBoard(id)!),
    // Windows alone, and the card or drive named anew: what was picked for another task does not count.
    pickTask: (id) => { setWithArmbian(false); setDisk(null); setStick(null); setArmbianBoot('keep'); setUsbShown(false); setDriveChanges(false); pickSimpleTask(id); if (id === 'upgrade' && upgradeError) loadUpgrade('release'); },
    pickImage: setArmbianId,
    pickDrive: (list, device) => { listedDrives.current = list; setDrives(list); if (task === 'windows') setDisk(device); else setStick(device); },
    page: simplePage, goTo: (n) => { setFront(null); wizardAt(n); setWizardKey((k) => k + 1); },
    choice: { board: boardId, task, both: withArmbian && task === 'windows', replace: armbianBoot === 'replace', image: armbianId },
    needsFile: task === 'windows' ? 'windows' : factoryTask ? 'factory' : null,
    takeWindows: (r) => { void chooseWindows(async () => r); },
    chooseFile: () => { if (task === 'windows') void chooseWindows(() => api.pickWindows(board?.soc)); else if (factoryTask) void chooseFactory(); },
    toSimple: () => { requestMode('simple'); },
    fetchMore: async () => {
      if (task !== 'windows' || !windows || !edition || !board) return null;
      const x = await api.prepareExtras({ check: true, ...extrasFor(board, edition), ...(packageThere || releases?.driversNeeded !== false ? { target: dest } : {}) });
      if ('error' in x) return x.error;
      const h = onPc ? null : await api.hashWindows(windows.token);
      return h && 'error' in h ? h.error : null;
    },
    leaveRun: () => closeRun(),
    facts,
    answer,
    endBeforeWriting: () => {
      // Between two steps nothing runs that could be ended: the run looks at this before the next one.
      stopped.current = true;
      if (!worker.current) { api.cancel(); return; }
      worker.current.terminate();
      worker.current = null;
      finish({ ok: false, title: t('ai.run.ended'), reason: 'Stopped before writing. Nothing was written.' });
    },
  });
  assistantRef.current = assistant;
  // These pages open from the Help menu, Settings, the question marks and the bars at the top. What had the focus gets it back.
  const cameFrom = useRef<Element | null>(null);
  const openPage = (p: 'ai' | 'serial') => { if (!front) cameFrom.current = document.activeElement; setSettings(false); setFront(p); };
  const openAssistantPage = () => openPage('ai');
  const openSerialPage = () => openPage('serial');
  const closeFront = () => { setFront(null); setTimeout(() => { const el = cameFrom.current; if (el instanceof HTMLElement && el.isConnected) el.focus(); }, 0); };
  // What needs the person comes back to the front: a question before a write, a code to compare, the board, a job that begins.
  const needsPerson = !!(run?.confirm || run?.usb?.code || run?.usb?.back || run?.settings);
  const hasRun = !!run;
  useEffect(() => { if (needsPerson) setFront(null); }, [needsPerson]);
  useEffect(() => { if (hasRun) setFront(null); }, [hasRun]);

  return (
    <AssistantPageContext.Provider value={api.ai ? openAssistantPage : null}>
    <SerialPageContext.Provider value={serial ? openSerialPage : null}>
    <Shell onSettings={() => setSettings(true)} mode={run || tools || repair || front ? null : mode} onMode={requestMode} onAbout={() => setAbout(true)}
      onRepair={run || tools || repair || front ? null : () => setRepair(true)}>
      {assistant.element}
      {serial && <SerialBar serial={serial} here={front === 'serial'} onShow={openSerialPage} />}
      {run?.confirm && !run.result && facts && !assistant.asks && <ConfirmWindow key={lang} facts={facts} onGo={() => { void answer(true); }} onStop={() => { void answer(false); }} />}
      {front === 'serial' && serial && (
        <PageSection isFilled hasBodyWrapper={false} aria-label={t('serial.title')} className="serial-section">
          <SerialPage serial={serial} onBack={closeFront} />
        </PageSection>
      )}
      {front === 'ai' && (
        <PageSection isFilled aria-label={t('ai.settings')}>
          <AssistantPage onBack={closeFront} running={running} simple={mode === 'simple'} onSimple={run || tools || repair ? null : () => { requestMode('simple'); }} />
        </PageSection>
      )}
      {/* Behind such a page everything stays mounted: the step, every choice, a job and its log. */}
      <div className={front ? 'page-away' : 'page-here'} aria-hidden={!!front || undefined}>
      {!run && !tools && !repair && offer && dismissed !== offer.version && (
        <PageSection aria-label={t('settings.updates')} className="update-notice">
          <Alert isInline variant="info" title={t('update.available', { version: `${offer.version}${offer.beta ? ' (beta)' : ''}` })}
            actionClose={<AlertActionCloseButton onClose={() => { setDismissed(offer.version); try { localStorage.setItem('updateDismissed', offer.version); } catch { /* none */ } }} />}
            actionLinks={<><AlertActionLink onClick={() => setUpdating(true)}>{t('settings.update')}</AlertActionLink><AlertActionLink component="a" href={offer.url} target="_blank">{t('update.notes')}</AlertActionLink></>}>
            {offer.notes}
          </Alert>
        </PageSection>
      )}
      {repair && !run ? (
        <PageSection isFilled aria-label={t('repair.title')}>
          <RepairView board={board?.id ?? null} ssh={mode === 'advanced'} version={api.version} onBusy={setToolsBusy} onClose={() => setRepair(false)} />
        </PageSection>
      ) : tools && board && !run ? (
        <PageSection isFilled aria-label={t('parts.title')}>
          <PartitionsView board={board} mode={mode ?? '?'} onBusy={setToolsBusy} onClose={() => { setTools(false); wizardAt(lastStep); }} />
        </PageSection>
      ) : run ? (
        <PageSection isFilled aria-label={run.title}>
          <Stack hasGutter className="step">
            <Title headingLevel="h2">{run.result ? (run.result.ok ? t(boardGoesOn ? 'run.done.board' : 'run.done') : t('run.stopped')) : run.title}</Title>
            {!run.result && !run.confirm && !run.settings && !run.drive && <Content component="p" className="step-lead">{t('run.keep')}</Content>}
            {run.settings && !run.result && (
              <SettingsEditor options={run.settings.options} why={run.settings.why} read={run.settings.read} release={run.settings.release}
                pickBackup={() => api.pickSettingsBackup()}
                onApply={(req: SettingsRequest) => {
                  worker.current?.postMessage({ type: 'settings-apply', request: req } satisfies WoaWorkerRequest);
                  setStage('edit', { percent: 100, note: t('run.settings.applying') });
                  update((r) => ({ ...r, settings: null }));
                }}
                onClose={() => {
                  worker.current?.postMessage({ type: 'settings-apply', request: { kind: 'close' } } satisfies WoaWorkerRequest);
                  setStage('edit', { percent: 100, note: t('run.settings.closed') });
                  update((r) => ({ ...r, settings: null }));
                }} />
            )}
            {run.usb && !run.result && <UsbNote usb={run.usb} board={board}
              onCode={(same) => { update((r) => ({ ...r, usb: { ...r.usb, code: undefined } })); worker.current?.postMessage({ type: 'usb-code-answer', same } satisfies WoaWorkerRequest); }} />}
            {run.drive && !run.result && (
              <DriveCard token={run.drive.token} changes={run.drive.changes}
                onState={(state) => { update((r) => ({ ...r, ...(r.drive ? { drive: { ...r.drive, state } } : {}) })); if (state === 'open') setStage('drive', { percent: 100 }); }}
                onDone={() => { setStage('drive', { percent: 100 }); finish({ ok: true, title: t('ud.done') }); }}
                onStop={() => finish({ ok: false, title: t('ud.stopped'), detail: t('ud.stopped.text'), reason: 'The board did not appear as a USB drive.' })} />
            )}
            <ProgressList stages={run.stages} waiting={t('run.waiting')} />
            {run.result && (
              <Alert isInline isLiveRegion variant={!run.result.ok ? 'danger' : run.result.few ? 'info' : 'success'} title={run.result.title}>
                {run.result.few && <p><strong>{t('result.few')}</strong></p>}
                {run.result.text && <p>{run.result.text}</p>}
                {run.result.partly && <p id="partly-written">{t('result.partly', { storage: run.result.partly === 'eMMC' ? 'eMMC' : t('storage.spinor') })}</p>}
                {run.result.detail && <p className="detail">{run.result.detail}</p>}
                {run.backup && <p>{t(board?.spi ? 'backup.where.spinor' : 'backup.where', { path: run.backup })}</p>}
              </Alert>
            )}
            {run.result?.ok && run.audit && <InstallSummary audit={run.audit} missing={run.missing} done />}
            {run.result?.ok && run.result.next && (
              <Card>
                <CardTitle>{t('next.title')}</CardTitle>
                <CardBody><List component="ol" type={OrderType.number}>{run.result.next.map((n) => <ListItem key={n}>{n}</ListItem>)}</List></CardBody>
              </Card>
            )}
            {(run.result?.help === 'gone' || run.result?.help === 'stuck') && board && (
              <Card>
                <CardTitle>{t(run.result.help === 'stuck' ? 'stuck.title' : 'gone.title')}</CardTitle>
                <CardBody>
                  <Stack hasGutter>
                    <Content component="p">{t(run.result.help === 'stuck' ? 'stuck.text' : 'gone.text')}</Content>
                    <ReadySteps board={board} />
                    <MaskromLive board={board.name} soc={board.soc} pid={board.maskromPid} loaderModeOff={loaderModeOff} />
                    <Content component="p">{t('gone.retry')}</Content>
                  </Stack>
                </CardBody>
              </Card>
            )}
            {run.result?.help === 'noBoard' && (
              <Card>
                <CardTitle>{withHelp(t('noboard.title'), 'usbDriver')}</CardTitle>
                <CardBody>
                  {/* On Windows the line names the driver when that is the reason. */}
                  {api.platform === 'win32' && board && <MaskromLive board={board.name} soc={board.soc} pid={board.maskromPid} loaderModeOff={loaderModeOff} />}
                  <List>
                    {boardDisk && <ListItem id="noboard-disk"><strong>{t('live.disk')}</strong><br />{t('live.disk.text')}</ListItem>}
                    <ListItem>{t('noboard.mode')}</ListItem>
                    <ListItem>{t('noboard.cable')}</ListItem>
                    {api.platform !== 'darwin' && <ListItem>{t('noboard.driver')}</ListItem>}
                    <ListItem>{t('noboard.one')}</ListItem>
                    <ListItem>{t('noboard.vm')}</ListItem>
                  </List>
                </CardBody>
              </Card>
            )}
            <StackItem>
              {!run.result ? !run.drive && <Button variant="secondary" onClick={() => setStopAsk(true)}>{t('cancel')}</Button>
                : run.result.ok ? (
                  <ActionList>
                    <ActionListItem><Button variant="primary" onClick={() => closeRun()}>{t('done')}</Button></ActionListItem>
                    {/* A good run's log is wanted too: what was read back and how long it took are in it. */}
                    <ActionListItem><Button variant="link" id="save-log" onClick={saveLog}>{t('report.save')}</Button></ActionListItem>
                  </ActionList>
                )
                : (
                  <ActionList>
                    <ActionListGroup>
                      {/* A drive that was written to is chosen again: the one confirmed is not there any more. */}
                      {!(drivesOfPc && driveTouched.current) && <ActionListItem><Button variant="primary" onClick={() => closeRun(true)}>{t('run.again')}</Button></ActionListItem>}
                      <ActionListItem><Button variant={drivesOfPc && driveTouched.current ? 'primary' : 'secondary'} onClick={() => closeRun()}>{t('run.backToSteps')}</Button></ActionListItem>
                    </ActionListGroup>
                    <ActionListGroup>
                      <ActionListItem><Button variant="link" id="report-problem" onClick={() => { api.reportProblem(reportFacts()).catch(() => {}); }}>{t('report.open')}</Button></ActionListItem>
                      <ActionListItem><Button variant="link" id="save-log" onClick={saveLog}>{t('report.save')}</Button></ActionListItem>
                    </ActionListGroup>
                  </ActionList>
                )}
            </StackItem>
            {savedLog && run.result && (
              <Alert isInline variant={'path' in savedLog ? 'success' : 'danger'} id="log-saved" className="selectable" title={'path' in savedLog
                ? t(run.result.ok ? 'report.saved' : 'report.saved.failed', { path: savedLog.path }) : t('report.notSaved', { why: savedLog.error })} />
            )}
            {run.log.length > 0 && (
              <ExpandableSection toggleText={t('log')} className="log">
                <CodeBlock><CodeBlockCode>{run.log.slice(-400).join('\n')}</CodeBlockCode></CodeBlock>
              </ExpandableSection>
            )}
          </Stack>
        </PageSection>
      ) : (
        <PageSection type="wizard" isFilled hasBodyWrapper={false} aria-label={t('app.name')}>
          {mode === 'simple' ? simpleWizard() : mode === 'advanced' && <Wizard navAriaLabel={t('steps')} isVisitRequired startIndex={wizardStart}>
            <WizardStep name={t('step.board')} id="board" footer={{ isNextDisabled: !board, isCancelHidden: true, isBackHidden: true, nextButtonText: t('next'), backButtonText: t('back') }}>{boardStep}</WizardStep>
            <WizardStep name={t('step.task')} id="task" isDisabled={!board} footer={{ isNextDisabled: !task, isCancelHidden: true, nextButtonText: t('next'), backButtonText: t('back') }}>{taskStep}</WizardStep>
            {windowsNeeded && (<WizardStep name={t('step.windows')} id="windows" footer={{ isNextDisabled: !edition || !!imageTooBig, isCancelHidden: true, nextButtonText: t('next'), backButtonText: t('back') }}>{windowsStep}</WizardStep>)}
            {windowsNeeded && (<WizardStep name={t('step.setup')} id="setup" isDisabled={!edition || !!imageTooBig} footer={{ isNextDisabled: !setupOk, isCancelHidden: true, nextButtonText: t('next'), backButtonText: t('back') }}>{setupStep}</WizardStep>)}
            {task === 'upgrade' && (<WizardStep name={t('step.upgrade')} id="upgrade" footer={{ isNextDisabled: !upgradeReady, isCancelHidden: true, nextButtonText: t('next'), backButtonText: t('back') }}>{upgradeStep}</WizardStep>)}
            {restoreTask && (<WizardStep name={t('step.restore')} id="restore" footer={{ isNextDisabled: !restoreReady, isCancelHidden: true, nextButtonText: t('next'), backButtonText: t('back') }}>{restoreStep}</WizardStep>)}
            <WizardStep name={t('step.review')} id="review" isDisabled={!task || (windowsNeeded && (!edition || !setupOk)) || (restoreTask && !restoreReady) || (task === 'upgrade' && !upgradeReady)}
              footer={<ReviewFooter label={goLabel} disabled={!!why || (erases && !understood)} why={why ?? (erases && !understood ? t('review.tick') : null)}
                tick={erases && facts ? { id: 'review-understood', label: facts.tick, on: understood, set: setUnderstood } : null} onGo={() => { setUnderstood(false); start(); }} />}>
              {reviewStep()}
            </WizardStep>
          </Wizard>}
        </PageSection>
      )}
      </div>
      <SettingsModal open={settings} onClose={() => setSettings(false)} theme={theme} setTheme={setTheme}
        onOffer={(o) => setOffer(o)} onUpdate={() => { setSettings(false); setUpdating(true); }} writing={running}
        onAbout={() => { setSettings(false); setAbout(true); }} onFirmwareChannel={() => { dropUpgrade(); loadLists(true); }}
        mode={tools ? null : mode} onMode={(m) => { setSettings(false); requestMode(m); }} {...(api.ai ? { onAssistant: openAssistantPage } : {})} />
      <Modal isOpen={!!modeAsk} onClose={() => setModeAsk(null)} variant="small" aria-labelledby="mode-title">
        <ModalHeader title={t('mode.reset.title')} labelId="mode-title" />
        <ModalBody><Stack hasGutter><Content component="p">{t('mode.reset.text')}</Content><List>{(modeAsk ?? []).map((x) => <ListItem key={x}>{x}</ListItem>)}</List></Stack></ModalBody>
        <ModalFooter>
          <Button variant="primary" onClick={() => { setModeAsk(null); toSimple(); }}>{t('mode.reset.go')}</Button>
          <Button variant="link" onClick={() => setModeAsk(null)}>{t('cancel')}</Button>
        </ModalFooter>
      </Modal>
      <Modal isOpen={stopAsk && !!run && !run.result} onClose={() => setStopAsk(false)} variant="small" aria-labelledby="stop-title">
        <ModalHeader title={t('stop.title')} labelId="stop-title" />
        <ModalBody>{t('stop.text')}</ModalBody>
        <ModalFooter>
          <Button variant="danger" onClick={cancel}>{t('stop.go')}</Button>
          <Button variant="link" onClick={() => setStopAsk(false)}>{t('stop.stay')}</Button>
        </ModalFooter>
      </Modal>
      <AboutModal open={about} onClose={() => setAbout(false)} />
      {updating && <UpdateModal offer={offer} onClose={() => setUpdating(false)} />}
    </Shell>
    </SerialPageContext.Provider>
    </AssistantPageContext.Provider>
  );
}
