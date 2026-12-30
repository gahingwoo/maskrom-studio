// The board: pictures to choose from, or a list with what each can do and the
// choice to write the board the app runs on.
import { useEffect, useState } from 'react';
import { Alert, Card, CardBody, CardHeader, CardTitle, Content, ExpandableSection, Form, FormGroup, Gallery, Label, Radio, Stack } from '@patternfly/react-core';
import { boardNames } from '../../shared/board-name';
import { here as hereOf, moreBoards } from '../../job';
import { between } from '../../shared/i18n';
import { either, m, type Msg } from '../../job/say';
import { feature } from '../../shared/features';
import { hasUefi, OTHER_BOARDS, WOA_BOARDS, woaBoard, type WoaBoard } from '../../woa/boards';
import { simpleBoards } from '../../woa/simple-mode';
import { ExternalLink } from '../external';
import { useI18n } from '../i18n';
import { useJobView } from '../use-job';
import type { StepProps } from './parts';

function about(b: WoaBoard): Msg {
  if (b.other) return m('board.desc.other');
  if (b.otherUefi) return m('board.desc.otherUefi', { soc: b.soc, project: b.otherUefi.project, maskrom: m(`board.maskrom.${b.id}`) });
  if (!hasUefi(b)) return m('board.desc.linux', { soc: b.soc, maskrom: m(`board.maskrom.${b.id}`) });
  return m('board.desc', { firmware: m(`board.fw.${b.firmwareStorage}`), where: either(b.windowsTargets.map((x) => m(`where.${x}`))), maskrom: m(`board.maskrom.${b.maskromEntry}`) });
}

/** Where people tell how one of them did. */
export const REPORT_URL = 'https://github.com/gahingwoo/wddm-mali/issues/new?template=board_report.yml';
const CHOSEN = 'more-boards';

/** The boards we do not have, folded away, by maker and name. Open by itself when the last board chosen here is one of them. */
function MoreBoards({ name }: { name: string }) {
  const { t, lang } = useI18n();
  const { c, w, pickBoard } = useJobView();
  const list = moreBoards(w), mine = list.some((b) => b.id === c.board);
  const [open, setOpen] = useState(() => { try { return mine || localStorage.getItem(CHOSEN) === '1'; } catch { return mine; } });
  useEffect(() => {
    if (c.board) try { localStorage.setItem(CHOSEN, mine ? '1' : '0'); } catch { /* no storage */ }
    if (mine) setOpen(true);
  }, [c.board, mine]);
  if (!list.length) return null;
  const where = (b: WoaBoard) => t(b.more!.media.length > 1 ? 'more.media.both' : `more.media.${b.more!.media[0]}`);
  return (
    <ExpandableSection toggleId="more-boards" contentId="more-boards-list" toggleText={t('more.title')} isExpanded={open} onToggle={(_e, x) => setOpen(x)}>
      <Stack hasGutter>
        <Content component="p">{t('more.text')}{between(t('more.text'))}<ExternalLink id="more-report" href={REPORT_URL}>{t('more.report')}</ExternalLink></Content>
        <FormGroup role="radiogroup" fieldId="board-more" aria-label={t('more.title')}>
          <Gallery hasGutter minWidths={{ default: '16rem' }}>
            {list.map((b) => <Radio key={b.id} id={`board-${b.id}`} name={name} isChecked={c.board === b.id} onChange={() => pickBoard(b.id)} description={where(b)}
              label={<>{boardNames(b.name, lang)} <Label isCompact variant="outline">{b.more!.chip}</Label></>} />)}
          </Gallery>
        </FormGroup>
      </Stack>
    </ExpandableSection>
  );
}

export function BoardStep({ amount }: StepProps) {
  const { t, lang } = useI18n();
  const { c, w, pickBoard, change, say } = useJobView(), { here, releases } = w;
  if (amount === 'basic') {
    return (
      <Stack hasGutter>
      <Gallery hasGutter minWidths={{ default: '13rem' }} id="s-boards">
        {simpleBoards(releases).map((id) => (
          <Card key={id} id={`s-board-${id}`} isSelectable isSelected={c.board === id} isCompact>
            <CardHeader selectableActions={{ selectableActionId: `s-board-input-${id}`, selectableActionAriaLabelledby: `s-board-${id}`, name: 's-board', variant: 'single', isChecked: c.board === id, onChange: () => pickBoard(id) }}>
              <CardTitle>{boardNames(woaBoard(id)!.name, lang)}</CardTitle>
            </CardHeader>
            {/* The card is labelled by its whole text; the title already names the board, so the photo adds no words. */}
            <CardBody><img src={`resources/boards/${id}.png`} alt="" className="board-photo" /></CardBody>
          </Card>
        ))}
      </Gallery>
      <Form onSubmit={(e) => e.preventDefault()}><MoreBoards name="s-board" /></Form>
      </Stack>
    );
  }
  const choice = (b: WoaBoard) => <Radio key={b.id} id={`board-${b.id}`} name="board" label={boardNames(b.name, lang)} isChecked={c.board === b.id} description={say(about(b))} onChange={() => pickBoard(b.id)} />;
  return (
    <>
      {here?.rk3576 && (
        <Alert isInline variant="info" title={here.boardName ? t('board.here.title', { board: here.boardName }) : t('board.here.unknown')}>
          {here.boardName ? t('board.here.text') : t('board.here.notRecognised', { ids: here.compatible.join(', ') || '-' })}
        </Alert>
      )}
      <Form onSubmit={(e) => e.preventDefault()}>
        <FormGroup role="radiogroup" fieldId="board" aria-label={t('board.label')} isStack>
          {WOA_BOARDS.map(choice)}
        </FormGroup>
        {feature('other-boards', null, hereOf(w)).state === 'open' && <FormGroup role="radiogroup" fieldId="board-other" label={t('board.other')} isStack>{OTHER_BOARDS.map(choice)}</FormGroup>}
        <MoreBoards name="board" />
        {c.board && here?.boardId === c.board && (
          <FormGroup role="radiogroup" fieldId="via" label={t('via.label')} isStack>
            <Radio id="via-here" name="via" label={t('via.here')} isChecked={c.via === 'here'} onChange={() => change({ via: 'here' })} description={t('via.here.desc')} />
            <Radio id="via-maskrom" name="via" label={t('via.maskrom')} isChecked={c.via === 'maskrom'} onChange={() => change({ via: 'maskrom' })} description={t('via.maskrom.desc')} />
          </FormGroup>
        )}
      </Form>
    </>
  );
}
