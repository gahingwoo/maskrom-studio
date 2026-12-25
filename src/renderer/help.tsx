// The question mark beside a word a beginner may not know: one small popover, the same in Simple and Advanced mode.
// Its last line opens the page for an AI assistant (App.tsx keeps every choice behind it).
import { createContext, useContext, type ReactNode } from 'react';
import { Button, Popover } from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons/dist/esm/icons/outlined-question-circle-icon';
import { between } from '../shared/i18n';
import { useI18n } from './i18n';
import type { HelpId } from './messages-help';

/** Opens the page for an AI assistant; null where there is none. */
export const AssistantPageContext = createContext<(() => void) | null>(null);
/** Opens "Repair Windows on the board"; null while something else runs. */
export const RepairPageContext = createContext<(() => void) | null>(null);
/** Opens the page "Boot log"; null where there is none. */
export const SerialPageContext = createContext<(() => void) | null>(null);

export function Help({ id }: { id: HelpId }) {
  const { t } = useI18n();
  const openPage = useContext(AssistantPageContext);
  const word = t(`help.${id}`);
  return (
    <Popover aria-label={word} headerContent={word} bodyContent={t(`help.${id}.text`)} closeBtnAriaLabel={t('help.close')} maxWidth="24rem"
      {...(openPage ? { footerContent: (hide: () => void) => <Button variant="link" isInline className="help-ai" onClick={() => { hide(); openPage(); }}>{t('help.ai')}</Button> } : {})}>
      <Button variant="plain" isInline className="help" data-help={id} aria-label={t('help.what', { word })} icon={<OutlinedQuestionCircleIcon />} />
    </Popover>
  );
}

/** A paragraph that can hold a question mark: PatternFly puts a <div> around the button, which may not stand in a <p>. */
export const Para = ({ id, className, children }: { id?: string; className?: string; children: ReactNode }) => <div id={id} className={`pf-v6-c-content--p${className ? ` ${className}` : ''}`}>{children}</div>;

/** A text with its question mark. */
export const withHelp = (text: ReactNode, id: HelpId): ReactNode => <>{text}{typeof text === 'string' ? between(text) : ' '}<Help id={id} /></>;
/** The name of a fact with its question mark: the two are never on different lines. */
export const nameWithHelp = (text: string, id: HelpId): ReactNode => <span className="name-help">{withHelp(text, id)}</span>;
