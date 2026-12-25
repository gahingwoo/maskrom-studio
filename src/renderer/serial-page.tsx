// The boot log: the page, the line on every page while a port is open, and the questions a program can lead to (open
// a port, read the log, send to the board, this very line). The port is opened and closed here, by the person's
// click, and nowhere else (main/serial.ts, docs/dev/serial-log.md).
import { SerialInput, SendQuestions, SentLine } from './serial-send';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, AlertActionLink, Button, Checkbox, Content, Flex, FlexItem, Form, FormGroup, FormSelect, FormSelectOption, PageSection, SearchInput, Title } from '@patternfly/react-core';
import { DEFAULT_SPEED, QUIET_MS, SPEEDS, type Line, type Lines, type Port, type SerialState } from '../shared/serial';
import { api, CopyBlock } from './common';
import { useArmed } from './confirm';
import { useI18n } from './i18n';
import { PageHead } from './page-head';
import { between, sentences } from '../shared/i18n';

/** The page shows so many lines at once; the search goes through all of them, and "Save" has them all. */
const SHOWN = 1000;
const BLOCK = 100;

/** The lines, outside React: they come many times a second. */
class LogStore {
  lines: Line[] = [];
  tail = '';
  stage: Lines['stage'] | null = null;
  heard: number | null = null;
  asks: Lines['asks'] = null;
  asksAfter: string | null = null;
  dropped = false;
  version = 0;
  private readonly subs = new Set<() => void>();
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  take = (l: Lines) => {
    const last = this.lines.at(-1)?.n ?? 0;
    const added = l.lines.filter((x) => x.n > last);
    const old = this.lines.length && this.lines[0].n < l.first ? this.lines.findIndex((x) => x.n >= l.first) : 0;
    const kept = old < 0 ? [] : old ? this.lines.slice(old) : this.lines;
    // Emptied by "Clear", or the oldest lines gone.
    this.dropped = l.first > 1 && kept.length > 0 && (this.dropped || old > 0);
    this.lines = added.length || kept !== this.lines ? [...kept, ...added] : this.lines;
    this.tail = l.tail;
    this.stage = l.stage;
    this.heard = l.heard;
    this.asks = l.asks;
    this.asksAfter = l.asksAfter;
    this.version++;
    for (const f of this.subs) f();
  };
}

export interface Serial { state: SerialState; log: LogStore }
const NONE: SerialState = { open: null, problem: null, request: null, readAsk: null, readers: [], sendAsk: null, sender: null, lineAsk: null };

/** Null where the app has no boot log. */
export function useSerial(): Serial | null {
  const [state, setState] = useState<SerialState>(NONE);
  const [log] = useState(() => new LogStore());
  useEffect(() => {
    const s = api.serial;
    if (!s) return undefined;
    const offs = [s.onState(setState), s.onLines(log.take)];
    s.get().then((x) => { setState(x.state); log.take(x.log); }).catch(() => {});
    return () => offs.forEach((f) => f());
  }, [log]);
  return api.serial ? { state, log } : null;
}

const trusted = (f: () => void) => (e: React.MouseEvent) => { if (e.nativeEvent.isTrusted) f(); };
const base = (path: string) => path.replace(/^\/dev\//, '');
/** Its name first; the system's word for it tells two of the same kind apart. */
const portName = (p: Port) => (p.name === base(p.path) ? p.name : `${p.name} (${base(p.path)})`);

/** On every page: a program's question, and that a port is open, for whom, with the button that closes it. */
export function SerialBar({ serial: { state }, here, onShow }: { serial: Serial; here: boolean; onShow: () => void }) {
  const { t } = useI18n();
  const o = state.open;
  const names = state.readers.filter((r) => r.allowed).map((r) => `"${r.name}"`).join(', ');
  return (
    <>
      {state.request && !o && <Ask key={`o${state.request.key}`} id="serial-ask" title={t('serial.ask.title', { name: state.request.name })} text={t('serial.ask.text')}
        yes={here ? null : { label: t('serial.ask.go'), act: onShow }} no={{ label: t('serial.ask.no'), act: () => { void api.serial!.refuse(state.request!.key); } }} />}
      {state.readAsk && <Ask key={`r${state.readAsk.key}`} id="serial-read" title={t('serial.read.title', { name: state.readAsk.name })} text={t(state.readAsk.cli ? 'serial.read.text.cli' : 'serial.read.text')}
        yes={{ label: t('serial.read.yes'), act: () => { void api.serial!.allowRead(state.readAsk!.key, true); } }} no={{ label: t('serial.read.no'), act: () => { void api.serial!.allowRead(state.readAsk!.key, false); } }} />}
      <SendQuestions state={state} />
      {o && o.status !== 'opening' && (
        <PageSection aria-label={t('serial.title')} className="serial-bar" id="serial-bar" hasBodyWrapper={false}>
          <Flex columnGap={{ default: 'columnGapMd' }} rowGap={{ default: 'rowGapXs' }}>
            <FlexItem grow={{ default: 'grow' }} role="status">
              {[t(o.status === 'open' ? 'serial.bar.open' : 'serial.bar.waiting', { port: portName(o.port) }), o.askedBy === null ? t('serial.bar.you') : t('serial.bar.asked', { name: o.askedBy }),
                names ? t('serial.bar.reads', { names }) : t('serial.bar.nobody'), ...(state.sender ? [t(state.sender.free ? 'serial.bar.sends.free' : 'serial.bar.sends', { name: state.sender.name })] : [])].reduce(sentences)}
            </FlexItem>
            {state.sender && <FlexItem><Button id="serial-stop" variant="danger" size="sm" onClick={trusted(() => { void api.serial!.stopSend(); })}>{t('serial.send.stop')}</Button></FlexItem>}
            {!here && <FlexItem><Button id="serial-bar-show" variant="link" isInline onClick={onShow}>{t('serial.bar.show')}</Button></FlexItem>}
            <FlexItem><Button id="serial-bar-close" variant="link" isInline onClick={trusted(() => { void api.serial!.close(); })}>{t('serial.close')}</Button></FlexItem>
          </Flex>
        </PageSection>
      )}
    </>
  );
}

function Ask({ id, title, text, yes, no }: { id: string; title: string; text: string; yes: { label: string; act: () => void } | null; no: { label: string; act: () => void } }) {
  // Not under a click that was meant for something else.
  const armed = useArmed(1000);
  return (
    <PageSection aria-label={title} className="update-notice" id={id}>
      <Alert isInline isLiveRegion variant="warning" title={title}
        actionLinks={<><Button id={`${id}-no`} variant="secondary" size="sm" onClick={trusted(no.act)}>{no.label}</Button>
          {yes && <Button id={`${id}-yes`} variant="primary" size="sm" isDisabled={!armed} onClick={trusted(yes.act)}>{yes.label}</Button>}</>}>
        {text}
      </Alert>
    </PageSection>
  );
}

/** A hundred lines, drawn again only when they changed. */
const Block = memo(function Block({ lines, find, words }: { lines: Line[]; find: string; words: (m: NonNullable<Line['mark']>) => string }) {
  const out: React.ReactNode[] = [];
  let text: string[] = [];
  const put = () => { if (text.length) out.push(<Marked key={`t${out.length}`} text={`${text.join('\n')}\n`} find={find} />); text = []; };
  for (const l of lines) {
    if (l.mark === 'sent') { put(); out.push(<SentLine key={l.n} line={l} />); } else if (l.mark) { put(); out.push(<span key={l.n} className="serial-mark">{`${new Date(l.at).toLocaleTimeString()}  ${words(l.mark)}\n`}</span>); } else text.push(l.text);
  }
  put();
  return <>{out}</>;
}, (a, b) => a.find === b.find && a.words === b.words && a.lines.length === b.lines.length && a.lines[0]?.n === b.lines[0]?.n && a.lines.at(-1)?.n === b.lines.at(-1)?.n);

function Marked({ text, find }: { text: string; find: string }) {
  if (!find) return <>{text}</>;
  const out: React.ReactNode[] = [];
  const low = text.toLowerCase();
  let at = 0;
  for (let i = low.indexOf(find); i >= 0; i = low.indexOf(find, at)) {
    out.push(text.slice(at, i), <mark key={i}>{text.slice(i, i + find.length)}</mark>);
    at = i + find.length;
  }
  return <>{out}{text.slice(at)}</>;
}

export function SerialPage({ serial, onBack }: { serial: Serial; onBack: () => void }) {
  const { t, lang } = useI18n();
  const { state, log } = serial;
  useSyncExternalStore(log.subscribe, () => log.version);
  const [ports, setPorts] = useState<Port[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [speed, setSpeed] = useState<number>(DEFAULT_SPEED);
  const [dtr, setDtr] = useState(false);
  const [opening, setOpening] = useState(false);
  const [typed, setTyped] = useState('');
  const [paused, setPaused] = useState<{ lines: Line[]; tail: string } | null>(null);
  const [saved, setSaved] = useState<{ path: string } | { error: string } | null>(null);
  const [atEnd, setAtEnd] = useState(true);
  const box = useRef<HTMLPreElement | null>(null);

  const o = state.open;
  const closed = !o;
  useEffect(() => {
    if (!closed) return undefined;
    let live = true;
    const look = () => { api.serial!.ports().then((p) => { if (live) setPorts(p); }, () => { if (live) setPorts([]); }); };
    look();
    const id = setInterval(look, 3000);
    return () => { live = false; clearInterval(id); };
  }, [closed]);
  // What the program named, once for each request; the person can choose another.
  const wanted = state.request;
  const led = useRef('');
  useEffect(() => {
    const id = wanted ? `${wanted.key}|${wanted.port?.id ?? ''}|${wanted.speed ?? ''}` : '';
    if (led.current === id) return;
    led.current = id;
    if (wanted?.port) setChosen(wanted.port.id);
    if (wanted?.speed) setSpeed(wanted.speed);
  }, [wanted]);
  // One port is no choice; of several, the person says which.
  const port = ports?.find((p) => p.id === chosen) ?? (ports?.length === 1 ? ports[0] : null);
  // Said before anything is opened: another program's port is never taken, nor its speed changed.
  const used = o ? undefined : port?.usedBy, likely = !o && !used && port?.use === 'likely';
  const bad = (used || likely) && state.problem && ['busy', 'likely'].includes(state.problem.code) ? null : state.problem;

  const find = typed.trim().toLowerCase();
  const words = useCallback((m: NonNullable<Line['mark']>) => t(`serial.mark.${m}`), [t]);
  const source = paused ?? log;
  const version = paused ? 0 : log.version;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const match = useMemo(() => (find ? source.lines.filter((l) => !l.mark && l.text.toLowerCase().includes(find)) : source.lines), [source, version, find]);
  const shown = match.slice(-SHOWN);
  const blocks = new Map<number, Line[]>();
  for (const l of shown) { const k = Math.floor(l.n / BLOCK); const b = blocks.get(k); if (b) b.push(l); else blocks.set(k, [l]); }
  const missed = paused ? (log.lines.at(-1)?.n ?? 0) - (paused.lines.at(-1)?.n ?? 0) : 0;
  useEffect(() => { if (atEnd && !paused && box.current) box.current.scrollTop = box.current.scrollHeight; });
  const toEnd = () => { setPaused(null); setAtEnd(true); };

  // The stage cannot know the time: "if nothing more comes" is answered here.
  const [, tick] = useState(0);
  useEffect(() => { if (o?.status !== 'open') return undefined; const id = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(id); }, [o?.status]);
  const quiet = o?.status === 'open' && log.heard !== null ? Date.now() - log.heard : 0;
  const stage = log.lines.length || log.tail || o?.status === 'open' ? log.stage : null;
  const [where, hint] = stage ? (lang === 'en' ? [stage.text_en, stage.hint_en] : [stage.text_zh, stage.hint_zh]) : [];
  const empty = !source.lines.some((l) => !l.mark) && !source.tail;
  const open = (anyway: boolean) => { if (!port) return; setSaved(null); setOpening(true); toEnd(); api.serial!.open(port.id, speed, dtr, anyway).finally(() => setOpening(false)); };
  return (
    <div className="serial-page" id="serial-page">
      <PageHead id="serial-back" title={t('serial.title')} lead={t('serial.lead')} onBack={onBack} />
      <Form isHorizontal={false} onSubmit={(e) => e.preventDefault()}>
        <Flex alignItems={{ default: 'alignItemsFlexEnd' }} columnGap={{ default: 'columnGapMd' }} rowGap={{ default: 'rowGapSm' }}>
          <FlexItem className="serial-port">
            <FormGroup label={t('serial.port')} fieldId="serial-port">
              <FormSelect id="serial-port" value={o ? o.port.id : port?.id ?? ''} isDisabled={!!o || !ports?.length} onChange={(_e, v) => setChosen(v)}>
                {o ? <FormSelectOption value={o.port.id} label={portName(o.port)} /> : [
                  ...(!port ? [<FormSelectOption key="" value="" isPlaceholder label={t(!ports ? 'serial.port.looking' : ports.length ? 'serial.port.choose' : 'serial.port.none')} />] : []),
                  ...(ports ?? []).map((p) => <FormSelectOption key={p.id} value={p.id} label={p.usedBy ? t('serial.port.used', { port: portName(p), name: p.usedBy }) : p.use === 'likely' ? t('serial.port.likely', { port: portName(p) }) : portName(p)} />)]}
              </FormSelect>
            </FormGroup>
          </FlexItem>
          <FlexItem>
            <FormGroup label={t('serial.speed')} fieldId="serial-speed">
              <FormSelect id="serial-speed" value={o ? o.speed : speed} isDisabled={!!o} onChange={(_e, v) => setSpeed(Number(v))}>
                {[...new Set([...SPEEDS, o ? o.speed : speed])].map((s) => <FormSelectOption key={s} value={s} label={s === DEFAULT_SPEED ? t('serial.speed.usual', { speed: s }) : String(s)} />)}
              </FormSelect>
            </FormGroup>
          </FlexItem>
          <FlexItem>
            {o && o.status !== 'opening' ? <Button id="serial-close" variant="secondary" onClick={trusted(() => { void api.serial!.close(); })}>{t('serial.close')}</Button>
              : <Button id="serial-open" variant="primary" isDisabled={!port || !!used || opening} isLoading={opening} onClick={trusted(() => open(likely))}>{t(opening ? 'serial.opening' : likely ? 'serial.open.anyway' : 'serial.open')}</Button>}
          </FlexItem>
        </Flex>
        {!o && api.platform === 'win32' && <Checkbox id="serial-dtr" label={t('serial.dtr')} isChecked={dtr} onChange={(_e, v) => setDtr(v)} />}
      </Form>
      {!o && ports && !ports.length && <Content component="p" id="serial-none">{t('serial.port.none.text')}</Content>}
      {(used || likely) && (
        <Alert isInline variant="warning" id="serial-used" title={used ? t('serial.used', { name: used }) : t('serial.bad.likely')}
          actionLinks={<AlertActionLink id="serial-again" onClick={trusted(() => open(false))}>{t('task.retry')}</AlertActionLink>}>
          <p>{t(used ? 'serial.used.text' : 'serial.bad.likely.text', { name: used ?? '' })}</p>
        </Alert>
      )}
      {!o && port?.use === 'unseen' && <Content component="p" className="muted" id="serial-unseen">{t('serial.unseen')}</Content>}
      {bad && o?.status !== 'open' && (
        <Alert isInline variant={o ? 'warning' : 'danger'} id="serial-problem" title={t(`serial.bad.${bad.code}`)}
          {...(bad.code === 'busy' && !o ? { actionLinks: <AlertActionLink id="serial-again" onClick={trusted(() => open(false))}>{t('task.retry')}</AlertActionLink> } : {})}>
          <p>{bad.code === 'busy' ? t(bad.holder ? 'serial.bad.busy.holder' : bad.modemManager ? 'serial.bad.busy.mm' : 'serial.bad.busy.text', { holder: bad.holder ?? '' }) : t(`serial.bad.${bad.code}.text`)}</p>
          {bad.code === 'denied' && api.platform === 'linux' && <CopyBlock text="sudo usermod -aG dialout $USER" />}
          {bad.detail && bad.code !== 'busy' && <p className="detail">{bad.detail}</p>}
        </Alert>
      )}
      {o?.status === 'waiting' && <Alert isInline isPlain variant="warning" id="serial-waiting" title={t('serial.waiting')} />}
      {stage && (
        <div id="serial-stage" className="selectable" role="status">
          {!['nothing', 'unsure', 'garbled'].includes(stage.stage) && <>{t('serial.stage')}{between(t('serial.stage'))}</>}<strong>{where}</strong>
          {quiet >= QUIET_MS && <>{between(where ?? '')}<span id="serial-quiet">{t('serial.quiet', { n: quiet < 120_000 ? `${Math.floor(quiet / 1000)} s` : `${Math.floor(quiet / 60_000)} min` })}</span></>}
          {hint && <div className="muted">{hint}</div>}
        </div>
      )}
      <Flex columnGap={{ default: 'columnGapMd' }} rowGap={{ default: 'rowGapSm' }} alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem className="serial-search"><SearchInput id="serial-search" aria-label={t('serial.search')} placeholder={t('serial.search')} value={typed} onChange={(_e, v) => setTyped(v)} onClear={() => setTyped('')}
          {...(find ? { resultsCount: match.length } : {})} /></FlexItem>
        <FlexItem><Button id="serial-pause" variant="secondary" isDisabled={!paused && !log.lines.length} onClick={() => (paused ? toEnd() : setPaused({ lines: log.lines, tail: log.tail }))}>{t(paused ? 'serial.resume' : 'serial.pause')}</Button></FlexItem>
        <FlexItem><Button id="serial-save" variant="secondary" isDisabled={!log.lines.length} onClick={() => { api.serial!.save().then((r) => { if (r) setSaved(r); }, () => {}); }}>{t('serial.save')}</Button></FlexItem>
        <FlexItem><Button id="serial-clear" variant="secondary" isDisabled={!log.lines.length} onClick={() => { setPaused(null); setSaved(null); void api.serial!.clear(); }}>{t('serial.clear')}</Button></FlexItem>
        {!atEnd && !paused && <FlexItem><Button id="serial-end" variant="link" isInline onClick={toEnd}>{t('serial.bottom')}</Button></FlexItem>}
      </Flex>
      {saved && <Alert isInline variant={'path' in saved ? 'success' : 'danger'} id="serial-saved" className="selectable" title={'path' in saved ? t('serial.saved', { path: saved.path }) : t('serial.notSaved', { why: saved.error })}>{'path' in saved ? t('serial.saved.private') : null}</Alert>}
      {(paused || find || match.length > SHOWN || log.dropped) && (
        <div className="muted" id="serial-note">{[paused ? t('serial.paused', { n: missed }) : '', find ? t('serial.found', { n: match.length }) : '', match.length > SHOWN ? t('serial.older', { n: log.lines.length }) : '', log.dropped ? t('serial.dropped') : ''].reduce(sentences)}</div>
      )}
      <pre className="serial-log selectable" id="serial-log" ref={box} tabIndex={0} aria-label={t('serial.title')}
        onScroll={(e) => { const b = e.currentTarget; const end = b.scrollHeight - b.scrollTop - b.clientHeight < 24; if (end !== atEnd) setAtEnd(end); }}>
        {[...blocks].map(([k, l]) => <Block key={k} lines={l} find={find} words={words} />)}
        {!find && source.tail}
        {empty && <span className="serial-mark">{t(o?.status === 'open' ? 'serial.empty.open' : 'serial.empty')}</span>}
      </pre>
      {o?.status === 'open' && <SerialInput key={log.asks ?? ''} asks={log.asks} after={log.asksAfter} />}
      {state.readers.length > 0 && (
        <div id="serial-readers">
          <Title headingLevel="h3" size="md">{t('serial.readers')}</Title>
          {state.readers.map((r) => (
            <div key={r.key}>{t(r.allowed ? 'serial.readers.yes' : 'serial.readers.no', { name: r.name })}{between(t('serial.readers.yes'))}
              <Button variant="link" isInline onClick={trusted(() => { void api.serial!.allowRead(r.key, !r.allowed); })}>{t(r.allowed ? 'serial.readers.stop' : 'serial.read.yes')}</Button></div>
          ))}
        </div>
      )}
    </div>
  );
}
