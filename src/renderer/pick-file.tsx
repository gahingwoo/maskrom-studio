// Where a file is chosen for a job, everywhere the same: a button and an area to drop it on, then a card with what was
// chosen and what was found in it. A dropped file goes the way a chosen one goes (`choose`), with the same checks; the
// page never sees its path (preload.ts).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Card, CardBody, Content, Flex, FlexItem, Spinner } from '@patternfly/react-core';
import { CheckCircleIcon } from '@patternfly/react-icons/dist/esm/icons/check-circle-icon';
import { ExclamationCircleIcon } from '@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon';
import { formatBytes } from '../shared/format';
import { useI18n } from './i18n';

export type FileKind = 'windows' | 'wim' | 'linux' | 'firmware' | 'image' | 'table' | 'folder';

// --- dragging over the window -------------------------------------------------
/** The areas on the page now, and whether something is dragged over the window. */
const areas = new Set<Element>();
const hear = new Set<() => void>();
let dragging = false, over: Element | null = null;
const tell = () => hear.forEach((f) => f());
const subscribe = (f: () => void) => { hear.add(f); return () => { hear.delete(f); }; };
const areaOf = (e: DragEvent): Element | null => { const x = e.target instanceof Element ? e.target.closest('.pick-file') : null; return x && areas.has(x) ? x : null; };
const inSight = (x: Element) => { const r = x.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!at && x.contains(at); };
/** A file from the file manager; not a word or a picture of the page itself. */
const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].some((x) => x === 'Files' || x === 'text/uri-list') && !fromPage;
let fromPage = false;

/**
 * For all of the window: it shows where a file can be dropped, takes one there only, and never opens one that is
 * dropped beside the area in place of the page. Set up once (main.tsx).
 */
export function watchDrags(): void {
  const set = (d: boolean, o: Element | null) => { if (d === dragging && o === over) return; dragging = d; over = o; tell(); };
  window.addEventListener('dragstart', () => { fromPage = true; }, true);
  window.addEventListener('dragend', () => { fromPage = false; set(false, null); }, true);
  const moves = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const at = areaOf(e), first = !dragging;
    e.dataTransfer!.dropEffect = at ? 'copy' : 'none';
    set(areas.size > 0, at);
    // None of them in sight: the first comes into it, or nobody would find it with a file in the hand.
    if (first && areas.size && ![...areas].some(inSight)) [...areas][0].scrollIntoView({ block: 'center' });
  };
  window.addEventListener('dragenter', moves, true);
  window.addEventListener('dragover', moves, true);
  // Out of the window: there is nothing it went to.
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) set(false, null); }, true);
  window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); fromPage = false; setTimeout(() => set(false, null)); }, true);
}
function useDrag(): boolean {
  const [on, set] = useState(false);
  useEffect(() => subscribe(() => set(dragging)), []);
  return on;
}

// --- the pictures --------------------------------------------------------------
/** Our own, in the outline of the app's other icons: what it is, not whose. */
const SHAPES: Record<FileKind, ReactNode> = {
  windows: <><circle cx="24" cy="24" r="18" /><circle cx="24" cy="24" r="5.5" /><path d="M24 12a12 12 0 0 1 12 12" /></>,
  wim: <><path d="M6 15 24 6l18 9v18l-18 9-18-9z" /><path d="m6 15 18 9 18-9M24 24v18" /></>,
  linux: <><rect x="6" y="9" width="36" height="26" rx="3" /><path d="m13 18 5 4.500-5 4.500M22 27h9M18 41h12" /></>,
  firmware: <><rect x="12" y="12" width="24" height="24" rx="3" /><rect x="19" y="19" width="10" height="10" rx="1" /><path d="M18 12V6m12 6V6M18 42v-6m12 6v-6M12 18H6m6 12H6m36-12h-6m6 12h-6" /></>,
  image: <><path d="M12 6h17l9 9v27H12z" /><path d="M29 6v9h9" /><path d="M18 24h14v10H18zM18 29h14" /></>,
  table: <><rect x="6" y="9" width="36" height="30" rx="3" /><path d="M6 18h36M18 18v21M30 18v21" /></>,
  folder: <path d="M6 13a3 3 0 0 1 3-3h10l5 5h15a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z" />,
};
export const FileIcon = ({ kind }: { kind: FileKind }) => <svg className="file-icon" viewBox="0 0 48 48" aria-hidden="true" data-kind={kind}>{SHAPES[kind]}</svg>;

/** What was chosen, or what is being read. `bad`: it cannot be used, and why. */
export interface Chosen { name: string; size?: number | null; found?: ReactNode; bad?: string | null }

export function PickFile({ id, kind, label, chosen, reading = false, note, error, folder = false, isDisabled = false, onChoose, onChooseMany, onRemove, help }: {
  id: string; kind: FileKind;
  /** The button's words; "Choose a file" without. */
  label?: string;
  chosen: Chosen | null;
  /** It is being read now; `note`: how far. */
  reading?: boolean; note?: string | null;
  /** Why the last one was not taken. */
  error?: string | null;
  folder?: boolean; isDisabled?: boolean;
  /** With a dropped file or folder, or without: the system's dialog. */
  onChoose?: (file?: File) => Promise<unknown> | void;
  /** In its place where several files may be chosen or dropped at once. */
  onChooseMany?: (files?: File[]) => Promise<unknown> | void;
  onRemove?: (() => void) | null;
  /** Which file it has to be. */
  help?: ReactNode;
}) {
  const { t } = useI18n();
  const drag = useDrag(), box = useRef<HTMLDivElement>(null);
  /** Said of a drop that gave no single file; gone with the next try. */
  const [wrong, setWrong] = useState<string | null>(null);
  /** The name of what was dropped, until the app knows more. */
  const [dropped, setDropped] = useState<string | null>(null);
  const open = !isDisabled && !reading;
  useEffect(() => { const x = box.current; if (!x || !open) return undefined; areas.add(x); return () => { areas.delete(x); }; }, [open]);
  const take = async (files?: File[]) => {
    setWrong(null);
    setDropped(files?.map((f) => f.name).join(', ') ?? null);
    try { await (onChooseMany ? onChooseMany(files) : onChoose?.(files?.[0])); } finally { setDropped(null); }
  };
  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    if (!open) return;
    const files = [...e.dataTransfer.files], entries = [...e.dataTransfer.items].map((x) => x.webkitGetAsEntry?.() ?? null);
    if (!files.length) { setWrong(t('drop.none')); return; }
    if (files.length > 1 && !onChooseMany) { setWrong(t(folder ? 'drop.one.folder' : 'drop.one')); return; }
    if (entries.some((x) => x && x.isDirectory !== folder)) { setWrong(t(folder ? 'drop.folder' : 'drop.file')); return; }
    void take(files);
  };
  const why = wrong ?? error ?? null, bad = chosen?.bad ?? null, name = reading ? dropped ?? chosen?.name ?? null : chosen?.name;
  const again = <Button id={id} variant="secondary" isDisabled={!open} onClick={() => { void take(); }}>{chosen ? t('pick.other') : label ?? t(folder ? 'pick.folder' : 'win.choose')}</Button>;
  return (
    <div className={`pick-file${drag && open ? ' pick-file-drag' : ''}${chosen || reading ? '' : ' drop'}`} id={`${id}-area`} ref={box} onDrop={drop}>
      {chosen || reading ? (
        <Card isCompact className="file-card" id={`${id}-card`} aria-busy={reading}>
          <CardBody>
            <Flex alignItems={{ default: 'alignItemsFlexStart' }} spaceItems={{ default: 'spaceItemsMd' }} flexWrap={{ default: 'nowrap' }}>
              <FlexItem><FileIcon kind={kind} /></FlexItem>
              <FlexItem grow={{ default: 'grow' }} className="file-words">
                <div className="file-name selectable">{name ?? t('pick.reading')}{!reading && chosen?.size ? <span className="muted"> {formatBytes(chosen.size)}</span> : null}</div>
                {reading ? <div className="muted" role="status"><Spinner isInline aria-hidden /> {note || t('pick.reading')}</div>
                  : bad ? <div className="file-bad" id={`${id}-bad`}><ExclamationCircleIcon /> {bad}</div>
                    : chosen?.found ? <div className="file-ok" id={`${id}-ok`}><CheckCircleIcon /> {chosen.found}</div> : null}
              </FlexItem>
              {!reading && <FlexItem className="file-buttons">{again}{onRemove && <Button id={`${id}-remove`} variant="link" onClick={() => { setWrong(null); onRemove(); }}>{t('setup.drivers.remove')}</Button>}</FlexItem>}
            </Flex>
          </CardBody>
        </Card>
      ) : (
        <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsMd' }} flexWrap={{ default: 'nowrap' }}>
          <FlexItem><FileIcon kind={kind} /></FlexItem>
          <FlexItem grow={{ default: 'grow' }} className="file-words">
            <div className="file-choose">{again}<span className="file-or">{t(folder ? 'drop.here.folder' : 'drop.here')}</span></div>
            {help && <div className="muted">{help}</div>}
          </FlexItem>
        </Flex>
      )}
      {why && !reading && <Content component="p" className="file-bad file-why" id={`${id}-error`} role="alert"><ExclamationCircleIcon /> {why}</Content>}
    </div>
  );
}
