// The Maskrom Studio page: the wizard over the one job (use-job.ts), the job
// while it runs (use-run.ts) in place of the wizard, and what stands around
// both: the bar, settings, updates, the assistant. The steps are in steps/,
// what they decide in src/job.
import { useEffect, useRef, useState } from 'react';
import { Alert, AlertActionCloseButton, AlertActionLink, Button, Modal, ModalBody, ModalFooter, ModalHeader, PageSection } from '@patternfly/react-core';
import { facts, question } from '../job';
import { useAssistant } from './assistant';
import { assistantHost } from './assistant-host';
import { api, Shell, type UiMode } from './common';
import { ConfirmWindow } from './confirm';
import { AssistantPageContext, SerialPageContext } from './help';
import { useI18n } from './i18n';
import { PartitionsView } from './partitions-view';
import { RepairView } from './repair-view';
import { SerialBar, SerialPage, useSerial } from './serial-page';
import { SettingsPage, type SettingsTab } from './settings-page';
import { confirmFacts } from './steps/confirm';
import { JobWizard } from './steps/pages';
import { ProgressStep } from './steps/progress';
import { applyTheme, readTheme, type Theme } from './theme';
import { useUpdates, versionWords } from './updates';
import { JobContext, useJob } from './use-job';
import { useRun } from './use-run';

export function App() {
  const { t, lang } = useI18n();
  const [theme, setThemeState] = useState<Theme>(readTheme());
  const updates = useUpdates(), { offer } = updates;
  const [dismissed, setDismissed] = useState<string | null>(() => { try { return localStorage.getItem('updateDismissed'); } catch { return null; } });
  /** A page of its own is in front, a tab of Settings or the boot log; the steps or the run stay behind it as they are. */
  const [front, setFront] = useState<SettingsTab | 'serial' | null>(null);
  const serial = useSerial();
  const [tools, setTools] = useState(false);
  const [toolsBusy, setToolsBusy] = useState(false);
  /** "Repair Windows on the board", from the Help menu. */
  const [repair, setRepair] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  /** Where the wizard opens; a new key opens it anew there. */
  const [at, setAt] = useState({ page: 1, key: 0 });
  const [page, setPage] = useState(1);
  const openAt = (n: number) => { setAt((x) => ({ page: n, key: x.key + 1 })); setPage(n); };

  const away = useRef(false);
  const J = useJob(away.current);
  const assistantRef = useRef<ReturnType<typeof useAssistant> | null>(null);
  const R = useRun(J, () => setTools(true), () => assistantRef.current?.makeWay() ?? Promise.resolve());
  const { c, w, j, say } = J, { run } = R;
  away.current = !!run;
  const board = j.facts.board, running = R.running || toolsBusy;

  // While a write runs, closing the window asks first (main.ts), in the page's language.
  useEffect(() => { api.setBusy?.(running ? { title: t('stop.title'), text: t('stop.close'), stay: t('stop.stay'), leave: t('stop.leave') } : null); }, [running, t]);

  /** After a failure the wizard opens where the run was started, with every choice kept. */
  const leave = (again = false) => {
    const { driveAgain } = R;
    openAt(driveAgain ? j.pages.findIndex((p) => p.steps.includes('storage')) + 1 : run?.result && !run.result.ok ? j.pages.length : 1);
    R.close();
    if (driveAgain) { J.drives.refresh(); return; }
    // Try again: as pressing Start once more; what is erased was confirmed on that page.
    if (again) void R.start();
  };
  const setMode = async (mode: UiMode) => {
    if (mode === 'simple') {
      const st = await api.getSettings();
      // Simple mode always uses the Stable firmware and WinPE.
      if (st.firmwareChannel !== 'stable') { await api.setSettings({ firmwareChannel: 'stable' }); J.upgrade.drop(); void J.lists.load(true); }
    }
    await api.setSettings({ uiMode: mode });
    J.setMode(mode);
    openAt(1);
  };

  // The question before a write, now that the board was read (the window) or before it (the last page).
  const asked = run?.confirm ? question(c, w, facts(c, w), run.confirm, run.audit ?? null) : j.question;
  const said = asked ? confirmFacts(asked, say, t, run?.confirm ? run.audit ?? null : null, run?.confirm ? run.backup ?? null : null) : null;
  const assistant = useAssistant(assistantHost({ J, R, t, facts: said, tools: tools || repair, page, goTo: (n) => { setFront(null); openAt(n); }, leave: () => leave(), toSimple: () => { void setMode('simple'); } }));
  assistantRef.current = assistant;

  // These pages open from the bar, the Help menu, the question marks and the notices at the top. What had the focus gets it back.
  const cameFrom = useRef<Element | null>(null);
  const openPage = (p: SettingsTab | 'serial') => { if (!front) cameFrom.current = document.activeElement; setFront(p); };
  const openAssistantPage = () => openPage('ai');
  const openSerialPage = () => openPage('serial');
  const closeFront = () => { setFront(null); setTimeout(() => { const el = cameFrom.current; if (el instanceof HTMLElement && el.isConnected) el.focus(); }, 0); };
  // What needs the person comes back to the front: a question before a write, a code to compare, the board, a job that begins.
  const needsPerson = !!(run?.confirm || run?.usb?.code || run?.usb?.back || run?.settings), hasRun = !!run;
  useEffect(() => { if (needsPerson) setFront(null); }, [needsPerson]);
  useEffect(() => { if (hasRun) setFront(null); }, [hasRun]);

  const mode = J.ready ? c.mode : null;
  return (
    <AssistantPageContext.Provider value={api.ai ? openAssistantPage : null}>
      <SerialPageContext.Provider value={serial ? openSerialPage : null}>
      <JobContext.Provider value={{ ...J, setMode: (m) => { void setMode(m); } }}>
        <Shell onSettings={() => { if (!front || front === 'serial') openPage('general'); }} mode={run || tools || repair || front ? null : mode} onMode={(m) => { void setMode(m); }} onAbout={() => openPage('about')}
          onRepair={run || tools || repair || front ? null : () => setRepair(true)}>
          {assistant.element}
          {serial && <SerialBar serial={serial} here={front === 'serial'} onShow={openSerialPage} />}
          {run?.confirm && !run.result && said && !assistant.asks && <ConfirmWindow key={lang} facts={said} onGo={() => { void R.answer(true); }} onStop={() => { void R.answer(false); }} />}
          {front === 'serial' && serial && (
            <PageSection isFilled hasBodyWrapper={false} aria-label={t('serial.title')} className="serial-section">
              <SerialPage serial={serial} onBack={closeFront} />
            </PageSection>
          )}
          {front && front !== 'serial' && (
            <SettingsPage tab={front} onTab={setFront} onBack={closeFront} theme={theme} setTheme={(x) => { setThemeState(x); applyTheme(x); }}
              mode={tools ? null : mode} onMode={(m) => { void setMode(m); }} writing={running} updates={updates} releases={J.w.releases} lists={J.lists}
              onFirmwareChannel={() => { J.upgrade.drop(); void J.lists.load(true); }} onSimple={run || tools || repair ? null : () => { void setMode('simple'); }} />
          )}
          {/* Behind such a page everything stays mounted: the step, every choice, a job and its log. */}
          <div className={front ? 'page-away' : 'page-here'} aria-hidden={!!front || undefined}>
            {!run && !tools && !repair && offer && dismissed !== offer.version && (
              <PageSection aria-label={t('settings.updates')} className="update-notice">
                <Alert isInline variant="info" title={t('update.available', { version: versionWords(offer) })}
                  actionClose={<AlertActionCloseButton onClose={() => { setDismissed(offer.version); try { localStorage.setItem('updateDismissed', offer.version); } catch { /* none */ } }} />}
                  actionLinks={<><AlertActionLink onClick={() => openPage('updates')}>{t('settings.update')}</AlertActionLink><AlertActionLink component="a" href={offer.url} target="_blank">{t('update.notes')}</AlertActionLink></>}>
                  {offer.notes}
                </Alert>
              </PageSection>
            )}
            {repair && !run ? (
              <PageSection isFilled isWidthLimited isCenterAligned aria-label={t('repair.title')}>
                <RepairView board={board?.id ?? null} ssh={c.mode === 'advanced'} version={api.version} onBusy={setToolsBusy} onClose={() => setRepair(false)} />
              </PageSection>
            ) : tools && board && !run ? (
              <PageSection isFilled isWidthLimited isCenterAligned aria-label={t('parts.title')}>
                <PartitionsView board={board} mode={c.mode} onBusy={setToolsBusy} onClose={() => { setTools(false); openAt(j.pages.length); }} />
              </PageSection>
            ) : run ? (
              <PageSection isFilled isWidthLimited isCenterAligned aria-label={run.title}><ProgressStep R={R} onStop={() => setStopAsk(true)} onLeave={leave} /></PageSection>
            ) : (
              <PageSection type="wizard" isFilled hasBodyWrapper={false} aria-label={t('app.name')}>
                {mode && <JobWizard key={`${mode}${at.key}`} startAt={at.page} onPage={setPage} onStart={() => { void R.start(); }} />}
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
      </SerialPageContext.Provider>
    </AssistantPageContext.Provider>
  );
}
