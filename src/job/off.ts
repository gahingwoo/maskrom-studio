// What the page, the assistant and the command line say about a job that is
// switched off on this computer (shared/features.ts): which part is off, what
// can be done now instead, and from which version on it works.
import { boardNames } from '../shared/board-name';
import { feature, FEATURES, type FeatureId, type FeatureState, type Here } from '../shared/features';
import { onWebflash } from '../shared/maskrom-host';
import type { Lang } from '../shared/i18n';
import type { WoaBoard } from '../woa/boards';
import type { Facts } from './facts';
import { m, type Msg, type Text } from './say';

/** A feature's name for a sentence. */
export const featureName = (id: FeatureId): Text => ({ name: { en: FEATURES[id].name.en, zh: FEATURES[id].name['zh-CN'] } });

export interface OffWords { title: Msg; /** Under the title, one paragraph each. */ lines: Text[] }

const reasonOf = (s: FeatureState): Text => ({ name: { en: s.reason!.en, zh: s.reason!['zh-CN'] } });
/** The version that has it, unless the reason names it already. */
const versionOf = ({ works, reason }: FeatureState): Text[] => (!works || reason?.en.includes(works.version) ? []
  : [works.already ? m('off.from', { version: works.version }) : m('off.after', { version: works.version })]);

/** Of a job, or of a page that is one feature (`f` null). */
export function offWords(id: FeatureId, b: WoaBoard | null, s: FeatureState, h: Here, f: Facts | null): OffWords {
  const vars = { what: featureName(id), board: b?.name ?? '' };
  // The ROCK 4D's Armbian card: only the part on the board is off, the card alone can be written.
  if (s.by === 'arm' && !f?.keepSd) return { title: m('maskrom.off.arm'), lines: [m('maskrom.off.text')] };
  const is = (x: FeatureId, platform = h.platform) => feature(x, b?.id ?? null, { ...h, platform }).state === 'open';
  const elsewhere = h.platform === 'win32' && (is(id, 'linux') || is(id, 'darwin')), catalog = s.by === 'catalog';
  // What the person can choose instead, on this very page where there is something.
  const instead: Text | null = f?.keepSd ? null
    : id === 'windows-armbian' && is('windows-emmc') && b?.windowsTargets.includes('emmc') ? m(f?.advanced ? 'off.now.windows.full' : 'off.now.windows', { control: m(f?.onCard ? 'hybrid.on.sd' : 'hybrid.on') })
      : id === 'windows-built' && is('windows-emmc') ? (catalog ? m('off.now.staged') : null)
        : id === 'armbian' && f?.keepPossible && f.keepOffered && is('armbian-keep') ? m('off.now.keep')
          : null;
  const title = f?.keepSd && !catalog ? m('maskrom.off.card', vars)
    : !b ? m('off.app', { what: vars.what })
    : catalog ? m('maskrom.closed', vars)
      : id === 'windows-built' && is('windows-emmc') ? m('maskrom.off.built', vars) : m('maskrom.off', vars);
  return { title, lines: [
    ...(catalog && s.reason ? [reasonOf(s)] : []),
    ...(instead ? [instead] : []),
    ...(catalog ? versionOf(s) : []),
    ...(catalog && elsewhere ? [m('off.elsewhere')] : []),
    ...(b && s.by === 'windows' && f?.fn && onWebflash(f.fn, !!b.webflash) ? [m('maskrom.off.web')] : []),
    ...(b && h.platform === 'win32' && !instead ? [m('maskrom.off.text')] : []),
  ] };
}

/** One line of it for the assistant and the command line: what is off, why, and what works instead. */
export const offLine = (x: OffWords, say: (t: Text) => string, lang: Lang): string => boardNames([x.title, ...x.lines.slice(0, 3)].map(say).join(lang === 'en' ? ' ' : ''), lang);
