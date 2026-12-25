import '@patternfly/patternfly/patternfly.css';
import '@patternfly/patternfly/patternfly-addons.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { followMotion, moveAll } from './motion';
import { watchDrags } from './pick-file';
import { followSystem } from './theme';
import { I18nProvider } from './i18n';
// Last: the components bring PatternFly's CSS once more with them, and of two equal rules the later one counts.
import './app.css';

followSystem();
followMotion();
moveAll();
watchDrags();
// Ctrl+A (Cmd+A) selects the text of the field it is typed in, never the whole window.
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
    const t = e.target as HTMLElement | null;
    const editable = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (!editable) e.preventDefault();
  }
}, true);
createRoot(document.getElementById('root')!).render(<I18nProvider><App /></I18nProvider>);
