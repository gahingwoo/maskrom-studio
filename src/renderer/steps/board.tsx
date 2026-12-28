// The board: pictures to choose from, or a list with what each can do and the
// choice to write the board the app runs on.
import { Alert, Card, CardBody, CardHeader, CardTitle, Form, FormGroup, Gallery, Radio } from '@patternfly/react-core';
import { boardNames } from '../../shared/board-name';
import { here as hereOf } from '../../job';
import { either, m, type Msg } from '../../job/say';
import { feature } from '../../shared/features';
import { hasUefi, OTHER_BOARDS, WOA_BOARDS, woaBoard, type WoaBoard } from '../../woa/boards';
import { simpleBoards } from '../../woa/simple-mode';
import { useI18n } from '../i18n';
import { useJobView } from '../use-job';
import type { StepProps } from './parts';

function about(b: WoaBoard): Msg {
  if (b.other) return m('board.desc.other');
  if (b.otherUefi) return m('board.desc.otherUefi', { soc: b.soc, project: b.otherUefi.project, maskrom: m(`board.maskrom.${b.id}`) });
  if (!hasUefi(b)) return m('board.desc.linux', { soc: b.soc, maskrom: m(`board.maskrom.${b.id}`) });
  return m('board.desc', { firmware: m(`board.fw.${b.firmwareStorage}`), where: either(b.windowsTargets.map((x) => m(`where.${x}`))), maskrom: m(`board.maskrom.${b.maskromEntry}`) });
}

export function BoardStep({ amount }: StepProps) {
  const { t, lang } = useI18n();
  const { c, w, pickBoard, change, say } = useJobView(), { here, releases } = w;
  if (amount === 'basic') {
    return (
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
