// The Partitions page (Advanced mode): the board's partition table with what
// is in each partition, and what can be done with one partition or a range of
// sectors: back it up, write a file to it, erase it; and the table itself,
// saved and imported. The page only chooses and asks. Every check that
// protects the board is in partitions/job.ts, which looks at the board again.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionList, ActionListGroup, ActionListItem, Alert, Button, Card, CardBody, CardTitle, Checkbox, CodeBlock, CodeBlockCode, Content,
  DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm, ExpandableSection, Form, FormGroup, FormHelperText,
  HelperText, HelperTextItem, List, ListItem, Modal, ModalBody, ModalFooter, ModalHeader, Progress, ProgressMeasureLocation, Radio, Stack, StackItem,
  TextInput, Title,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { boardNames } from '../shared/board-name';
import { formatBytes } from '../shared/format';
import type { PartitionFile } from '../shared/ipc';
import { hitZones, rangeProblem, sectorNumber, type Area, type Zone } from '../partitions/areas';
import { fileProblem, recognise, type Content as Found } from '../partitions/content';
import { QUICK_BYTES, type BoardRead, type PartsJob, type PartsPlan, type PartsResult } from '../partitions/job';
import { parameterProblem, toParameter } from '../partitions/table';
import type { BoardId, WoaBoard } from '../woa/boards';
import { SECTOR } from '../woa/gpt';
import { api } from './common';
import { ReportLink } from './external';
import type { ToolNow } from './task-pill';
import { withHelp } from './help';
import { useI18n } from './i18n';
import { PickFile } from './pick-file';
import { MaskromLive } from './maskrom-live';
import { ReadySteps } from './ready-steps';
import { runParts, type PartsRun } from './partitions-client';
import { areaOf, partName, PlannedFiles, rowProblem, SeveralFiles, type FileRow } from './partition-files';

type Action = 'backup' | 'write' | 'erase';
interface Busy { title: string; stage: string; percent: number | null; note?: string; plan: PartsPlan | null; writing: boolean }
interface Done { ok: boolean; title: string; lines: string[]; detail?: string; reason?: string }

const hex = (n: number) => `0x${n.toString(16).padStart(8, '0')}`;
const day = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('') + '-' + [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(''); };

function Rows({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <DescriptionList isHorizontal>
      {rows.map(([k, v]) => <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>)}
    </DescriptionList>
  );
}

function useWords(board: WoaBoard) {
  const { t, msg, lang } = useI18n();
  const storage = t(board.spi ? 'storage.spinor' : 'storage.emmc');
  const found = (c: Found) => (c.label ? t('parts.found.label', { what: t(`parts.found.${c.kind}`), label: c.label }) : t(`parts.found.${c.kind}`));
  const place = (a: { firstLba: number; sectors: number }) => t('parts.sectors', { a: a.firstLba, b: a.firstLba + a.sectors - 1 });
  const zone = (z: Zone) => t(`parts.zone.${z.id}`, { a: z.firstLba, b: z.lastLba, name: z.name ?? '' });
  return { t, msg, storage, found, place, zone, name: boardNames(board.name, lang) };
}

/** What the board answered and what will happen: the last question before a write. */
function Confirm({ board, plan, kept, onAnswer }: { board: WoaBoard; plan: PartsPlan; kept: string | null; onAnswer: (ok: boolean, zones: boolean, backup: boolean) => void }) {
  const { t, storage, found, place, zone, name } = useWords(board);
  const [ticked, setTicked] = useState<string[]>([]);
  const [backup, setBackup] = useState(plan.backup !== null);
  const keyOf = (z: Zone) => `${z.id}-${z.firstLba}`;
  const all = plan.zones.every((z) => ticked.includes(keyOf(z)));
  const target = plan.kind === 'import' ? t('parts.target.table') : plan.kind === 'files' ? t('parts.target.files', { n: plan.items.length }) : plan.area!.name ? t('parts.target.part', { name: plan.area!.name }) : t('parts.target.range');
  const changes = plan.changes.map((c) => t(`parts.change.${c.what}`, { name: c.name, first: c.firstLba, size: formatBytes(c.sectors * SECTOR) }));
  return (
    <Card id="parts-confirm">
      <CardTitle>{t(`parts.confirm.${plan.kind}`, { target })}</CardTitle>
      <CardBody>
        <Stack hasGutter>
          <Rows rows={[
            [t('parts.row.board'), `${name}, ${storage}, ${formatBytes(plan.capacity)}`],
            ...(plan.area ? [[t('parts.row.where'), t('parts.where', { target, place: place({ firstLba: plan.area.firstLba, sectors: plan.area.sectors }) })] as [string, string]] : []),
            ...(plan.now ? [[t('parts.row.now'), found(plan.now)] as [string, string]] : []),
            ...(plan.touched.length ? [[t('parts.row.touched'), plan.touched.join(', ')] as [string, string]] : []),
            ...(plan.file ? [[t('parts.row.file'), plan.kind === 'import' ? plan.file.name : t('parts.file.what', { name: plan.file.name, size: formatBytes(plan.file.size), what: found(plan.file.content) })] as [string, string]] : []),
            [t('confirm.write'), t(plan.kind === 'erase' ? 'parts.zeros' : plan.kind === 'import' ? 'parts.bytes.table' : plan.kind === 'files' ? 'parts.bytes.files'
              : plan.area!.name && plan.bytes < plan.area!.sectors * SECTOR ? 'parts.bytes.rest' : 'parts.bytes', { size: formatBytes(plan.bytes) })],
            [t('review.checked'), t(plan.compared === plan.bytes ? 'parts.check.all' : plan.kind === 'import' ? 'parts.check.table' : plan.compared === 0 ? 'parts.check.none' : 'parts.check.some', { size: formatBytes(plan.compared) })],
          ]} />
          {plan.kind === 'files' && <PlannedFiles items={plan.items} found={found} />}
          {plan.kind === 'import' && (
            <>
              <Content component="p">{t(changes.length ? 'parts.change.title' : 'parts.change.none')}</Content>
              {changes.length > 0 && <List>{changes.map((x) => <ListItem key={x}>{x}</ListItem>)}</List>}
            </>
          )}
          {plan.warnings.length > 0 && (
            <Alert isInline variant="warning" id="parts-warnings" title={t('parts.warn.title')}>
              <List>{plan.warnings.map((w) => <ListItem key={w}>{t(`parts.warn.${w}`, { now: plan.now ? found(plan.now) : '', next: plan.file ? found(plan.file.content) : '', name: plan.area?.name ?? '' })}</ListItem>)}</List>
            </Alert>
          )}
          {plan.zones.length > 0 && (
            <Alert isInline variant="danger" id="parts-zones" title={t('parts.zone.title')}>
              <Stack hasGutter>
                <Content component="p">{t('parts.zone.text')}</Content>
                {plan.zones.map((z) => (
                  <Checkbox key={keyOf(z)} id={`zone-${keyOf(z)}`} label={zone(z)} isChecked={ticked.includes(keyOf(z))}
                    onChange={(_e, v) => setTicked((x) => (v ? [...x, keyOf(z)] : x.filter((k) => k !== keyOf(z))))} />
                ))}
              </Stack>
            </Alert>
          )}
          {plan.kind === 'files' && <Content component="p" id="parts-no-backup">{t('parts.files.noBackup')}</Content>}
          {(plan.kind === 'write' || plan.kind === 'erase') && (plan.backup !== null
            ? <Checkbox id="parts-backup-first" label={t('parts.backup.first', { size: formatBytes(plan.backup) })} description={t('parts.backup.first.desc')} isChecked={backup} onChange={(_e, v) => setBackup(v)} />
            : <Content component="p" id="parts-no-backup">{t('parts.backup.far', { storage })}</Content>)}
          {kept && <Content component="p" className="muted">{t(board.spi ? 'backup.where.spinor' : 'backup.where', { path: kept })}</Content>}
          <ActionList>
            <ActionListGroup>
              <ActionListItem><Button id="parts-stop" variant="secondary" onClick={() => onAnswer(false, false, false)}>{t('cancel')}</Button></ActionListItem>
              <ActionListItem><Button id="parts-go" variant="danger" isDisabled={!all} onClick={() => onAnswer(true, all, backup && plan.backup !== null)}>{t(`parts.go.${plan.kind}`, { target })}</Button></ActionListItem>
            </ActionListGroup>
          </ActionList>
        </Stack>
      </CardBody>
    </Card>
  );
}

export function PartitionsView({ board, mode, onNow, onClose }: {
  board: WoaBoard; mode: string; onNow: (x: ToolNow) => void; onClose: () => void;
}) {
  const w = useWords(board);
  const { t, msg, storage, found, place, zone, name } = w;
  const [read, setRead] = useState<BoardRead | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [chosen, setChosen] = useState<number | 'range' | 'files' | null>(null);
  const [rows, setRows] = useState<FileRow[]>([]);
  const [first, setFirst] = useState('');
  const [count, setCount] = useState('');
  const [action, setAction] = useState<Action>('backup');
  const [quick, setQuick] = useState(true);
  const [file, setFile] = useState<PartitionFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  const run = useRef<PartsRun | null>(null);
  const alive = useRef(true);
  const ended = useMemo(() => (done ? { ok: done.ok } : null), [done]);
  useEffect(() => { onNow({ busy: !!busy, needs: !!busy?.plan, writing: busy?.writing, percent: busy?.percent, ended }); }, [busy, ended]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (p: Partial<Busy>) => setBusy((b) => (b ? { ...b, ...p } : b));
  const start = async (title: string, job: PartsJob, o: { files?: Array<{ url: string; size: number }>; backup?: string } = {}): Promise<{ r: PartsResult; backup: { path: string; sha256: string } | null }> => {
    let backup: { path: string; sha256: string } | null = null;
    setKept(null);
    setBusy({ title, stage: t('stage.detect'), percent: null, plan: null, writing: false });
    const it = runParts(board, job, {
      log: (l) => setLog((x) => [...x.slice(-5000), l]),
      stage: (s) => {
        if (s === 'confirm' || s === 'write') return; // the card and the byte count say more
        patch({ stage: s === 'check' ? t('parts.stage.check') : s === 'backup' ? t('parts.stage.backup') : s === 'probe' ? t('parts.stage.probe', { storage }) : t(`stage.${s}`), percent: null, note: undefined });
      },
      progress: (what, d, total) => {
        if (!total) return;
        patch({ percent: Math.floor((d * 100) / total), note: t('run.of', { done: formatBytes(d), total: formatBytes(total) }), ...(what === 'write' ? { stage: t('stage.write'), writing: true } : {}) });
      },
      planned: (plan) => patch({ plan }),
      kept: setKept,
      backedUp: (f) => { backup = f; },
    }, o);
    run.current = it;
    const r = await it.done;
    run.current = null;
    return { r, backup };
  };

  const failure = (r: Extract<PartsResult, { ok: false }>, saved: { path: string } | null): Done => ({ ok: false, reason: r.reason, title: msg(r.reason) || r.reason, ...(r.detail ? { detail: r.detail } : {}),
    lines: [...(r.partly ? [t('parts.partly', { storage })] : []), ...(saved ? [t('parts.backup.at', { path: saved.path })] : [])] });

  /** Reads the board; what was chosen stays when the table is still the same. */
  const readBoard = async (keepDone = false) => {
    if (!keepDone) setDone(null);
    const { r } = await start(t('parts.reading'), { kind: 'read', boardId: board.id });
    if (!alive.current) return;
    if (r.ok && r.read) {
      const next = r.read;
      setRead((old) => { if (!old || old.shown.head.some((x, i) => x !== next.shown.head[i])) { setChosen(null); setRows([]); } return next; });
    } else if (!r.ok) {
      setRead(null);
      if (!keepDone) setDone(failure(r, null));
    }
    setBusy(null);
  };
  useEffect(() => {
    alive.current = true;
    readBoard();
    return () => { alive.current = false; run.current?.cancel(null); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (title: string, job: PartsJob, words: (r: Extract<PartsResult, { ok: true }>) => { title: string; lines: string[] }, o: { files?: Array<{ url: string; size: number }>; backup?: string } = {}) => {
    setDone(null);
    const { r, backup } = await start(title, job, o);
    if (!alive.current) return;
    if (r.ok) {
      const x = words(r);
      setDone({ ok: true, title: x.title, lines: [...x.lines, ...(backup ? [t('parts.backup.at', { path: backup.path }), t('parts.backup.sum', { sum: backup.sha256 })] : [])] });
    } else {
      setBusy(null);
      // Stopped by the user before anything happened: back to the page as it was.
      if (/^Stopped before writing/.test(r.reason)) return;
      setDone(failure(r, backup));
    }
    // Something may have been written: what the page shows must be what is there.
    if (job.kind !== 'backup' && (r.ok || r.partly)) await readBoard(true); else setBusy(null);
  };

  const parts = read?.table.parts ?? [];
  const rowsBad = rows.some((x) => rowProblem(x, rows, parts) !== null);
  const part = typeof chosen === 'number' ? read?.table.parts.find((p) => p.index === chosen) ?? null : null;
  const sectors = read ? Math.floor(read.shown.capacity / SECTOR) : 0;
  const a = sectorNumber(first), n = sectorNumber(count);
  const rangeBad = chosen === 'range' ? rangeProblem(a, n, sectors) : null;
  const area: Area | null = part ? { firstLba: part.firstLba, sectors: part.sectors, name: part.name || `#${part.index}`, index: part.index }
    : chosen === 'range' && !rangeBad ? { firstLba: a!, sectors: n!, name: null } : null;
  // An unnamed partition goes to the job as the range it is.
  const jobArea: Area | null = part && !part.name ? { firstLba: part.firstLba, sectors: part.sectors, name: null } : area;
  const target = !area ? '' : area.name ? t('parts.target.part', { name: area.name }) : t('parts.target.range');
  const far = !!read && !!area && (area.firstLba + area.sectors) * SECTOR > read.readable;
  const oldTable = read?.table.kind === 'parameter' && !!part;
  const tableHit = !!read && !!area && hitZones({ firstLba: area.firstLba, sectors: action === 'write' && file && chosen === 'range' ? Math.min(area.sectors, Math.ceil(file.size / SECTOR)) : area.sectors }, read.zones).some((z) => z.id === 'table' || z.id === 'table-copy');
  const fileKind = file ? recognise(file.head) : null;
  // A sparse image's own size is checked by the job, which reads all of it.
  const fileBad = file && fileKind && area ? fileProblem({ kind: fileKind.kind, size: file.size, bytes: file.size }, area.sectors * SECTOR) : null;
  const large = !!area && area.sectors * SECTOR > 4 * QUICK_BYTES;
  const why = chosen === 'files' ? (read?.table.kind === 'parameter' ? t('parts.why.old') : !rows.length ? t('parts.files.why.none') : rowsBad ? t('parts.files.why.bad') : null) : !area ? (chosen === 'range' ? t(`parts.range.${rangeBad ?? 'number'}`, { n: sectors }) : t('parts.why.choose'))
    : action === 'backup' ? (far ? t('parts.backup.far', { storage }) : null)
      : oldTable ? t('parts.why.old') : tableHit ? t('parts.why.table')
        : action === 'write' ? (!file ? t('parts.why.file') : fileBad ? t(`parts.file.bad.${fileBad}`, { need: formatBytes(file.size), room: formatBytes(area.sectors * SECTOR) }) : null) : null;

  const checked = (r: { written: number; compared: number }) => [r.compared === r.written ? t('parts.done.compared') : t('parts.done.part', { size: formatBytes(r.compared), rest: formatBytes(r.written - r.compared) })];
  const go = async () => {
    if (!read || !area || !jobArea || why) return;
    const { shown } = read;
    if (action === 'backup') {
      const b = await api.backupBegin(`${board.id}-${area.name ?? `sectors-${area.firstLba}-${area.sectors}`}-${day()}.img`, area.sectors * SECTOR);
      if (!b) return;
      if ('error' in b) { setDone({ ok: false, title: msg(b.error), lines: [] }); return; }
      await act(t('parts.run.backup', { target }), { kind: 'backup', boardId: board.id, shown, area: jobArea }, () => ({ title: t('parts.done.backup', { target, size: formatBytes(area.sectors * SECTOR) }), lines: [] }), { backup: b.token });
      return;
    }
    if (action === 'erase') {
      await act(t('parts.run.erase', { target }), { kind: 'erase', boardId: board.id, shown, area: jobArea, quick: large && quick }, (r) => ({ title: t('parts.done.erase', { target, size: formatBytes(r.written) }), lines: checked(r) }));
      return;
    }
    const s = await api.servePartitionFile(file!.token);
    if ('error' in s) { setDone({ ok: false, title: msg(s.error), lines: [] }); return; }
    try {
      await act(t('parts.run.write', { target }), { kind: 'write', boardId: board.id, shown, area: jobArea, fileName: file!.name },
        (r) => ({ title: t('parts.done.write', { name: file!.name, target }), lines: checked(r) }), { files: [{ url: s.url, size: s.size }] });
    } finally { api.releaseServed(s.token); }
  };
  const goFiles = async () => {
    if (!read || why) return;
    const { shown } = read, list = rows.map((x) => ({ file: x.file as PartitionFile, part: parts.find((p) => p.index === x.part)! }));
    // For the next start: where they are, not what is in them.
    void api.keepPartitionFiles(board.id as BoardId, list.map((x) => ({ token: x.file.token, part: partName(x.part) })));
    const served: Array<{ token: string; url: string; size: number }> = [];
    try {
      for (const x of list) {
        const s = await api.servePartitionFile(x.file.token);
        if ('error' in s) { setDone({ ok: false, title: `${x.file.name}: ${msg(s.error)}`, lines: [] }); return; }
        served.push(s);
      }
      await act(t('parts.run.files', { n: list.length }), { kind: 'files', boardId: board.id, shown, items: list.map((x) => ({ area: areaOf(x.part), fileName: x.file.name })) }, (r) => {
        // They are offered again from where they are: the next build of a kernel has the same name.
        setRows([]);
        return { title: t('parts.done.files', { list: list.map((x) => t('parts.files.to', { name: x.file.name, part: partName(x.part) })).join(', ') }), lines: checked(r) };
      }, { files: served.map((s) => ({ url: s.url, size: s.size })) });
    } finally { for (const s of served) api.releaseServed(s.token); }
  };
  const answer = async (ok: boolean, zones: boolean, backup: boolean) => {
    const plan = busy?.plan;
    if (!plan) return;
    let token: string | undefined;
    if (ok && backup) {
      const b = await api.backupBegin(`${board.id}-${plan.area!.name ?? `sectors-${plan.area!.firstLba}`}-${day()}.img`, plan.backup!);
      if (!b) return; // the dialog was closed: the question stays
      if ('error' in b) { run.current?.confirm({ ok: false, zones: false, backup: false }); setDone({ ok: false, title: msg(b.error), lines: [] }); return; }
      token = b.token;
    }
    patch({ plan: null });
    run.current?.confirm({ ok, zones, backup }, token);
  };
  const pickFile = async (dropped?: File) => {
    setFileError(null);
    setPicking(true);
    const f = await api.pickPartitionFile(dropped).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    setPicking(false);
    if (!f) return;
    if ('error' in f) { setFile(null); setFileError(msg(f.error)); return; }
    setFile(f);
  };
  const saveTable = async (kind: 'gpt' | 'parameter') => {
    if (!read) return;
    const old = read.table.kind === 'parameter' ? read.table.text : null;
    const data = kind === 'gpt' ? read.shown.head : new TextEncoder().encode(old ?? toParameter(read.shown.head, sectors, board.soc));
    const b = await api.backupBegin(`${board.id}-${kind === 'gpt' ? 'gpt' : 'parameter'}-${day()}.${kind === 'gpt' ? 'bin' : 'txt'}`, data.length);
    if (!b) return;
    const bad = 'error' in b ? b.error : await api.backupWrite(b.token, data);
    const r = 'error' in b || bad !== null ? { error: bad! } : await api.backupEnd(b.token, kind === 'gpt');
    setDone('error' in r ? { ok: false, title: msg(r.error), lines: [] } : { ok: true, title: t('parts.done.table'), lines: [t('parts.backup.at', { path: r.path })] });
  };
  const importTable = async (dropped?: File) => {
    if (!read) return;
    const f = await api.pickTable(dropped);
    if (!f) return;
    if ('error' in f) { setDone({ ok: false, title: msg(f.error), lines: [] }); return; }
    await act(t('parts.run.import'), { kind: 'import', boardId: board.id, shown: read.shown, fileName: f.name, file: f.data }, (r) => ({ title: t('parts.done.import'), lines: [t(r.compared === r.written ? 'parts.done.compared' : 'parts.done.table.part'), t('parts.done.restart')] }));
  };
  const restartAndClose = async () => {
    setDone(null);
    const { r } = await start(t('stage.reset'), { kind: 'restart', boardId: board.id });
    if (!alive.current) return;
    setBusy(null);
    if (r.ok) onClose(); else setDone(failure(r, null));
  };
  const facts = () => ({ board: board.name, mode, task: t('parts.title'), step: null, error: done?.reason ?? done?.title ?? null, detail: done?.detail ?? null, log });
  const paramBad = read ? (read.table.kind === 'gpt' ? parameterProblem(read.table.parts) : read.table.kind === 'parameter' ? null : 'empty') : null;
  const zonesHere = read && area ? hitZones(area, read.zones).filter((z) => z.id !== 'table' && z.id !== 'table-copy') : [];

  return (
    <Stack hasGutter className="step">
      <StackItem>
        <Title headingLevel="h2">{withHelp(t('parts.title'), 'partitions')}</Title>
        <Content component="p" className="step-lead">{busy ? (busy.plan ? t('parts.lead.confirm') : t('run.keep')) : t('parts.lead', { board: board.name })}</Content>
      </StackItem>
      {busy && (
        <>
          {busy.plan && <Confirm board={board} plan={busy.plan} kept={kept} onAnswer={answer} />}
          {!busy.plan && (
            <Progress id="parts-progress" title={busy.title} value={busy.percent ?? 0} measureLocation={ProgressMeasureLocation.top} aria-label={busy.title}
              label={busy.note ?? busy.stage} valueText={busy.note ?? busy.stage} helperText={<HelperText><HelperTextItem>{busy.stage}</HelperTextItem></HelperText>} />
          )}
          {!busy.plan && <StackItem><Button id="parts-cancel" variant="secondary" onClick={() => (busy.writing ? setStopAsk(true) : run.current?.cancel(null))}>{t('cancel')}</Button></StackItem>}
        </>
      )}
      {!busy && done && (
        <Alert isInline id="parts-result" variant={done.ok ? 'success' : 'danger'} title={done.title}>
          {done.lines.map((l) => <p key={l}>{l}</p>)}
          {done.detail && <p className="detail">{done.detail}</p>}
        </Alert>
      )}
      {!busy && !read && (
        <>
          <Card>
            <CardTitle>{t('maskrom.title')}</CardTitle>
            <CardBody>
              <Stack hasGutter>
                <ReadySteps board={board} />
                <MaskromLive board={board.name} soc={board.soc} pid={board.maskromPid} />
              </Stack>
            </CardBody>
          </Card>
          <ActionList>
            <ActionListGroup>
              <ActionListItem><Button id="parts-close" variant="secondary" onClick={onClose}>{t('run.backToSteps')}</Button></ActionListItem>
              <ActionListItem><Button id="parts-again" variant="primary" onClick={() => readBoard()}>{t('run.again')}</Button></ActionListItem>
            </ActionListGroup>
          </ActionList>
        </>
      )}
      {!busy && read && (
        <>
          <Rows rows={[
            [t('parts.row.board'), `${name} (${board.soc})`],
            [t('parts.row.storage'), `${storage}, ${formatBytes(read.shown.capacity)}${read.maker ? `, ${read.maker}` : ''}`],
            [t('parts.row.table'), t(`parts.kind.${read.table.kind}`)],
            [t('parts.row.readable'), read.readable >= read.shown.capacity ? t('parts.readable.all') : t('parts.readable.head', { size: formatBytes(read.readable) })],
          ]} />
          <Form onSubmit={(e) => e.preventDefault()}>
            <FormGroup role="radiogroup" fieldId="parts-what" label={t('parts.what')} isStack>
              {read.table.parts.length > 0 && (
                <Table id="parts-table" aria-label={t('parts.what')} variant="compact">
                  <Thead><Tr><Th screenReaderText={t('restore.list.pick')} /><Th>{t('parts.col.name')}</Th><Th>{t('parts.col.first')}</Th><Th>{t('parts.col.size')}</Th><Th>{t('parts.col.now')}</Th></Tr></Thead>
                  <Tbody>
                    {read.table.parts.map((p, i) => (
                      <Tr key={p.index} id={`part-${p.index}`}>
                        <Td select={{ rowIndex: p.index, isSelected: chosen === p.index, onSelect: () => setChosen(p.index), variant: 'radio' }} />
                        <Td dataLabel={t('parts.col.name')}>{p.name || `#${p.index}`}</Td>
                        <Td dataLabel={t('parts.col.first')} className="mono">{hex(p.firstLba)}</Td>
                        <Td dataLabel={t('parts.col.size')}>{formatBytes(p.sectors * SECTOR)}</Td>
                        <Td dataLabel={t('parts.col.now')}>{found(read.contents[i])}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              )}
              <Radio id="parts-range" name="parts-range" label={t('parts.range')} description={t('parts.range.desc')} isChecked={chosen === 'range'} onChange={() => setChosen('range')} />
              {parts.length > 1 && <Radio id="parts-several" name="parts-range" label={t('parts.files')} description={t('parts.files.desc')} isChecked={chosen === 'files'} onChange={() => setChosen('files')} />}
            </FormGroup>
            {chosen === 'range' && (
              <>
                <FormGroup label={t('parts.range.first')} fieldId="parts-first" isRequired>
                  <TextInput id="parts-first" value={first} onChange={(_e, v) => setFirst(v)} validated={first && a === null ? 'error' : 'default'} />
                </FormGroup>
                <FormGroup label={t('parts.range.count')} fieldId="parts-count" isRequired>
                  <TextInput id="parts-count" value={count} onChange={(_e, v) => setCount(v)} validated={(count && n === null) || rangeBad === 'end' || rangeBad === 'none' ? 'error' : 'default'} />
                  <FormHelperText><HelperText><HelperTextItem>{area ? `${place(area)}, ${formatBytes(area.sectors * SECTOR)}` : t('parts.range.help', { n: sectors })}</HelperTextItem></HelperText></FormHelperText>
                </FormGroup>
              </>
            )}
            {chosen === 'files' && <FormGroup fieldId="parts-files-add" label={t('parts.files.list')}><SeveralFiles board={board} parts={parts} rows={rows} onRows={setRows} found={found} /></FormGroup>}
            {chosen !== null && chosen !== 'files' && (
              <FormGroup role="radiogroup" fieldId="parts-action" label={t('parts.action')} isStack>
                <Radio id="parts-action-backup" name="parts-action" label={t('parts.action.backup')} description={t('parts.action.backup.desc')} isChecked={action === 'backup'} onChange={() => setAction('backup')} />
                <Radio id="parts-action-write" name="parts-action" label={t('parts.action.write')} description={t('parts.action.write.desc')} isChecked={action === 'write'} onChange={() => setAction('write')} />
                <Radio id="parts-action-erase" name="parts-action" label={t('parts.action.erase')} description={t('parts.action.erase.desc')} isChecked={action === 'erase'} onChange={() => setAction('erase')} />
              </FormGroup>
            )}
            {chosen !== null && chosen !== 'files' && action === 'write' && (
              <FormGroup fieldId="parts-file" label={t('parts.row.file')}>
                <PickFile id="parts-file" kind="image" help={t('parts.file.help')} reading={picking} note={t('parts.file.checking')} error={fileError} onChoose={pickFile} onRemove={() => { setFile(null); setFileError(null); }}
                  chosen={file && { name: file.name, size: file.size, found: `${found(fileKind!)}${file.checked ? `. ${t('parts.file.checked')}` : ''}`, bad: fileBad ? t(`parts.file.bad.${fileBad}`, { need: formatBytes(file.size), room: area ? formatBytes(area.sectors * SECTOR) : '?' }) : null }} />
              </FormGroup>
            )}
            {chosen !== null && chosen !== 'files' && action === 'erase' && large && (
              <Checkbox id="parts-quick" label={t('parts.quick', { size: formatBytes(QUICK_BYTES) })} description={t('parts.quick.desc')} isChecked={quick} onChange={(_e, v) => setQuick(v)} />
            )}
          </Form>
          {action !== 'backup' && zonesHere.length > 0 && (
            <Alert isInline variant="warning" id="parts-zones-here" title={t('parts.zone.here')}><List>{zonesHere.map((z) => <ListItem key={`${z.id}-${z.firstLba}`}>{zone(z)}</ListItem>)}</List></Alert>
          )}
          <StackItem>
            <Button id="parts-start" variant="primary" isDisabled={!!why} onClick={chosen === 'files' ? goFiles : go}>{chosen === 'files' ? t('parts.start.files') : area ? t(`parts.start.${action}`, { target }) : t(`parts.action.${action}`)}</Button>
            {why && <Content component="p" id="parts-why" className="footer-note">{why}</Content>}
          </StackItem>
          <StackItem>
            <Title headingLevel="h3" size="md">{t('parts.table')}</Title>
            <Content component="p" className="muted">{t(paramBad === 'names' ? 'parts.table.names' : 'parts.table.text')}</Content>
            <ActionList>
              <ActionListGroup>
                <ActionListItem><Button id="parts-save-gpt" variant="secondary" isDisabled={read.table.kind !== 'gpt'} onClick={() => saveTable('gpt')}>{t('parts.table.save')}</Button></ActionListItem>
                <ActionListItem><Button id="parts-save-parameter" variant="secondary" isDisabled={paramBad !== null} onClick={() => saveTable('parameter')}>{t('parts.table.parameter')}</Button></ActionListItem>
              </ActionListGroup>
            </ActionList>
            <PickFile id="parts-import" kind="table" label={t('parts.table.import')} isDisabled={!!board.spi || read.table.kind === 'parameter'} chosen={null} onChoose={importTable} />
          </StackItem>
          <ActionList>
            <ActionListGroup>
              <ActionListItem><Button id="parts-read" variant="secondary" onClick={() => readBoard()}>{t('parts.again')}</Button></ActionListItem>
              <ActionListItem><Button id="parts-restart" variant="secondary" onClick={restartAndClose}>{t('parts.restart')}</Button></ActionListItem>
              <ActionListItem><Button id="parts-close" variant="link" onClick={onClose}>{t('run.backToSteps')}</Button></ActionListItem>
            </ActionListGroup>
          </ActionList>
        </>
      )}
      {!busy && done && !done.ok && done.reason && (
        <ActionList>
          <ActionListGroup>
            <ActionListItem><ReportLink id="report-problem" facts={facts}>{t('report.open')}</ReportLink></ActionListItem>
            <ActionListItem><Button variant="link" id="save-log" onClick={() => { api.saveLog(facts()).catch(() => {}); }}>{t('report.save')}</Button></ActionListItem>
          </ActionListGroup>
        </ActionList>
      )}
      {log.length > 0 && !busy?.plan && (
        <ExpandableSection toggleText={t('log')} className="log"><CodeBlock><CodeBlockCode>{log.slice(-400).join('\n')}</CodeBlockCode></CodeBlock></ExpandableSection>
      )}
      <Modal isOpen={stopAsk && !!busy} onClose={() => setStopAsk(false)} variant="small" aria-labelledby="parts-stop-title">
        <ModalHeader title={t('stop.title')} labelId="parts-stop-title" />
        <ModalBody>{t('stop.text')}</ModalBody>
        <ModalFooter>
          <Button variant="link" onClick={() => setStopAsk(false)}>{t('stop.stay')}</Button>
          <Button variant="danger" onClick={() => { setStopAsk(false); run.current?.cancel(busy?.writing ? storage : null); }}>{t('stop.go')}</Button>
        </ModalFooter>
      </Modal>
    </Stack>
  );
}
