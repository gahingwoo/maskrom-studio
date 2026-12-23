import { Alert, List, ListItem } from '@patternfly/react-core';
import type { InstallAudit } from '../woa/install-audit';
import { useI18n } from './i18n';

/** What this install leaves out, before the write is confirmed and at the end; at the end also that nothing is. */
export function InstallSummary({ audit, missing, done }: { audit: InstallAudit; missing?: string[]; done: boolean }) {
  const { t } = useI18n();
  const items = [...audit.leftOut.map((x) => t(`audit.why.${x.why}`, { what: t(x.what), detail: x.detail })), ...(missing ?? [])];
  const count = t(audit.firmware ? 'audit.count.firmware' : 'audit.count', { n: audit.drivers, f: audit.firmware });
  if (!items.length) return done ? <Alert isInline variant="success" id="install-summary" title={t('audit.all')}><p>{count}</p></Alert> : null;
  return (
    <Alert isInline variant="warning" id="install-summary" title={t('audit.title')}>
      <List>{items.map((x) => <ListItem key={x}>{x}</ListItem>)}</List>
      <p>{count}</p>
    </Alert>
  );
}
