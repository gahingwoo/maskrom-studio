// What opens in the browser has PatternFly's mark for it at its end, in a sentence as well as in a menu; what stays in
// the app has none. Every such link is made here (test/external-links.test.ts).
import type { ReactNode } from 'react';
import { Button, DropdownItem } from '@patternfly/react-core';
import { ExternalLinkAltIcon } from '@patternfly/react-icons/dist/esm/icons/external-link-alt-icon';
import type { ImagerApi } from '../shared/ipc';
import { api } from './common';
import { useI18n } from './i18n';

/** The mark; a screen reader says "opens in the browser". */
function Mark() {
  const { t } = useI18n();
  return <><ExternalLinkAltIcon /><span className="pf-v6-screen-reader">{t('link.browser')}</span></>;
}

type Report = Parameters<ImagerApi['reportProblem']>[0];
interface Props { id?: string; children: ReactNode; /** In a sentence or a list; false: a button among buttons. */ isInline?: boolean }

/** A page in the browser. */
export const ExternalLink = ({ href, isInline = true, children, ...rest }: Props & { href: string | undefined }) => (
  <Button variant="link" component="a" className="external" isInline={isInline} href={href} target="_blank" rel="noreferrer" icon={<Mark />} iconPosition="end" {...rest}>{children}</Button>
);

/** A report on GitHub, filled in; the person reads it and sends it there. */
export const ReportLink = ({ facts, isInline = false, children, ...rest }: Props & { facts: () => Report }) => (
  <Button variant="link" className="external" isInline={isInline} onClick={() => { api.reportProblem(facts()).catch(() => {}); }} icon={<Mark />} iconPosition="end" {...rest}>{children}</Button>
);

/** The same as items of a menu: a page, or with `facts` a report. */
export const ExternalItem = ({ id, href, facts, children }: { id: string; href?: string; facts?: () => Report; children: ReactNode }) => (
  <DropdownItem id={id} className="external" onClick={() => { (href ? api.openExternal(href) : api.reportProblem(facts!())).catch(() => {}); }}>
    {children}<span className="external-mark"><Mark /></span>
  </DropdownItem>
);
