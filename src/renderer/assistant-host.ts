// What an assistant sees of the page and can do on it (assistant.tsx Host),
// made from the one job: the same choices, the same answers.
import { facts, NOTHING_KNOWN, pickBoard, pickTask, start, type Task } from '../job';
import { erasedShort, firmwareText } from '../job/erased';
import { BOTH, pageTask } from '../ai/protocol';
import type { T } from '../shared/i18n';
import { armbianKeepOffered, armbianTargets } from '../woa/armbian-alone';
import { simpleOffers } from '../woa/armbian-restore';
import { hasUefi } from '../woa/boards';
import { bootSupport } from '../woa/boot-choice';
import { hasFeature } from '../woa/firmware-features';
import { simpleBranches, simpleWindowsTarget } from '../woa/simple-mode';
import { settingOptions } from '../woa/uefi-settings';
import { driveOffered } from '../usbdisk/drive';
import type { Host } from './assistant';
import { api } from './common';
import type { ConfirmFacts } from './confirm';
import { readyWords } from './ready-steps';
import { inWords } from './steps/confirm';
import type { JobView } from './use-job';
import { tellLines, waitsForHand } from './usb-say';
import type { RunState } from './use-run';
import { sentences } from '../shared/i18n';

interface Around { J: JobView; R: RunState; t: T; facts: ConfirmFacts | null; tools: boolean; page: number; goTo(n: number): void; leave(): void; toSimple(): void }

export function assistantHost({ J, R, t, facts: said, tools, page, goTo, leave, toSimple }: Around): Host {
  const { c, w, j, say, upgrade } = J, { run } = R, f = j.facts;
  const why = j.missing.find((x) => x.id !== 'tick');
  const best = simpleOffers(w.offers).recommended;
  const shown = simpleBranches(w.offers).flatMap((br) => { const x = simpleOffers(w.offers, br); return [...x.desktops.map((o) => o.id), ...(x.cli ? [x.cli.id] : [])]; });
  const refusal = () => { const x = c.windows!, first = x.editions[0]; return x.refuse ? say({ said: x.refuse }) : first && first.check.level !== 'ok' ? t(`win.check.${first.check.code}`, first.check.vars) : t('s.windows.bad'); };
  return {
    mode: J.ready ? c.mode : null, releases: w.releases, board: f.board, task: c.task, run, facts: said, errorText: J.errorText, toolsOpen: tools, page, goTo, toSimple, leaveRun: leave,
    // Simple mode's own answers, a drive aside: that one an assistant names itself.
    ready: !why || j.missing.every((x) => ['tick', 'disk', 'drive', 'sd-drive'].includes(x.id)), why: c.task === 'upgrade' && upgrade.error ? upgrade.error : why ? say(why.say) : null, listMissing: j.missing.some((x) => x.id === 'lists'), otherBoard: j.missing.some((x) => x.id === 'armbian-other-board'),
    loading: !w.releases || J.lists.loading || (f.listFrom !== null && J.drives.list === null) || (!!c.board && w.settings === null)
      || (c.task === 'armbian' && (J.armbian.offers === null || J.armbian.offers === 'looking' || J.armbian.image === 'looking' || (w.offers.length > 0 && !J.armbian.image)))
      || (f.hybrid && (J.armbian.offers === null || J.armbian.offers === 'looking' || J.armbian.image === 'looking' || (w.offers.length > 0 && !f.hybridImage)))
      || (c.task === 'upgrade' && (upgrade.loading || (!c.upgrade && !upgrade.error && !!f.firmware))),
    shows: (x) => c.board === x.board && c.task === pageTask(x.task) && c.withArmbian === (x.task === BOTH) && (x.task !== BOTH || x.image === undefined || x.image === c.hybridImage) && !(c.task === 'upgrade' && upgrade.error) && (x.task !== 'armbian' || (c.armbianBoot === 'keep' && (x.image === undefined || x.image === c.armbian))),
    choice: { board: c.board, task: c.task, both: c.withArmbian && c.task === 'windows', replace: c.armbianBoot === 'replace', image: c.armbian },
    // "Windows and Armbian", as the radio on the page chooses it; the system that starts first is chosen anew.
    both: { possible: f.hybridPossible, on: f.hybrid, image: c.hybridImage, why: f.hybridNoFirmware && f.board ? t('hybrid.noFirmware', { board: f.board.name, ...f.hybridNoFirmware }) : null },
    pickBoth: (image) => {
      if (!f.board) return;
      const dest = simpleWindowsTarget(f.board, true) ?? 'emmc';
      J.change({ withArmbian: true, hybridImage: image ?? best ?? null, hybridDefault: null, sdDrive: null, dest, ...(c.dest === dest ? {} : { disk: null }) });
    },
    rows: inWords(j.summary.short.filter(([k]) => (k as { key: string }).key !== 's.confirm.erased'), say).map(([k, v]) => [k, String(v)]), erases: say(j.erased.short),
    drive: f.windowsToDrive ? { min: f.driveMin!, chosen: c.disk } : f.driveTask ? { min: f.listFrom!, chosen: c.drive } : null, minDrive: c.task === 'factory-card' ? c.factory?.cardBytes ?? null : null,
    aside: run?.drive && !run.result ? { free: true, waits: run.drive.state !== 'wait', text: t(run.drive.state === 'wait' ? 'ud.wait' : run.drive.state === 'open' ? 'ud.person' : 'ud.gone') } : run?.usb?.back ? { waits: true, text: t('ai.usb.back') } : run?.usb?.tell ? { waits: waitsForHand(run.usb), text: tellLines(run.usb).map((x) => t(x)).reduce(sentences) } : null,
    usesBoard: f.fn !== null, usesFresh: f.fresh, image: f.armbian, imageIds: [...(best ? [best] : []), ...shown.filter((x) => x !== best)],
    takeWindows: J.windows.take, takeArmbian: J.armbian.local.take, localImage: f.localImage ? { id: f.localImage.id, name: f.localImage.file, asked: f.localImage.local?.named?.asked ?? null } : null,
    needsFile: c.task === 'windows' ? 'windows' : f.factoryTask ? 'factory' : null, chooseFile: () => { void (c.task === 'windows' ? J.windows : J.factory).choose(); },
    file: c.task === 'windows' && c.windows?.soc === f.board?.soc && c.windows ? { name: c.windows.fileName, token: c.windows.token, refuse: f.edition ? null : refusal(), ...(!f.edition && !c.windows.refuse && c.windows.editions[0]?.check.code === 'unsure' ? { code: 'WINDOWS_UNSURE' as const } : {}), ...(c.windows.named ? { named: { asked: c.windows.named.asked, token: c.windows.token } } : {}) }
      : f.factoryTask && c.factory ? { name: c.factory.fileName, refuse: c.factory.refuse ? say({ said: c.factory.refuse }) : null } : null,
    steps: (id) => { const x = readyWords(t, id); return { steps: [...x.steps, ...(x.others.length ? [x.others.reduce(sentences, x.lead)] : [])], cable: x.cable }; },
    notYet: (b, id) => (id === 'usb-drive' && w.releases && !driveOffered(b.id, w.releases.firmware?.features, w.usbDiskTest) ? t('ud.later') : null),
    pickBoard: J.pickBoard,
    // Windows alone, and the card or drive named anew: what was picked for another task does not count.
    setSkipCheck: (skipCheck) => { if (c.skipCheck !== skipCheck) J.change({ skipCheck }); },
    pickTask: (id) => { J.pickTask(id); J.change({ withArmbian: false, disk: null, drive: null, armbianBoot: 'keep', usbShown: false, driveChanges: false, ...(id === 'windows' && f.board ? { dest: simpleWindowsTarget(f.board) ?? 'emmc' } : {}) }); if (id === 'upgrade' && upgrade.error) void upgrade.load('release'); },
    pickImage: (id) => J.change({ armbian: id }),
    pickDrive: (list, device) => { J.drives.set(list); J.change(c.task === 'windows' ? { disk: device } : { drive: device }); },
    keepsFirmware: async (b) => {
      if (!armbianKeepOffered(b, armbianTargets(b)[0] ?? 'emmc')) return false;
      if (b.id === c.board && c.task === 'armbian' && !f.keepUnknown) return f.keepPossible;
      if (hasFeature(w.releases?.firmware?.features, b.id, 'armbianOnce') === false) return false;
      const o = await api.settingsSchema(b.id).then((x) => settingOptions(x.section), () => '');
      return typeof o !== 'string' && !!bootSupport(o)?.armbian;
    },
    taskWords: (b, id, keeps = true) => {
      if (b.otherUefi && (id === 'uefi' || id === 'uefi-keep')) return { name: say(firmwareText(b, { id }, 'label')), what: say(firmwareText(b, { id }, 'note')), erases: say(firmwareText(b, { id }, 'erases')) };
      const begun = { ...pickTask(pickBoard(start('simple'), NOTHING_KNOWN, b.id), id as Task), ...(keeps ? {} : { armbianBoot: 'replace' as const }) };
      const erases = say(erasedShort(begun, NOTHING_KNOWN, facts(begun, NOTHING_KNOWN)));
      const to = simpleWindowsTarget(b), at = { board: b.name, project: b.otherUefi?.project ?? '' };
      if (id === 'windows') return { name: t('s.what.windows'), what: t(b.otherUefi ? 's.what.windows.desc.other' : to === 'nvme' || to === 'board-nvme' ? `s.what.windows.desc.${to}` : 's.what.windows.desc', at), erases };
      if (id === 'armbian') return { name: t('s.what.armbian'), what: t(!hasUefi(b) ? 's.what.armbian.desc.linux' : b.emmc ? 's.what.armbian.desc' : 's.what.armbian.desc.sd'), erases };
      if (id === 'factory' || id === 'factory-card') return { name: t(`s.what.${id}`), what: t(id === 'factory' ? 'task.factory.short' : 'task.factoryCard.short'), erases };
      if (id === 'usb-drive') return { name: t('s.what.usb-drive'), what: t('ud.desc'), erases };
      return { name: t('s.what.upgrade'), what: t('s.what.upgrade.desc'), erases };
    },
    start: () => { void R.start(); }, answer: (ok) => { void R.answer(ok); }, endBeforeWriting: R.endBeforeWriting,
    fetchMore: async () => {
      const { board, edition } = f;
      if (c.task !== 'windows' || !c.windows || !edition || !board) return null;
      const x = await api.prepareExtras({ check: true, ...R.extrasFor(board, edition), ...(f.packageThere || w.releases?.driversNeeded !== false ? { target: c.dest } : {}) });
      if ('error' in x) return x.error;
      const h = f.windowsToDrive ? null : await api.hashWindows(c.windows.token);
      return h && 'error' in h ? h.error : null;
    },
  };
}
