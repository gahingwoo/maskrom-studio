// "Repair Windows on the board": one disk session (repair/session.ts, in its
// worker), and one button for each thing that can be done. Every change is
// explained before it is made, and its originals are kept on the computer.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionList, ActionListGroup, ActionListItem, Alert, Button, Card, CardBody, CardTitle, Checkbox, Content, Form, FormGroup, FormHelperText, FormSelect, FormSelectOption,
  HelperText, HelperTextItem, List, ListItem, Modal, ModalBody, ModalFooter, ModalHeader, OrderType, Spinner, Stack, StackItem, TextArea, Title,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { parseKey } from '../repair/boot-task';
import type { RepairEvent, RepairRequest } from '../repair/repair-worker';
import type { Answer, RepairAsk } from '../repair/session';
import type { DriverState, WindowsState } from '../repair/windows';
import { formatBytes } from '../shared/format';
import { WOA_BOARDS, woaBoard, type BoardId } from '../woa/boards';
import type { OffWords } from '../job';
import { api, MaskromOffNote } from './common';
import { look } from './maskrom-live';
import { ReportLink } from './external';
import type { ToolNow } from './task-pill';
import { Leaving } from './motion';
import { useI18n } from './i18n';
import { startWorker } from './start-worker';

interface Note { ok: boolean; title: string; lines: string[]; detail?: string }
type Phase = 'start' | 'connecting' | 'open' | 'ended';

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

export function RepairView({ board: chosen, off, mayUpdate, ssh, version, onNow, onClose }: {
  board: BoardId | null; /** Switched off (shared/features.ts): why, in place of the steps. */ off: OffWords | null; /** "Update drivers" is there for this board. */ mayUpdate: (board: BoardId) => boolean; /** Advanced mode. */ ssh: boolean; version: string; onNow: (x: ToolNow) => void; onClose: () => void;
}) {
  const { t, msg } = useI18n();
  const [board, setBoard] = useState<BoardId>(WOA_BOARDS.find((b) => b.id === chosen)?.id ?? 'tspi3m');
  const [phase, setPhase] = useState<Phase>('start');
  const [state, setState] = useState<WindowsState | null>(null);
  const [undo, setUndo] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [ask, setAsk] = useState<DriverState | null>(null);
  const [key, setKey] = useState('');
  const [log, setLog] = useState<string[]>([]);
  /** The newest driver package, or why it is not known. */
  const [newest, setNewest] = useState<{ label: string; size: number } | { error: string } | null>(null);
  const [noGraphics, setNoGraphics] = useState(false);
  /** The package is on its way to this computer: that can be stopped. */
  const [getting, setGetting] = useState(false);
  const worker = useRef<Worker | null>(null);
  const answer = useRef<((a: Answer) => void) | null>(null);
  const kept = useRef<string | null>(null);
  const ended = useMemo(() => (note ? { ok: note.ok } : null), [note]);
  useEffect(() => { onNow({ busy: busy !== null, needs: code !== null, open: phase === 'open', ended }); }, [busy, code, phase, ended]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = () => { worker.current?.terminate(); worker.current = null; answer.current = null; };
  useEffect(() => stop, []);
  // Before the board shows its disk: a desktop would mount the Windows on it (main/automount.ts).
  useEffect(() => { if (off) return undefined; api.repairOpen(true); return () => api.repairOpen(false); }, [off === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // In flashing mode the board has no disk to show, and would never have one: said at once instead of waiting for it.
  useEffect(() => {
    if (phase !== 'connecting' || code !== null) return undefined;
    let live = true;
    const see = () => look(woaBoard(board)!.maskromPid).then((s) => {
      if (!live || s.kind !== 'ready') return;
      stop(); setBusy(null); setPhase('start');
      setNote({ ok: false, title: t('repair.maskrom'), lines: [t('repair.maskrom.text'), t('repair.maskrom.menu')] });
    }).catch(() => {});
    void see();
    const id = setInterval(() => { void see(); }, 1500);
    return () => { live = false; clearInterval(id); };
  }, [phase, code, board]); // eslint-disable-line react-hooks/exhaustive-deps

  const post = (m: RepairRequest) => worker.current?.postMessage(m);
  const hear = async (m: RepairEvent) => {
    if (m.type === 'log') setLog((x) => [...x.slice(-2000), m.line]);
    else if (m.type === 'tell') setBusy(t(m.key));
    else if (m.type === 'code') setCode(m.code);
    else if (m.type === 'progress') setBusy(`${t('repair.working')} ${m.done} / ${m.total}`);
    else if (m.type === 'keep') {
      const r = await api.repairKeep(board, m.files, m.notes).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
      if ('path' in r) kept.current = r.path;
      post({ type: 'repair-kept', error: 'path' in r ? null : r.error });
    } else { const f = answer.current; answer.current = null; f?.(m.answer); }
  };
  const failed = (a: Answer): Note => (a.fault === 'failed-partly'
    ? { ok: false, title: t('repair.partly.title'), lines: [t('repair.partly.text', { path: kept.current ?? '?' })], ...(a.detail ? { detail: a.detail } : {}) }
    : { ok: false, title: t('repair.no.title'), lines: [t(`repair.no.${a.fault ?? 'failed'}`)], ...(a.detail ? { detail: a.detail } : {}) });

  const connect = async () => {
    stop();
    setNote(null); setState(null); setUndo(false); setPhase('connecting'); setBusy(t('repair.connecting'));
    const w = new Worker(api.testWorker ?? 'repair-worker.js', { type: 'module' });
    worker.current = w;
    w.onmessage = (e: MessageEvent<RepairEvent>) => { void hear(e.data); };
    const a = await new Promise<Answer>((resolve) => {
      answer.current = resolve;
      w.onerror = (e) => { answer.current?.({ ok: false, fault: 'failed', detail: e.message }); answer.current = null; };
      startWorker(w, { type: 'repair-start', boardId: board } satisfies RepairRequest, { shown: true });
    });
    if (worker.current !== w) return;
    setBusy(null); setCode(null);
    if (a.ok && a.state) { setState(a.state); setPhase('open'); } else { setNote(failed(a)); setPhase('start'); stop(); }
  };
  const run = async (what: RepairAsk): Promise<Answer> => {
    setNote(null); setBusy(t('repair.working')); kept.current = null;
    const a = await new Promise<Answer>((resolve) => { answer.current = resolve; post({ type: 'repair-ask', ask: what }); });
    setBusy(null);
    if (a.state) setState(a.state);
    if (a.ok && 'undo' in a) setUndo(!!a.undo);
    if (!a.ok) setNote(failed(a));
    return a;
  };
  const change = async (what: RepairAsk, title: string) => {
    const a = await run(what);
    if (a.ok) setNote({ ok: true, title, lines: kept.current ? [t('repair.kept', { path: kept.current })] : [] });
  };
  const logs = async () => {
    const a = await run({ do: 'logs', app: version });
    if (!a.ok || !a.zip) return;
    const b = await api.backupBegin(`windows-logs-${board}-${stamp()}.zip`, a.zip.length);
    if (!b) return;
    const bad = 'error' in b ? b.error : await api.backupWrite(b.token, a.zip);
    const r = 'error' in b || bad !== null ? { error: bad! } : await api.backupEnd(b.token, false);
    setNote('error' in r ? { ok: false, title: msg(r.error), lines: [] } : { ok: true, title: t('repair.logs.done', { path: r.path }), lines: [] });
  };
  const undoFile = async () => {
    const f = await api.repairPick('copy');
    if (!f) return;
    if ('error' in f) { setNote({ ok: false, title: f.error, lines: [] }); return; }
    await change({ do: 'undo-file', file: f.data }, t('repair.done.undo'));
  };
  const build = Number.parseInt(state?.build ?? '', 10) || undefined, updates = phase === 'open' && !!state && !state.registry && mayUpdate(board);
  useEffect(() => {
    if (!updates) return undefined;
    let live = true;
    setNewest(null);
    void api.repairNewest(board, build).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) })).then((r) => { if (live) setNewest(r); });
    return () => { live = false; };
  }, [updates, board, build]);
  const update = async (from: 'release' | 'file') => {
    setNote(null); setGetting(true); setBusy(t('repair.update.check'));
    const quiet = api.onProgress((p) => { if (p.stage === 'download') setBusy(t('repair.update.get', { done: formatBytes(p.bytes), total: formatBytes(p.total) })); else setBusy(t('repair.update.check')); });
    const r = await api.repairPackage(from, board, build).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    quiet(); setGetting(false); setBusy(null);
    if (!r) return;
    if ('error' in r) { setNote({ ok: false, title: t('repair.no.title'), lines: [msg(r.error)] }); return; }
    await change({ do: 'update', label: r.label, zip: r.zip, noGraphics }, t('repair.update.done', { version: r.label }));
  };
  const pickKey = async () => {
    const f = await api.repairPick('key');
    if (f && 'data' in f) setKey(new TextDecoder().decode(f.data).trim());
    else if (f) setNote({ ok: false, title: f.error, lines: [] });
  };
  const end = async () => {
    const a = await run({ do: 'end' });
    if (a.ok) { stop(); setState(null); setPhase('ended'); }
  };

  const name = (x: DriverState) => t(`repair.driver.${x.id}`);
  const older = state?.drivers.filter((x) => x.before && x.version) ?? [];
  const taken = state?.drivers.filter((x) => x.kept) ?? [];
  const good = parseKey(key);
  const free = !!state && !state.registry && !state.waiting;
  const graphics = state?.drivers.find((x) => x.id === 'graphics');
  const latest = newest && 'label' in newest ? newest : null, has = state?.package ?? null;
  const same = !!latest && !!has && [has.release, has.version].includes(latest.label);
  const button = (id: string, text: string, go: () => void, variant: 'primary' | 'secondary' | 'link' = 'secondary', off = false) => (
    <ActionListItem key={id}><Button id={id} variant={variant} isDisabled={off} onClick={go}>{text}</Button></ActionListItem>
  );

  return (
    <Stack hasGutter className="step">
      <StackItem>
        <Title headingLevel="h2">{t('repair.title')}</Title>
        <Content component="p" className="step-lead">{state ? (state.build ? t('repair.windows', { build: state.build }) : t('repair.windows.unknown')) : t('repair.lead')}</Content>
      </StackItem>
      {note && (
        <Alert isInline id="repair-note" variant={note.ok ? 'success' : 'danger'} title={note.title}>
          {note.lines.map((l) => <p key={l}>{l}</p>)}
          {note.detail && <p className="detail">{note.detail}</p>}
        </Alert>
      )}
      {code && (
        <Card id="repair-code">
          <CardTitle>{t('usb.code.title', { code })}</CardTitle>
          <CardBody>
            <Stack hasGutter>
              <Content component="p">{t('repair.code.text')}</Content>
              <ActionList><ActionListGroup>
                {button('repair-code-other', t('usb.code.other'), () => { setCode(null); post({ type: 'repair-code', same: false }); })}
                {button('repair-code-same', t('usb.code.same'), () => { setCode(null); setBusy(t('repair.looking')); post({ type: 'repair-code', same: true }); }, 'primary')}
              </ActionListGroup></ActionList>
            </Stack>
          </CardBody>
        </Card>
      )}
      {busy && !code && <StackItem id="repair-busy" className="busy-line" aria-live="polite"><Spinner size="md" aria-label={t('repair.working')} /><span>{busy}</span></StackItem>}
      {phase === 'connecting' && !code && <ActionList><ActionListGroup>{button('repair-cancel', t('cancel'), () => { stop(); setBusy(null); setPhase('start'); })}</ActionListGroup></ActionList>}
      {getting && <ActionList><ActionListGroup>{button('repair-update-stop', t('cancel'), () => { void api.cancel(); })}</ActionListGroup></ActionList>}
      {phase === 'start' && off && <><MaskromOffNote words={off} /><ActionList><ActionListGroup>{button('repair-close', t('repair.back'), onClose, 'link')}</ActionListGroup></ActionList></>}
      {phase === 'start' && !off && (
        <>
          <Card>
            <CardTitle>{t('repair.how')}</CardTitle>
            <CardBody>
              <Stack hasGutter>
                <List component="ol" type={OrderType.number}>{['1', '2', '3'].map((n) => <ListItem key={n}>{t(`repair.how.${n}`)}</ListItem>)}</List>
                <Content component="p">{t('repair.how.format')}</Content>
                <Form onSubmit={(e) => e.preventDefault()}>
                  <FormGroup label={t('repair.board')} fieldId="repair-board">
                    <FormSelect id="repair-board" value={board} onChange={(_e, v) => setBoard(v as BoardId)}>
                      {WOA_BOARDS.map((b) => <FormSelectOption key={b.id} value={b.id} label={b.name} />)}
                    </FormSelect>
                  </FormGroup>
                </Form>
              </Stack>
            </CardBody>
          </Card>
          <ActionList><ActionListGroup>
            {button('repair-close', t('repair.back'), onClose, 'link')}
            {button('repair-connect', t('repair.connect'), () => { void connect(); }, 'primary')}
          </ActionListGroup></ActionList>
        </>
      )}
      {phase === 'ended' && (
        <>
          <Alert isInline variant="success" id="repair-ended" title={t('repair.ended')} />
          <ActionList><ActionListGroup>{button('repair-close', t('repair.back'), onClose, 'primary')}</ActionListGroup></ActionList>
        </>
      )}
      {state && phase === 'open' && !busy && (
        <>
          {state.registry && <Alert isInline variant="warning" id="repair-registry" title={t('repair.file.only', { why: t(`repair.no.${state.registry}`) })} />}
          {state.waiting && (
            <Alert isInline variant="info" id="repair-waiting" title={t('repair.waiting')}
              actionLinks={<Button variant="link" isInline id="repair-drop" onClick={() => { void change({ do: 'forget-task' }, t('repair.done.drop')); }}>{t('repair.waiting.drop')}</Button>} />
          )}
          <Card id="repair-logs">
            <CardTitle>{t('repair.logs')}</CardTitle>
            <CardBody>
              <Stack hasGutter>
                <Content component="p">{t('repair.logs.text')}</Content>
                <ActionList><ActionListGroup>{button('repair-logs-go', t('repair.logs.go'), () => { void logs(); })}</ActionListGroup></ActionList>
              </Stack>
            </CardBody>
          </Card>
          {updates && (
            <Card id="repair-update">
              <CardTitle>{t('repair.update')}</CardTitle>
              <CardBody>
                <Stack hasGutter>
                  <Content component="p">{t('repair.update.text')}</Content>
                  <Content component="p" id="repair-update-versions">{t('repair.update.versions', { now: has?.version ?? t('repair.driver.unknown'), newest: latest ? `${latest.label} (${formatBytes(latest.size)})` : t(newest ? 'repair.driver.unknown' : 'repair.update.asking') })}{same && ` ${t('repair.update.same')}`}</Content>
                  {newest && 'error' in newest && <Content component="p" className="muted">{msg(newest.error)}</Content>}
                  {graphics && (graphics.on
                    ? <Checkbox id="repair-update-plain" label={t('repair.update.plain')} description={t('repair.update.plain.text')} isChecked={noGraphics} isDisabled={!free} onChange={(_e, v) => setNoGraphics(v)} />
                    : <Content component="p">{t('repair.update.off')}</Content>)}
                  <ActionList><ActionListGroup>
                    {button('repair-update-go', t(same ? 'repair.update.again' : 'repair.update.go'), () => { void update('release'); }, 'secondary', !free || !latest)}
                    {button('repair-update-file', t('repair.update.file'), () => { void update('file'); }, 'link', !free)}
                  </ActionListGroup></ActionList>
                </Stack>
              </CardBody>
            </Card>
          )}
          {state.drivers.length > 0 && (
            <Card id="repair-drivers">
              <CardTitle>{t('repair.drivers')}</CardTitle>
              <CardBody>
                <Content component="p">{t('repair.drivers.text')}</Content>
                <Table variant="compact" aria-label={t('repair.drivers')}>
                  <Thead><Tr><Th>{t('repair.driver')}</Th><Th>{t('repair.driver.version')}</Th><Th>{t('repair.driver.state')}</Th><Th screenReaderText={t('repair.drivers')} /></Tr></Thead>
                  <Tbody>
                    {state.drivers.map((x) => (
                      <Tr key={x.service}>
                        <Td dataLabel={t('repair.driver')}>{name(x)}</Td>
                        <Td dataLabel={t('repair.driver.version')}>{x.version?.version ?? t('repair.driver.unknown')}</Td>
                        <Td dataLabel={t('repair.driver.state')}>{t(x.on ? 'repair.driver.on' : 'repair.driver.off')}</Td>
                        <Td><Button id={`repair-turn-${x.service}`} variant="secondary" size="sm" aria-label={`${t(x.on ? 'repair.turn.off' : 'repair.turn.on')}: ${name(x)}`}
                          onClick={() => (x.on ? setAsk(x) : void change({ do: 'driver', service: x.service, on: true }, t('repair.done.on', { driver: name(x) })))}>{t(x.on ? 'repair.turn.off' : 'repair.turn.on')}</Button></Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </CardBody>
            </Card>
          )}
          {!state.registry && (
            <Card id="repair-version">
              <CardTitle>{t('repair.version')}</CardTitle>
              <CardBody>
                <Stack hasGutter>
                  {!older.length && !taken.length && <Content component="p">{t('repair.version.none')}</Content>}
                  {older.map((x) => (
                    <StackItem key={x.service}>
                      <Content component="p">{t('repair.version.text', { driver: name(x), before: x.before!.version, now: x.version!.version })}</Content>
                      <Button id={`repair-back-${x.service}`} variant="secondary" isDisabled={!free} onClick={() => { void change({ do: 'back', service: x.service }, t('repair.done.back')); }}>{t('repair.version.go', { before: x.before!.version })}</Button>
                    </StackItem>
                  ))}
                  {taken.map((x) => (
                    <StackItem key={x.service}>
                      <Content component="p">{t('repair.forward.text', { driver: name(x), version: x.kept! })}</Content>
                      <Button id={`repair-forward-${x.service}`} variant="secondary" isDisabled={!free} onClick={() => { void change({ do: 'forward', service: x.service }, t('repair.done.back')); }}>{t('repair.forward.go', { version: x.kept! })}</Button>
                    </StackItem>
                  ))}
                </Stack>
              </CardBody>
            </Card>
          )}
          {ssh && !state.registry && (
            <Card id="repair-ssh">
              <CardTitle>{t('repair.ssh')}</CardTitle>
              <CardBody>
                {!state.sshd ? <Content component="p">{t('repair.ssh.none')}</Content> : (
                  <Stack hasGutter>
                    <Content component="p">{t('repair.ssh.text')}</Content>
                    <Form onSubmit={(e) => e.preventDefault()}>
                      <FormGroup label={t('repair.ssh.label')} fieldId="repair-key">
                        <TextArea id="repair-key" value={key} rows={3} resizeOrientation="vertical" validated={key.trim() && !good ? 'error' : 'default'} onChange={(_e, v) => setKey(v)} />
                        {key.trim() && !good && <FormHelperText><HelperText><HelperTextItem variant="error">{t('repair.ssh.bad')}</HelperTextItem></HelperText></FormHelperText>}
                      </FormGroup>
                    </Form>
                    <ActionList><ActionListGroup>
                      {button('repair-key-pick', t('repair.ssh.pick'), () => { void pickKey(); })}
                      {button('repair-key-in', t('repair.ssh.in'), () => { void change({ do: 'key-in', key: good! }, t('repair.done.ssh.in')); }, 'secondary', !good || !free)}
                      {button('repair-key-out', t('repair.ssh.out'), () => { void change({ do: 'key-out', key: good! }, t('repair.done.ssh.out')); }, 'secondary', !good || !free)}
                    </ActionListGroup></ActionList>
                  </Stack>
                )}
              </CardBody>
            </Card>
          )}
          <Content component="p" className="muted">{t('repair.undo.text')}</Content>
          <ActionList><ActionListGroup>
            {button('repair-end', t('repair.end'), () => { void end(); }, 'primary')}
            {undo && button('repair-undo', t('repair.undo'), () => { void change({ do: 'undo' }, t('repair.done.undo')); })}
            {button('repair-undo-file', t('repair.undo.file'), () => { void undoFile(); }, 'link')}
          </ActionListGroup></ActionList>
        </>
      )}
      {!busy && note && !note.ok && (
        <ActionList><ActionListGroup>
          <ActionListItem><ReportLink id="repair-report" facts={() => ({ board, mode: 'repair', task: t('repair.title'), error: note.title, detail: [...note.lines, note.detail ?? ''].join(' '), log })}>{t('report.open')}</ReportLink></ActionListItem>
        </ActionListGroup></ActionList>
      )}
      <Leaving>{ask && (
        <Modal isOpen variant="small" onClose={() => setAsk(null)} aria-labelledby="repair-ask-title" aria-describedby="repair-ask-text">
          <ModalHeader title={`${t('repair.turn.off')}: ${name(ask)}`} labelId="repair-ask-title" />
          <ModalBody id="repair-ask-text"><p>{t(`repair.off.${ask.id}`)}</p><p>{t('repair.off.back')}</p></ModalBody>
          <ModalFooter>
            <Button id="repair-ask-no" variant="link" onClick={() => setAsk(null)}>{t('cancel')}</Button>
            <Button id="repair-ask-go" variant="primary" onClick={() => { const x = ask; setAsk(null); void change({ do: 'driver', service: x.service, on: false }, t('repair.done.off', { driver: name(x) })); }}>{t('repair.turn.off')}</Button>
          </ModalFooter>
        </Modal>
      )}</Leaving>
    </Stack>
  );
}
