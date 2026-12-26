// The Partitions page: several files at once. Each file goes to the partition its name has, and the person can choose
// another one. The files of the last time are offered again, by name; they are looked at and checked anew, and the
// usual question before a write is asked for them as for any other.
import { useEffect, useState } from 'react';
import { Alert, AlertActionLink, Button, FormSelect, FormSelectOption, List, ListItem, Stack } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { formatBytes } from '../shared/format';
import type { LastPartitionFile, PartitionFile, PartitionFileFault } from '../shared/ipc';
import type { PlannedItem } from '../partitions/job';
import type { Area } from '../partitions/areas';
import { fileProblem, recognise, type Content as Found } from '../partitions/content';
import { matchFiles } from '../partitions/match';
import type { Part } from '../partitions/table';
import type { BoardId, WoaBoard } from '../woa/boards';
import { SECTOR } from '../woa/gpt';
import { api } from './common';
import { useI18n } from './i18n';
import { PickFile } from './pick-file';

/** A chosen file and where it goes: the partition's number, or null while nobody knows. */
export interface FileRow { file: PartitionFile | PartitionFileFault; part: number | null }

export const partName = (p: Pick<Part, 'index' | 'name'>) => p.name || `#${p.index}`;
/** A partition without a name goes to the job as the range it is. */
export const areaOf = (p: Part): Area => (p.name ? { firstLba: p.firstLba, sectors: p.sectors, name: p.name, index: p.index } : { firstLba: p.firstLba, sectors: p.sectors, name: null });

/** What keeps a row from being written: a message key with its values, or a sentence of the app; null: nothing. */
export function rowProblem(row: FileRow, rows: FileRow[], parts: Part[]): { key: string; vars?: Record<string, string> } | { said: string } | null {
  if ('error' in row.file) return { said: row.file.error };
  const p = parts.find((x) => x.index === row.part);
  const room = p ? p.sectors * SECTOR : Infinity, bad = fileProblem({ kind: recognise(row.file.head).kind, size: row.file.size, bytes: row.file.size }, room);
  if (bad) return { key: `parts.file.bad.${bad}`, vars: { need: formatBytes(row.file.size), room: p ? formatBytes(room) : '' } };
  if (!p) return { key: 'parts.files.where' };
  return rows.some((x) => x !== row && x.part === row.part) ? { key: 'parts.files.twice', vars: { name: partName(p) } } : null;
}

export function SeveralFiles({ board, parts, rows, onRows, found }: { board: WoaBoard; parts: Part[]; rows: FileRow[]; onRows: (rows: FileRow[]) => void; found: (c: Found) => string }) {
  const { t, msg } = useI18n();
  const [last, setLast] = useState<LastPartitionFile[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = board.id as BoardId;
  useEffect(() => { let on = true; api.lastPartitionFiles(id).then((x) => { if (on) setLast(x); }, () => {}); return () => { on = false; }; }, [id]);
  const read = async <T,>(get: () => Promise<T | { error: string } | null>): Promise<T | null> => {
    setError(null);
    setReading(true);
    const r = await get().catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    setReading(false);
    if (r && typeof r === 'object' && 'error' in r) { setError(msg(r.error)); return null; }
    return r as T | null;
  };
  const add = async (files?: File[]) => {
    const got = await read(() => api.pickPartitionFiles(files));
    if (!got) return;
    // The same name again takes the place of the one before: it is a newer look at it.
    const kept = rows.filter((x) => !got.some((f) => f.name === x.file.name));
    const free = parts.filter((p) => !kept.some((x) => x.part === p.index));
    const to = matchFiles(got.map((f) => f.name), free);
    onRows([...kept, ...got.map((file, i) => ({ file, part: to[i] }))]);
  };
  const again = async () => {
    const got = await read(() => api.takeLastPartitionFiles(id));
    if (got) onRows(got.map(({ part, ...file }) => ({ file, part: parts.find((p) => partName(p) === part)?.index ?? null })));
  };
  const forget = () => { setLast([]); void api.keepPartitionFiles(id, []); };
  const set = (i: number, part: number | null) => onRows(rows.map((x, k) => (k === i ? { ...x, part } : x)));
  return (
    <Stack hasGutter id="parts-files">
      {last.length > 0 && !rows.length && (
        <Alert isInline isPlain variant="info" id="parts-files-last" title={t('parts.files.last')}
          actionLinks={<><AlertActionLink id="parts-files-again" isDisabled={reading} onClick={() => { void again(); }}>{t('parts.files.again')}</AlertActionLink><AlertActionLink id="parts-files-forget" onClick={forget}>{t('parts.files.forget')}</AlertActionLink></>}>
          <List>{last.map((f) => <ListItem key={`${f.name} ${f.part}`}>{t(f.there ? 'parts.files.to' : 'parts.files.to.gone', { name: f.name, part: f.part })}</ListItem>)}</List>
        </Alert>
      )}
      {rows.length > 0 && (
        <Table id="parts-files-table" aria-label={t('parts.files')} variant="compact">
          <Thead><Tr><Th>{t('parts.row.file')}</Th><Th>{t('parts.files.goes')}</Th><Th screenReaderText={t('setup.drivers.remove')} /></Tr></Thead>
          <Tbody>
            {rows.map((x, i) => {
              const bad = rowProblem(x, rows, parts), { file } = x;
              return (
                <Tr key={file.name} id={`parts-files-row-${i}`}>
                  <Td dataLabel={t('parts.row.file')}>
                    <div className="selectable">{file.name}{'error' in file ? null : <span className="muted"> {formatBytes(file.size)}</span>}</div>
                    {!('error' in file) && <div className="muted">{found(recognise(file.head))}{file.checked ? `. ${t('parts.file.checked')}` : ''}</div>}
                    {bad && <div className="file-bad" id={`parts-files-bad-${i}`}>{'said' in bad ? msg(bad.said) : t(bad.key, bad.vars)}</div>}
                  </Td>
                  <Td dataLabel={t('parts.files.goes')}>
                    {!('error' in file) && (
                      <FormSelect id={`parts-files-to-${i}`} aria-label={t('parts.files.for', { name: file.name })} value={x.part === null ? '' : String(x.part)} onChange={(_e, v) => set(i, v === '' ? null : Number(v))}>
                        <FormSelectOption value="" isPlaceholder label={t('parts.files.choose')} />
                        {parts.map((p) => <FormSelectOption key={p.index} value={String(p.index)} label={`${partName(p)} (${formatBytes(p.sectors * SECTOR)})`} />)}
                      </FormSelect>
                    )}
                  </Td>
                  <Td><Button id={`parts-files-remove-${i}`} variant="link" isInline onClick={() => onRows(rows.filter((_, k) => k !== i))}>{t('setup.drivers.remove')}</Button></Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
      )}
      <PickFile id="parts-files-add" kind="image" label={t(rows.length ? 'parts.files.more' : 'parts.files.pick')} chosen={null} reading={reading} note={t('parts.file.checking')} error={error} help={t('parts.file.help')} onChooseMany={add} />
    </Stack>
  );
}

/** In the question before the write: every file, its partition, what is there now, and what looks wrong. */
export function PlannedFiles({ items, found }: { items: PlannedItem[]; found: (c: Found) => string }) {
  const { t } = useI18n();
  const name = (x: PlannedItem) => x.area.name ?? t('parts.sectors', { a: x.area.firstLba, b: x.area.firstLba + x.area.sectors - 1 });
  return (
    <Table id="parts-planned" aria-label={t('parts.files')} variant="compact">
      <Thead><Tr><Th>{t('parts.row.file')}</Th><Th>{t('parts.files.goes')}</Th><Th>{t('parts.row.now')}</Th></Tr></Thead>
      <Tbody>
        {items.map((x) => (
          <Tr key={x.area.firstLba}>
            <Td dataLabel={t('parts.row.file')}>{t('parts.file.what', { name: x.file.name, size: formatBytes(x.file.size), what: found(x.file.content) })}
              {x.warnings.map((w) => <div key={w} className="file-bad">{t(`parts.warn.${w}`, { now: x.now ? found(x.now) : '', next: found(x.file.content), name: name(x) })}</div>)}</Td>
            <Td dataLabel={t('parts.files.goes')}>{name(x)}</Td>
            <Td dataLabel={t('parts.row.now')}>{x.now ? found(x.now) : ''}</Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
