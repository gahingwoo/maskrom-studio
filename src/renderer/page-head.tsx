// The head of a page that opens in front of the steps (Settings, Boot log): its title, a line under it, and the way
// back at the end of the same line, where PatternFly's page header has its actions.
import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Flex, FlexItem, Title } from '@patternfly/react-core';
import { Para } from './help';
import { useI18n } from './i18n';

export function PageHead({ title, lead, id, onBack }: { title: string; lead?: ReactNode; /** Of the button. */ id: string; onBack: () => void }) {
  const { t } = useI18n();
  const back = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { back.current?.focus(); }, []);
  return (
    <div className="page-head">
      <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} columnGap={{ default: 'columnGapMd' }} rowGap={{ default: 'rowGapSm' }}>
        <FlexItem><Title headingLevel="h1" size="2xl">{title}</Title></FlexItem>
        <FlexItem><Button id={id} ref={back} variant="secondary" onClick={onBack}>{t('aip.back')}</Button></FlexItem>
      </Flex>
      {lead && <Para className="step-lead">{lead}</Para>}
    </div>
  );
}
