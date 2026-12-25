// The question before a write, one for Simple mode, Advanced mode and what an assistant prepared. In sight without
// scrolling, at the smallest window: the board, what is erased, what is installed, how long it takes; the box to tick
// and the buttons stand in the footer. Everything else is under "Details".
import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert, Button, Checkbox, DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm, ExpandableSection,
  Modal, ModalBody, ModalFooter, ModalHeader, Stack, StackItem,
} from '@patternfly/react-core';
import { CopyIcon } from '@patternfly/react-icons/dist/esm/icons/copy-icon';
import { cleanText } from '../ai/protocol';
import { copyText } from './common';
import { nameWithHelp } from './help';
import { useI18n } from './i18n';
import { oncePerName, shortPath, type Row } from './confirm-facts';

export { partName, whatIsThere, type Row } from './confirm-facts';

/** main/iso-path.ts takes none that is longer: the person sees all of it. */
const MAX_PATH = 1000;

export interface ConfirmFacts {
  board: string;
  /** The storage, its size once it is known: "eMMC, 62.0 GB". */
  where: string;
  /** Instead of the first line, when what happens depends on what the board has. */
  title?: string;
  /** Instead of "Start writing?", for a job that is not about writing. */
  question?: string;
  /** Instead of the name "Installed". */
  installsAs?: string;
  /** What is on it now and will be gone; for a firmware update, what stays. */
  lost: string;
  /** False when nothing of the person's is erased. */
  erases: boolean;
  installs: string;
  /** Files a program named (src/job Question). */
  files?: Array<{ what: 'windows' | 'armbian'; path: string; by: string }>;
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

export function Rows({ rows, compact }: { rows: Row[]; compact?: boolean }) {
  return (
    <DescriptionList isHorizontal isCompact={compact}>
      {rows.map(([k, v, help]) => (
        <DescriptionListGroup key={k}><DescriptionListTerm>{help ? nameWithHelp(k, help) : k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>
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
      <StackItem className="confirm-facts"><Rows compact rows={[[t('cf.board'), f.board], [f.installsAs ?? t('cf.install'), f.installs],
        ...(f.files ?? []).map((x): Row => [t(x.what === 'windows' ? 'cf.file' : 'local.image'), <span key="file" id={x.what === 'windows' ? 'confirm-file' : 'confirm-file-armbian'}><span className="mono selectable">{cleanText(x.path, MAX_PATH)}</span> <span className="confirm-by">{t('cf.file.by', { name: x.by })}</span></span>]),
        [t('cf.time'), f.time]]} /></StackItem>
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
export function ConfirmWindow({ isOpen = true, facts, who, onGo, onStop }: {
  /** False as it goes: nothing in it can be pressed any more. */
  isOpen?: boolean;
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
    <Modal isOpen={isOpen} onClose={() => { if (isOpen && armed) onStop(); }} variant="medium" aria-labelledby="confirm-title" id="confirm-window" elementToFocus="#confirm-title">
      <ModalHeader title={<span id="confirm-title" tabIndex={-1} className="confirm-title">{facts.question ?? t('cf.title')}</span>} {...(who ? { description: <span id="confirm-who">{t('cf.who', { name: who })}</span> } : {})} />
      <ModalBody><ConfirmBody facts={facts} /></ModalBody>
      <ModalFooter className="confirm-footer">
        <Checkbox id="confirm-tick" label={facts.tick} isChecked={ticked} onChange={(_e, v) => setTicked(v)} />
        <div className="confirm-buttons">
          {/* isTrusted: a click made by a script in the page does not count. */}
          {/* As everywhere: what goes on is the last of the two. */}
          <Button id="confirm-stop" variant="secondary" isDisabled={!isOpen} onClick={onStop}>{t('cf.stop')}</Button>
          <Button id="confirm-go" variant={facts.erases ? 'danger' : 'primary'} isDisabled={!isOpen || !ticked || !armed || going} onClick={(e) => { if (!e.nativeEvent.isTrusted || going) return; setGoing(true); onGo(); }}>{t('s.start')}</Button>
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
