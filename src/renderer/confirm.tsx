// The question before a write, one for Simple mode, Advanced mode and what an assistant prepared. In sight without
// scrolling, at the smallest window: the board, what is erased, what is installed, how long it takes; the box to tick
// and the buttons stand in the footer. Everything else is under "Details".
import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert, Button, Checkbox, DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm, ExpandableSection,
  Modal, ModalBody, ModalFooter, ModalHeader, Stack, StackItem,
} from '@patternfly/react-core';
import { CopyIcon } from '@patternfly/react-icons/dist/esm/icons/copy-icon';
import { copyText } from './common';
import { withHelp } from './help';
import { useI18n } from './i18n';
import type { HelpId } from './messages-help';

/** Name, value, and the question mark beside the name. */
export type Row = [string, ReactNode, HelpId?];

export interface ConfirmFacts {
  board: string;
  /** The storage, its size once it is known: "eMMC, 62.0 GB". */
  where: string;
  /** Instead of the first line, when what happens depends on what the board has. */
  title?: string;
  /** What is on it now and will be gone; for a firmware update, what stays. */
  lost: string;
  /** False when nothing of the person's is erased. */
  erases: boolean;
  installs: string;
  time: string;
  /** What could change the person's mind. */
  warnings: string[];
  tick: string;
  /** Under "Details". */
  more: Row[];
  /** Under "Details", below the rows. */
  extra?: ReactNode;
  /** Where the old partition table and settings were saved. */
  backup?: string | null;
}

/** A name is said once: values of rows with the same name stand together under it. */
export function oncePerName(rows: Row[]): Row[] {
  const out: Row[] = [];
  for (const r of rows) {
    const there = out.find((x) => x[0] === r[0]);
    if (!there) out.push([...r]);
    else if (there[1] !== r[1]) there[1] = typeof there[1] === 'string' && typeof r[1] === 'string' ? `${there[1]} ${r[1]}` : <>{there[1]}<br />{r[1]}</>;
  }
  return out;
}

/** The partitions a person would miss, the largest first; firmware and start partitions are nobody's files. */
export function whatIsThere(parts: Array<{ name: string; bytes: number }>): string[] {
  const own = parts.filter((p) => p.bytes >= 1e9 && !/^(firmware|uboot|u-boot|loader\d?|trust|efi|esp|boot|misc|recovery)$/i.test(p.name.trim()));
  const names = own.sort((a, b) => b.bytes - a.bytes).map((p) => (/^(basic data partition|windows)$/i.test(p.name.trim()) ? 'Windows' : p.name.trim())).filter(Boolean);
  return [...new Set(names)].slice(0, 3);
}

/** A long path with its middle left out: where it begins and the folder it ends in stay. */
export const shortPath = (p: string, max = 48): string => (p.length <= max ? p : `${p.slice(0, Math.floor(max / 3))}...${p.slice(p.length - (max - 3 - Math.floor(max / 3)))}`);

export function Rows({ rows, compact }: { rows: Row[]; compact?: boolean }) {
  return (
    <DescriptionList isHorizontal isCompact={compact}>
      {rows.map(([k, v, help]) => (
        <DescriptionListGroup key={k}><DescriptionListTerm>{help ? withHelp(k, help) : k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>
      ))}
    </DescriptionList>
  );
}

/** The four facts, the warnings, and "Details" closed. */
export function ConfirmBody({ facts: f }: { facts: ConfirmFacts }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const more = oncePerName([...f.more, ...(f.backup ? [[t('cf.backup'), (
    <><span className="mono selectable" title={f.backup}>{shortPath(f.backup)}</span>{' '}
      <Button variant="plain" isInline aria-label={t('cf.backup.copy')} icon={<CopyIcon />} onClick={() => copyText(f.backup!)} /></>
  )] as Row] : [])]);
  return (
    <Stack hasGutter className="confirm-body">
      <StackItem><Alert isInline variant={f.erases ? 'danger' : f.title ? 'warning' : 'info'} className="confirm-erased" title={f.title ?? t(f.erases ? 'cf.erase' : 'cf.keep', { where: f.where })}>{f.lost}</Alert></StackItem>
      <StackItem className="confirm-facts"><Rows compact rows={[[t('cf.board'), f.board], [t('cf.install'), f.installs], [t('cf.time'), f.time]]} /></StackItem>
      {f.warnings.map((w) => <StackItem key={w}><Alert isInline variant="warning" className="confirm-warning" title={w} /></StackItem>)}
      {(more.length > 0 || f.extra) && (
        <StackItem>
          <ExpandableSection className="confirm-more" toggleText={t('cf.more')} isExpanded={open} onToggle={(_e, v) => setOpen(v)}>
            <Stack hasGutter>{f.extra}<Rows compact rows={more} /></Stack>
          </ExpandableSection>
        </StackItem>
      )}
    </Stack>
  );
}

/** The window over a run that has read the board, or over a card an assistant wants to write. */
export function ConfirmWindow({ facts, who, onGo, onStop }: {
  facts: ConfirmFacts;
  /** The name an assistant gives itself, when it asked. */
  who?: string;
  onGo: () => void; onStop: () => void;
}) {
  const { t } = useI18n();
  const [ticked, setTicked] = useState(false);
  const [going, setGoing] = useState(false);
  const armed = useArmed();
  return (
    <Modal isOpen onClose={() => { if (armed) onStop(); }} variant="medium" aria-labelledby="confirm-title" id="confirm-window" elementToFocus="#confirm-title">
      <ModalHeader title={<span id="confirm-title" tabIndex={-1} className="confirm-title">{t('cf.title')}</span>} {...(who ? { description: <span id="confirm-who">{t('cf.who', { name: who })}</span> } : {})} />
      <ModalBody><ConfirmBody facts={facts} /></ModalBody>
      <ModalFooter className="confirm-footer">
        <Checkbox id="confirm-tick" label={facts.tick} isChecked={ticked} onChange={(_e, v) => setTicked(v)} />
        <div className="confirm-buttons">
          {/* isTrusted: a click made by a script in the page does not count. */}
          <Button id="confirm-go" variant={facts.erases ? 'danger' : 'primary'} isDisabled={!ticked || !armed || going} onClick={(e) => { if (!e.nativeEvent.isTrusted || going) return; setGoing(true); onGo(); }}>{t('s.start')}</Button>
          <Button id="confirm-stop" variant="secondary" onClick={onStop}>{t('cf.stop')}</Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}

/** True after two seconds: time to read, and a click or key meant for something else does not land here. */
export function useArmed(ms = 2000): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => { const id = setTimeout(() => setArmed(true), ms); return () => clearTimeout(id); }, [ms]);
  return armed;
}
