// The Maskrom Studio page: the wizard over the one job (use-job.ts), the job
// while it runs (use-run.ts) in place of the wizard, and what stands around
// both: the bar, settings, updates, the assistant. The steps are in steps/,
// what they decide in src/job.
import { useEffect, useRef, useState } from 'react';
import { Alert, AlertActionCloseButton, AlertActionLink, Button, Modal, ModalBody, ModalFooter, ModalHeader, PageSection } from '@patternfly/react-core';
import { facts, question } from '../job';
import type { UpdateOffer } from '../shared/update';
import { useAssistant } from './assistant';
import { AssistantPage } from './assistant-page';
import { assistantHost } from './assistant-host';
import { AboutModal, api, SettingsModal, Shell, UpdateModal, type UiMode } from './common';
import { ConfirmWindow } from './confirm';
import { AssistantPageContext } from './help';
import { useI18n } from './i18n';
import { PartitionsView } from './partitions-view';
import { confirmFacts } from './steps/confirm';
import { maskromSteps } from './steps/connect';
import { JobWizard } from './steps/pages';
import { ProgressStep } from './steps/progress';
import { applyTheme, readTheme, type Theme } from './theme';
import { JobContext, useJob } from './use-job';
import { useRun } from './use-run';

export function App() {
  const { t, lang } = useI18n();
  const [theme, setThemeState] = useState<Theme>(readTheme());
  const [settings, setSettings] = useState(false);
  const [about, setAbout] = useState(false);
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [updating, setUpdating] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(() => { try { return localStorage.getItem('updateDismissed'); } catch { return null; } });
  /** The page for an AI assistant is in front; the steps or the run stay behind it as they are. */
  const [aiPage, setAiPage] = useState(false);
  const [tools, setTools] = useState(false);
  const [toolsBusy, setToolsBusy] = useState(false);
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

  useEffect(() => {
    const look = () => { api.checkUpdate(false).then((r) => { if (r?.state === 'newer') setOffer(r.offer); }).catch(() => {}); };
    look();
    const timer = setInterval(look, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  // While a write runs, closing the window asks first (main.ts), in the page's language.
  useEffect(() => { api.setBusy?.(running ? { title: t('stop.title'), text: t('stop.close'), stay: t('stop.stay'), leave: t('stop.leave') } : null); }, [running, t]);

  /** After a failure the wizard opens where the run was started, with every choice kept. */
  const leave = (again = false) => {
    openAt(run?.result && !run.result.ok ? j.pages.length : 1);
    R.close();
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
  const assistant = useAssistant(assistantHost({ J, R, t, facts: said, tools, page, goTo: (n) => { setAiPage(false); openAt(n); }, leave: () => leave(), toSimple: () => { void setMode('simple'); } }));
  assistantRef.current = assistant;

  // The page for an AI assistant, from the Help menu, Settings and the question marks. What had the focus gets it back.
  const cameFrom = useRef<Element | null>(null);
  const openAssistantPage = () => { if (!aiPage) cameFrom.current = document.activeElement; setSettings(false); setAiPage(true); };
  const closeAssistantPage = () => { setAiPage(false); setTimeout(() => { const el = cameFrom.current; if (el instanceof HTMLElement && el.isConnected) el.focus(); }, 0); };
  // What needs the person comes back to the front: a question before a write, a code to compare, the board, a job that begins.
  const needsPerson = !!(run?.confirm || run?.usb?.code || run?.usb?.back || run?.settings), hasRun = !!run;
  useEffect(() => { if (needsPerson) setAiPage(false); }, [needsPerson]);
  useEffect(() => { if (hasRun) setAiPage(false); }, [hasRun]);

  const mode = J.ready ? c.mode : null;
  return (
    <AssistantPageContext.Provider value={api.ai ? openAssistantPage : null}>
      <JobContext.Provider value={J}>
        <Shell onSettings={() => setSettings(true)} mode={run || tools || aiPage ? null : mode} onMode={(m) => { void setMode(m); }} onAbout={() => setAbout(true)}>
          {assistant.element}
          {run?.confirm && !run.result && said && !assistant.asks && <ConfirmWindow key={lang} facts={said} onGo={() => { void R.answer(true); }} onStop={() => { void R.answer(false); }} />}
          {aiPage && (
            <PageSection isFilled aria-label={t('ai.settings')}>
              <AssistantPage onBack={closeAssistantPage} running={running} simple={mode === 'simple'} onSimple={run || tools ? null : () => { void setMode('simple'); }} />
            </PageSection>
          )}
          {/* Behind the assistant's page everything stays mounted: the step, every choice, a job and its log. */}
          <div className={aiPage ? 'page-away' : 'page-here'} aria-hidden={aiPage || undefined}>
            {!run && !tools && offer && dismissed !== offer.version && (
              <PageSection aria-label={t('settings.updates')} className="update-notice">
                <Alert isInline variant="info" title={t('update.available', { version: `${offer.version}${offer.beta ? ' (beta)' : ''}` })}
                  actionClose={<AlertActionCloseButton onClose={() => { setDismissed(offer.version); try { localStorage.setItem('updateDismissed', offer.version); } catch { /* none */ } }} />}
                  actionLinks={<><AlertActionLink onClick={() => setUpdating(true)}>{t('settings.update')}</AlertActionLink><AlertActionLink component="a" href={offer.url} target="_blank">{t('update.notes')}</AlertActionLink></>}>
                  {offer.notes}
                </Alert>
              </PageSection>
            )}
            {tools && board && !run ? (
              <PageSection isFilled aria-label={t('parts.title')}>
                <PartitionsView board={board} steps={maskromSteps(board, t, lang)} mode={c.mode} onBusy={setToolsBusy} onClose={() => { setTools(false); openAt(j.pages.length); }} />
              </PageSection>
            ) : run ? (
              <PageSection isFilled aria-label={run.title}><ProgressStep R={R} onStop={() => setStopAsk(true)} onLeave={leave} /></PageSection>
            ) : (
              <PageSection type="wizard" isFilled hasBodyWrapper={false} aria-label={t('app.name')}>
                {mode && <JobWizard key={`${mode}${at.key}`} startAt={at.page} onPage={setPage} onStart={() => { void R.start(); }} />}
              </PageSection>
            )}
          </div>
          <SettingsModal open={settings} onClose={() => setSettings(false)} theme={theme} setTheme={(x) => { setThemeState(x); applyTheme(x); }}
            onOffer={setOffer} onUpdate={() => { setSettings(false); setUpdating(true); }} writing={running}
            onAbout={() => { setSettings(false); setAbout(true); }} onFirmwareChannel={() => { J.upgrade.drop(); void J.lists.load(true); }}
            mode={tools ? null : mode} onMode={(m) => { setSettings(false); void setMode(m); }} {...(api.ai ? { onAssistant: openAssistantPage } : {})} />
          <Modal isOpen={stopAsk && R.running} onClose={() => setStopAsk(false)} variant="small" aria-labelledby="stop-title">
            <ModalHeader title={t('stop.title')} labelId="stop-title" />
            <ModalBody>{t('stop.text')}</ModalBody>
            <ModalFooter>
              <Button variant="danger" onClick={() => { setStopAsk(false); R.cancel(); }}>{t('stop.go')}</Button>
              <Button variant="link" onClick={() => setStopAsk(false)}>{t('stop.stay')}</Button>
            </ModalFooter>
          </Modal>
          <AboutModal open={about} onClose={() => setAbout(false)} />
          {updating && <UpdateModal offer={offer} onClose={() => setUpdating(false)} />}
        </Shell>
      </JobContext.Provider>
    </AssistantPageContext.Provider>
  );
}
