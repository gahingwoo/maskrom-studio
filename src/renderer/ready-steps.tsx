// How a board gets into flashing mode, the same on the page "Get ready", after a pulled cable and when a write starts
// over: the cable, the steps for every board of its kind, then the ways that depend on what is on it now, and the photo.
import { Content, ExpandableSection, List, ListItem, OrderType, Stack } from '@patternfly/react-core';
import type { T } from '../shared/i18n';
import type { BoardId, WoaBoard } from '../woa/boards';
import { useI18n } from './i18n';

/** s.ready.<board>.1, .2, ... and s.ready.alt.<board>.1, .2, ..., as many as messages.ts has. */
export function readyWords(t: T, id: BoardId): { cable: string; steps: string[]; lead: string; others: string[] } {
  const all = (key: string) => {
    const out: string[] = [];
    for (let n = 1; ; n++) { const k = `${key}.${n}`; const v = t(k); if (v === k) return out; out.push(v); }
  };
  const k = `s.ready.cable.${id}`;
  return { cable: t(k) === k ? t('s.ready.cable') : t(k), steps: all(`s.ready.${id}`), lead: t(`s.ready.alt.${id}`), others: all(`s.ready.alt.${id}`) };
}

/** `ours`: the board has our firmware now, so one way is enough; the others are folded away. */
export function ReadySteps({ board, ours = false }: { board: WoaBoard; ours?: boolean }) {
  const { t } = useI18n();
  const w = readyWords(t, board.id), key = `s.ready.own.${board.id}`, own = t(key);
  if (ours && own !== key) return (
    <Stack hasGutter className="ready-steps">
      <List component="ol" type={OrderType.number}>{[...w.steps, own].map((x) => <ListItem key={x}>{x}</ListItem>)}</List>
      <ExpandableSection toggleText={t('s.ready.other')}><ReadySteps board={board} /></ExpandableSection>
    </Stack>
  );
  // Folded where a key does it too (3M); open where the pads are the way (1M).
  const photo = board.maskromEntry === 'pads' && <img src={`resources/boards/${board.id}-maskrom.jpg`} alt={t('s.ready.photo')} className="maskrom-photo" />;
  return (
    <Stack hasGutter className="ready-steps">
      <Content component="p">{w.cable}</Content>
      <List component="ol" type={OrderType.number}>{w.steps.map((x) => <ListItem key={x}>{x}</ListItem>)}</List>
      {w.others.length > 0 && (
        <>
          <Content component="p">{w.lead}</Content>
          <List className="ready-others">{w.others.map((x) => <ListItem key={x}>{x}</ListItem>)}</List>
        </>
      )}
      <Content component="p">{t('s.ready.dark')}</Content>
      {photo && (own === key ? photo : <ExpandableSection toggleText={t('s.ready.photo')}>{photo}</ExpandableSection>)}
    </Stack>
  );
}
