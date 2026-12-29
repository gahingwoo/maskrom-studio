// The Maskrom Studio page: the wizard over the one job (use-job.ts), the job
// while it runs (use-run.ts) in place of the wizard, and what stands around
// both: the bar, settings, updates, the assistant. The steps are in steps/,
// what they decide in src/job.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, AlertActionCloseButton, AlertActionLink, Button, Modal, ModalBody, ModalFooter, ModalHeader, PageSection } from '@patternfly/react-core';
import { facts, here, offWords, question } from '../job';
import { feature, shown } from '../shared/features';
import type { BoardId, WoaBoard } from '../woa/boards';
import { useAssistant } from './assistant';
import { dialogOpen } from './assistant-guide';
import { assistantHost } from './assistant-host';
import { api, Shell, type UiMode } from './common';
import { ConfirmWindow } from './confirm';
import { ExternalLink } from './external';
import { AssistantPageContext, RepairPageContext, SerialPageContext } from './help';
import { useI18n } from './i18n';
import { offerNews } from '../shared/update';
import { Leaving, useEnterView } from './motion';
import { PartitionsView } from './partitions-view';
import { RepairView } from './repair-view';
import { SerialBar, SerialPage, useSerial } from './serial-page';
import { SettingsPage, type SettingsTab } from './settings-page';
import { confirmFacts } from './steps/confirm';
import { JobWizard } from './steps/pages';
import { ProgressStep } from './steps/progress';
import { applyTheme, readTheme, type Theme } from './theme';
import { useUpdates, versionWords } from './updates';
import { NO_TOOL, runNow, TaskPill, toolNow, updateNow, type TaskNow, type ToolNow } from './task-pill';
import { JobContext, useJob, type JobView } from './use-job';
import { useRun } from './use-run';

export function App() {
  const { t, lang } = useI18n();
  const [theme, setThemeState] = useState<Theme>(readTheme());
  const updates = useUpdates(), { offer } = updates;
  const [dismissed, setDismissed] = useState<string | null>(() => { try { return localStorage.getItem('updateDismissed'); } catch { return null; } });
  /** A page of its own is in front, a tab of Settings or the boot log; the steps or the run stay behind it as they are. */
  const [front, setFront] = useState<SettingsTab | 'serial' | null>(null);
  const serial = useSerial();
  /** The Partitions page, for the board that was chosen when it was opened. */
  const [tools, setTools] = useState<{ board: WoaBoard; mode: UiMode } | null>(null);
  /** What that page or "Repair Windows" does now. */
  const [tool, setTool] = useState<ToolNow>(NO_TOOL);
  /** "Repair Windows on the board", from the Help menu. */
  const [repair, setRepair] = useState<{ board: BoardId | null; ssh: boolean } | null>(null);
  /** The run, or one of those two pages, goes on out of sight while the steps are shown. */
  const [out, setOut] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  /** Where the wizard opens; a new key opens it anew there. */
  const [at, setAt] = useState({ page: 1, key: 0 });
  const [page, setPage] = useState(1);
  const openAt = (n: number) => { setAt((x) => ({ page: n, key: x.key + 1 })); setPage(n); };

  // The steps can be used while a run goes on. The run, its page and the question before its write keep the choices it
  // was started with; `held` is there as long as the run is.
  const runs = useRef(false);
  const [running_, setRunning] = useState(false);
  const live = useJob(running_, runs);
  const held = useRef<Pick<JobView, 'c' | 'w' | 'j' | 'upgrade'> | null>(null);
  const J: JobView = held.current ? { ...live, ...held.current } : live;
  const assistantRef = useRef<ReturnType<typeof useAssistant> | null>(null);
  const R = useRun(J, () => { setTool(NO_TOOL); setTools({ board: J.j.facts.board!, mode: J.c.mode }); }, () => assistantRef.current?.makeWay() ?? Promise.resolve());
  const { c, w, j, say } = J, { run } = R;
  if (run && !held.current) held.current = { c: live.c, w: live.w, j: live.j, upgrade: live.upgrade };
  /** The same run once more: it keeps what it was started with. */
  const again_ = useRef(false);
  if (run) again_.current = false; else if (!again_.current) held.current = null;
  // Drawn once more at once: what starts a job must not be made from the choices of the run that is gone.
  const [, draw] = useState(0);
  useLayoutEffect(() => { draw((n) => n + 1); }, [!!run]);
  runs.current = !!run && !run.result;
  useEffect(() => { setRunning(!!run && !run.result); }, [run]);
  const running = R.running || tool.busy;
  /** What has the window's middle besides the steps. */
  const work = repair && !run ? 'repair' as const : tools && !run ? 'tools' as const : run ? 'run' as const : null;
  useEffect(() => { if (!work) { setOut(false); setTool(NO_TOOL); } }, [work]);

  // While a write runs, closing the window asks first (main.ts), in the page's language.
  useEffect(() => { api.setBusy?.(running ? { title: t('stop.title'), text: t('stop.close'), stay: t('stop.stay'), leave: t('stop.leave') } : null); }, [running, t]);

  /** After a failure the wizard opens where the run was started, with every choice kept. */
  const leave = (again = false) => {
    const { driveAgain } = R;
    setOut(false);
    // Another board or job was chosen meanwhile: its steps are not this run's.
    const other = live.c.board !== c.board || live.c.task !== c.task;
    again_.current = again;
    openAt(other ? 1 : driveAgain ? j.pages.findIndex((p) => p.steps.includes('storage')) + 1 : run?.result && !run.result.ok ? j.pages.length : 1);
    R.close();
    if (driveAgain) { J.drives.refresh(); return; }
    // Try again: as pressing Start once more; what is erased was confirmed on that page.
    if (again) void R.start();
  };
  const setMode = async (mode: UiMode) => {
    if (mode === 'simple') {
      const st = await api.getSettings();
      // Simple mode always uses the Stable firmware and WinPE.
      if (st.firmwareChannel !== 'stable') { await api.setSettings({ firmwareChannel: 'stable' }); live.upgrade.drop(); void live.lists.load(true); }
    }
    await api.setSettings({ uiMode: mode });
    live.setMode(mode);
    openAt(1);
  };

  // The question before a write, now that the board was read (the window) or before it (the last page).
  const asked = run?.confirm ? question(c, w, facts(c, w), run.confirm, run.audit ?? null) : j.question;
  const said = asked ? confirmFacts(asked, say, t, run?.confirm ? run.audit ?? null : null, run?.confirm ? run.backup ?? null : null) : null;
  const assistant = useAssistant(assistantHost({ J, R, t, facts: said, tools: !!(tools || repair), page, goTo: (n) => { setFront(null); openAt(n); }, leave: () => leave(), toSimple: () => { void setMode('simple'); } }));
  assistantRef.current = assistant;

  // These pages open from the bar, the Help menu, the question marks and the notices at the top. What had the focus gets it back.
  const cameFrom = useRef<Element | null>(null);
  const openPage = (p: SettingsTab | 'serial') => { if (!front) cameFrom.current = document.activeElement; setFront(p); };
  const openAssistantPage = () => openPage('ai');
  const openSerialPage = () => openPage('serial');
  const closeFront = () => { setFront(null); setTimeout(() => { const el = cameFrom.current; if (el instanceof HTMLElement && el.isConnected) el.focus(); }, 0); };
  // What needs the person comes back to the front: a question before a write, a code to compare, the board, a job that begins.
  const hasRun = !!run;
  useEffect(() => { if (hasRun) { setFront(null); setOut(false); } }, [hasRun]);

  // --- the work out of sight, and the way back to it ---------------------------------
  const inSight = !!work && !out && !front, onUpdates = front === 'updates' || front === 'about';
  /** The ends the person has seen: they are news no longer. */
  const seen = useRef(new Set<object>());
  if (inSight && run?.result) seen.current.add(run.result);
  if (inSight && tool.ended) seen.current.add(tool.ended);
  if (onUpdates && updates.result) seen.current.add(updates.result);
  const toWork = () => { setFront(null); setOut(false); };
  const news = (x: object | null | undefined) => !!x && !seen.current.has(x);
  const tasks: TaskNow[] = [
    ...(work === 'run' && !inSight && (!run!.result || news(run!.result) || out) ? [runNow(run!, c.task, t, toWork, !!j.facts.localImage)] : []),
    ...((work === 'tools' || work === 'repair') && !inSight && (tool.busy || tool.open || news(tool.ended) || out) ? [toolNow(tool, t(work === 'tools' ? 'parts.title' : 'repair.title'), t, toWork)] : []),
    ...(!onUpdates && (updates.busy || news(updates.result)) ? [updateNow(updates, t, () => openPage('updates'))] : []),
  ];
  /** One thing at a time writes to a board or a drive, and the app is not replaced under it. */
  const wait = work ? t(work === 'run' && run!.result ? 'wait.result' : 'wait.run') : updates.busy ? t('wait.update') : null;
  /** The first step, with every choice; what runs goes on, and what is only open and has nothing to keep is closed. */
  const goHome = () => {
    if (dialogOpen()) return;
    setFront(null);
    if (!work || out) { if (page !== 1) openAt(1); return; }
    const over = work === 'run' ? !!run!.result && seen.current.has(run!.result) : !tool.busy && !tool.open && !news(tool.ended);
    if (over && work === 'run') { const { driveAgain } = R; R.close(); if (driveAgain) live.drives.refresh(); }
    if (over && work === 'tools') setTools(null);
    if (over && work === 'repair') setRepair(null);
    setOut(!over);
    openAt(1);
  };

  const mode = live.ready ? live.c.mode : null;
  const mayRepair = feature('repair-windows', null, here(live.w));
  const openRepair = work || updates.busy || !shown(mayRepair) ? null : () => { setTool(NO_TOOL); setRepair({ board: j.facts.board?.id ?? null, ssh: c.mode === 'advanced' }); };
  useEnterView(front ? (front === 'serial' ? front : 'settings') : work && !out ? (run?.result ? 'ended' : work) : `steps ${mode} ${at.key}`);
  return (
    <AssistantPageContext.Provider value={api.ai ? openAssistantPage : null}>
      <SerialPageContext.Provider value={serial ? openSerialPage : null}>
      <RepairPageContext.Provider value={openRepair}>
      <JobContext.Provider value={{ ...live, setMode: (m) => { void setMode(m); } }}>
        <Shell onSettings={() => { if (!front || front === 'serial') openPage('general'); }} onHome={goHome} middle={<TaskPill tasks={tasks} />} mode={work || front ? null : mode} onMode={(m) => { void setMode(m); }} onAbout={() => openPage('about')}
          onRepair={front ? null : openRepair}>
          {assistant.element}
          {serial && <SerialBar serial={serial} here={front === 'serial'} onShow={openSerialPage} />}
          <Leaving>{run?.confirm && !run.result && inSight && said && !assistant.asks && <ConfirmWindow key={lang} facts={said} onGo={() => { void R.answer(true); }} onStop={() => { void R.answer(false); }} />}</Leaving>
          {front === 'serial' && serial && (
            <PageSection isFilled hasBodyWrapper={false} aria-label={t('serial.title')} className="serial-section">
              <SerialPage serial={serial} onBack={closeFront} />
            </PageSection>
          )}
          {front && front !== 'serial' && (
            <SettingsPage tab={front} onTab={setFront} onBack={closeFront} theme={theme} setTheme={(x) => { setThemeState(x); applyTheme(x); }}
              mode={work ? null : mode} onMode={(m) => { void setMode(m); }} writing={running} updates={updates} releases={live.w.releases} lists={live.lists}
              onFirmwareChannel={() => { live.upgrade.drop(); void live.lists.load(true); }} onSimple={work ? null : () => { void setMode('simple'); }} onCheckWrites={live.j.facts.maySkip ? live.setCheckWrites : null} />
          )}
          {/* Behind such a page everything stays mounted: the step, every choice, a job and its log. */}
          <div className={front ? 'page-away' : 'page-here'} aria-hidden={!!front || undefined}>
            {(!work || out) && offer && !updates.busy && dismissed !== offer.version && (
              <PageSection aria-label={t('settings.updates')} className="update-notice">
                <Alert isInline variant="info" title={t('update.available', { version: versionWords(offer) })}
                  actionClose={<AlertActionCloseButton onClose={() => { setDismissed(offer.version); try { localStorage.setItem('updateDismissed', offer.version); } catch { /* none */ } }} />}
                  actionLinks={<><AlertActionLink onClick={() => openPage('updates')}>{t('settings.update')}</AlertActionLink><ExternalLink href={offer.url}>{t('update.notes')}</ExternalLink></>}>
                  {offerNews(offer, lang).notes}
                </Alert>
              </PageSection>
            )}
            {/* A run and these pages stay as they are while the steps are in front of them. */}
            {work && (
              <div className={out ? 'page-away' : 'page-here'} aria-hidden={out || undefined}>
                <PageSection key={work} isFilled isWidthLimited isCenterAligned aria-label={work === 'run' ? run!.title : t(work === 'tools' ? 'parts.title' : 'repair.title')}>
                  {work === 'repair' && <RepairView off={mayRepair.state === 'closed' ? offWords('repair-windows', null, mayRepair, here(live.w), null) : null} mayUpdate={(b) => feature('repair-update-drivers', b, here(live.w)).state === 'open'} board={repair!.board} ssh={repair!.ssh} version={api.version} onNow={setTool} onClose={() => setRepair(null)} />}
                  {work === 'tools' && <PartitionsView board={tools!.board} mode={tools!.mode} onNow={setTool} onClose={() => { setTools(null); openAt(live.j.pages.length); }} />}
                  {work === 'run' && <JobContext.Provider value={J}><ProgressStep R={R} onStop={() => setStopAsk(true)} onLeave={leave} /></JobContext.Provider>}
                </PageSection>
              </div>
            )}
            {(!work || out) && (
              <PageSection type="wizard" isFilled hasBodyWrapper={false} aria-label={t('app.name')}>
                {mode && <JobWizard key={`${mode}${at.key}`} startAt={at.page} wait={wait} onPage={setPage} onStart={() => { if (!wait) void R.start(); }} />}
              </PageSection>
            )}
          </div>
          <Modal isOpen={stopAsk && !!run && !run.result} onClose={() => setStopAsk(false)} variant="small" aria-labelledby="stop-title">
            <ModalHeader title={t('stop.title')} labelId="stop-title" />
            <ModalBody>{t('stop.text')}</ModalBody>
            <ModalFooter>
              <Button variant="link" onClick={() => setStopAsk(false)}>{t('stop.stay')}</Button>
              <Button variant="danger" onClick={() => { setStopAsk(false); R.cancel(); }}>{t('stop.go')}</Button>
            </ModalFooter>
          </Modal>
        </Shell>
      </JobContext.Provider>
      </RepairPageContext.Provider>
      </SerialPageContext.Provider>
    </AssistantPageContext.Provider>
  );
}
