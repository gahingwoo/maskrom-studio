// The file that is written: a Windows image the person has, the maker's
// update.img, one of Armbian's images, or the firmware of a release.
import { useState } from 'react';
import {
  Alert, Button, Card, CardBody, CardHeader, CardTitle, Content, DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm, Checkbox, ExpandableSection,
  Flex, FlexItem, Form, FormGroup, FormHelperText, Gallery, HelperText, HelperTextItem, Radio, Stack,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { windowsNotes } from '../../job/confirm';
import { firmwareText, targetOf } from '../../job/erased';
import { m, type Text } from '../../job/say';
import { kindOfImage, unsure, versionText } from '../../job/summary';
import { boardNames } from '../../shared/board-name';
import { formatBytes, sizeWords } from '../../shared/format';
import { isLocalImage, type ArmbianChoice, type EditionInfo } from '../../shared/ipc';
import { sourceFits, WINDOWS_SOURCES } from '../../shared/windows-sources';
import { maxBuild } from '../../shared/windows-version';
import { ARMBIAN_RESTORE, DESKTOPS, distroWords, simpleOffers, variantWords, type ArmbianOffer } from '../../woa/armbian-restore';
import { branchOf, RECOMMENDED_BRANCH, simpleBranches, simpleWindowsTarget, switchBranch } from '../../woa/simple-mode';
import { Help, withHelp } from '../help';
import { useI18n } from '../i18n';
import { errorOf, languagesOf, LOCAL_ROW, useJobView } from '../use-job';
import { FactList, Hint, Looking, type StepProps } from './parts';
import { between, sentences } from '../../shared/i18n';

export function FileStep({ amount }: StepProps) {
  const { c, j: { facts: f } } = useJobView();
  if (c.task === 'windows') return amount === 'basic' ? <WindowsShort /> : <WindowsFull />;
  if (c.task === 'armbian') return amount === 'basic' ? <ArmbianShort /> : <ArmbianFull />;
  if (f.factoryTask) return <FactoryFile amount={amount} />;
  if (c.task === 'upgrade') return amount === 'basic' ? <UpdateShort /> : <UpdateFull />;
  return amount === 'basic' && (c.task === 'uefi' || c.task === 'uefi-keep') ? <ReleaseFirmware /> : null;
}

// --- Windows ------------------------------------------------------------------
/** Why an edition cannot be installed, in the page's words. */
const refusal = (e: EditionInfo): Text | null => (e.check.level === 'ok' ? null : m(`win.check.${e.check.code}`, e.check.vars));

/** The editions with a radio each; those that cannot be installed are not in the short list. */
function Editions({ list }: { list: EditionInfo[] }) {
  const { t } = useI18n();
  const { c, change, say } = useJobView();
  return (
    <Table aria-label={t('win.col.edition')} variant="compact">
      <Thead><Tr><Th screenReaderText={t('restore.list.pick')} /><Th>{t('win.col.edition')}</Th><Th>{t('win.col.version')}</Th><Th>{t('win.col.build')}</Th><Th>{t('win.col.installed')}</Th></Tr></Thead>
      <Tbody>
        {list.map((e) => {
          const why = refusal(e), u = unsure(e);
          return (
            <Tr key={e.index}>
              <Td select={{ rowIndex: e.index, isSelected: c.edition === e.index, onSelect: () => change({ edition: e.index }), isDisabled: !!e.refuse, variant: 'radio' }} />
              <Td dataLabel={t('win.col.edition')}>{e.name}{!c.windows?.refuse && why && <div className="muted">{say(why)}</div>}</Td>
              <Td dataLabel={t('win.col.version')}>{u ? say(u) : e.version ? e.version.name : e.release ?? t('win.preview')}</Td>
              <Td dataLabel={t('win.col.build')}>{e.build ?? '?'}{e.spBuild ? `.${e.spBuild}` : ''}</Td>
              <Td dataLabel={t('win.col.installed')}>{e.totalBytes > 1e6 ? formatBytes(e.totalBytes) : ''}</Td>
            </Tr>
          );
        })}
      </Tbody>
    </Table>
  );
}

/** Where to get a file for this chip, open until one is there; `all`: the others too, named as such. */
function Sources({ all }: { all: boolean }) {
  const { t, lang } = useI18n();
  const f = useJobView().j.facts, soc = f.board?.soc ?? 'RK3576';
  const [open, setOpen] = useState<boolean | null>(null);
  return (
    <ExpandableSection toggleText={t('win.get')} className="sources" {...(all ? { isIndented: true } : { isExpanded: open ?? !f.edition, onToggle: (_e: unknown, v: boolean) => setOpen(v) })}>
      <Content component="p">{t('win.get.text')}</Content>
      <DescriptionList isCompact>
        {WINDOWS_SOURCES.filter((x) => all || sourceFits(x, soc)).map((x) => (
          <DescriptionListGroup key={x.id}>
            <DescriptionListTerm>
              <Button variant="link" isInline component="a" href={x.url} target="_blank">{x.title[lang]}</Button>
              {x.recommended && <span className="muted"> ({x.recommended[lang]})</span>}
              {!sourceFits(x, soc) && <span className="muted"> ({t('win.get.unsuitable', { soc })})</span>}
            </DescriptionListTerm>
            <DescriptionListDescription>{boardNames(x.text[lang], lang)}</DescriptionListDescription>
          </DescriptionListGroup>
        ))}
      </DescriptionList>
    </ExpandableSection>
  );
}

/** The image is larger than any eMMC of the board holds while it is installed. */
function useTooBig(): string | null {
  const { j, say } = useJobView();
  const x = j.missing.find((y) => y.id === 'image-too-big');
  return x ? say(x.say) : null;
}

/** The release's firmware for the board has no Windows. */
export function NoWindows() {
  const { t } = useI18n();
  const { j: { facts: f } } = useJobView();
  if (!f.board || !f.noWindows) return null;
  const at = { board: f.board.name, tag: f.firmwareTag };
  return (
    <Alert isInline variant="danger" id="fw-no-windows" title={t('noWindows.title', at)}>
      <Content component="p">{t('noWindows.text', at)}</Content>
      <Content component="p">{t(f.releases?.firmware?.tier.used === 'ci' ? 'noWindows.ci' : 'noWindows.useCi')}</Content>
    </Alert>
  );
}

function WindowsShort() {
  const { t, msg } = useI18n();
  const { c, j: { facts: f }, windows: file, say } = useJobView();
  const b = f.board!, e = f.edition, w = c.windows, tooBig = useTooBig();
  const can = w?.editions.filter((x) => !x.refuse) ?? [];
  const bad = w && !e ? w.refuse ? msg(w.refuse) : say((w.editions[0] && refusal(w.editions[0])) ?? '') : null;
  const place = simpleWindowsTarget(b, c.withArmbian) ?? 'emmc';
  return (
    <FormGroup fieldId="s-win" label={t('s.windows.label')} labelHelp={<Help id="windowsVersion" />}>
      <Flex><FlexItem><Button id="s-win" variant="secondary" onClick={() => { void file.choose(); }}>{t('s.windows.choose')}</Button></FlexItem></Flex>
      <FormHelperText><HelperText>
        {file.error ?? bad ? <HelperTextItem variant="error">{sentences(t('s.windows.bad'), file.error ?? bad ?? '')}</HelperTextItem>
          : e ? <HelperTextItem variant="success" id="s-win-ok">{t('s.windows.ok', { edition: e.name, version: say(versionText(e)) })}</HelperTextItem>
            : <HelperTextItem>{t(b.soc === 'RK3588' ? 's.windows.which.rk3588' : maxBuild(b.soc) === null ? 's.windows.which.armv81' : 's.windows.which')}</HelperTextItem>}
        {tooBig && <HelperTextItem variant="error" id="s-win-too-big">{sentences(tooBig, t('win.tooBig.text'))}</HelperTextItem>}
        {/* Only what the version lacks on the place that is written. */}
        {windowsNotes(b, f, [place]).map((x) => <HelperTextItem key={x.key} id="s-ver-note">{say(x)}</HelperTextItem>)}
      </HelperText></FormHelperText>
      {can.length > 1 && <Editions list={can} />}
      <NoWindows />
      <Sources all={false} />
    </FormGroup>
  );
}

function WindowsFull() {
  const { t, msg } = useI18n();
  const { c, j: { facts: f }, windows: file, say } = useJobView();
  const b = f.board!, w = c.windows, e = f.edition, soc = b.soc, newer = maxBuild(soc) === null, tooBig = useTooBig(), notes = windowsNotes(b, f, b.windowsTargets);
  const once = (xs: string[]) => [...new Set(xs)].join(', ');
  const boot = !w || w.container !== 'iso' ? null : (['arm64', 'x64', 'x86'] as const).filter((k) => w.boot?.[k]).map((k) => t(`win.found.boot.${k}`)).join(', ') || t('win.found.boot.none');
  return (
    <>
      {newer ? <Alert isInline variant="info" title={t('win.24h2.ok.title', { soc })}>{t('win.24h2.ok.text', { soc })}</Alert> : <Alert isInline variant="info" title={t('win.24h2.title')}>{t('win.24h2.text')}</Alert>}
      <Sources all />
      <Flex spaceItems={{ default: 'spaceItemsMd' }} alignItems={{ default: 'alignItemsCenter' }}><FlexItem><Button variant="secondary" onClick={() => { void file.choose(); }}>{t('win.choose')}</Button></FlexItem></Flex>
      <div className="drop" onDragOver={(x) => x.preventDefault()} onDrop={(x) => { x.preventDefault(); const one = x.dataTransfer.files[0]; if (one) void file.choose(one); }}>{t('win.drop')}</div>
      {file.error && <Alert isInline variant="danger" title={file.error} />}
      {w && <FactList label={t('win.found')} rows={[
        [t('win.found.file'), `${w.fileName}, ${formatBytes(w.fileSize)}`],
        [t('win.found.image'), `${w.container === 'iso' ? t('win.inIso', { name: w.imageName }) : w.imageName}, ${formatBytes(w.imageSize)}`],
        [t('win.found.arch'), once(w.editions.map((x) => x.archName))],
        [t('win.found.build'), once(w.editions.map((x) => say(versionText(x))))],
        ...(boot ? [[t('win.found.boot'), boot] as [string, string]] : []),
        [t('win.found.languages'), languagesOf(w).join(', ') || '?'],
        [t('win.found.editions'), t('win.found.editions.value', { all: String(w.editions.length), ok: String(w.editions.filter((x) => !x.refuse).length) })],
      ]} />}
      {w && (w.refuse || w.editions.every((x) => x.refuse)) && <Alert isInline variant="danger" title={t('win.refused', { soc })}>{w.refuse ? msg(w.refuse) : say((w.editions[0] && refusal(w.editions[0])) ?? '')}</Alert>}
      {tooBig && <Alert isInline variant="danger" id="win-too-big" title={tooBig}>{t('win.tooBig.text')}</Alert>}
      {e && notes.length > 0 && <Alert isInline variant="info" id="ver-notes" title={t('ver.notes.title', { version: say(versionText(e)) })}>{notes.map((x) => <Content component="p" key={x.key}>{say(x)}</Content>)}</Alert>}
      {w && <Editions list={w.editions} />}
    </>
  );
}

// --- Armbian ------------------------------------------------------------------
/** The maker's kernel or the newest one, then a picture for each desktop; for Armbian alone and beside Windows. */
export function ArmbianCards({ chosen, onChoose: put }: { chosen: string | null; onChoose: (id: string | null) => void }) {
  const { t } = useI18n();
  const { w: { offers }, armbian } = useJobView();
  const onChoose = (id: string | null) => { armbian.local.clear(); put(id); };
  const branches = simpleBranches(offers), branch = branchOf(offers, chosen) ?? RECOMMENDED_BRANCH, on = simpleOffers(offers, branch);
  const card = (o: ArmbianOffer) => {
    const picture = o.desktop ? DESKTOPS[o.variant]?.picture : undefined, name = variantWords(o.variant), own = t(`s.desk.${o.variant}`);
    return (
      <Card key={o.id} id={`s-armbian-${o.id}`} isSelectable isSelected={chosen === o.id} isCompact>
        <CardHeader selectableActions={{ selectableActionId: `s-armbian-input-${o.id}`, selectableActionAriaLabelledby: `s-armbian-${o.id}`, name: 's-armbian', variant: 'single', onChange: () => onChoose(o.id), isChecked: chosen === o.id }}>
          <CardTitle>{o.desktop ? t(o.id === on.recommended ? 's.armbian.desktop.recommended' : 's.armbian.desktop', { name }) : t('s.armbian.cli')}</CardTitle>
        </CardHeader>
        <CardBody>
          <Stack hasGutter>
            {picture ? <img src={`resources/desktops/${picture}`} alt={t('s.armbian.picture', { name })} className="desktop-picture" />
              : <div className={`desktop-picture desktop-plain${o.desktop ? '' : ' desktop-cli'}`} aria-hidden="true">{o.desktop ? name : '$ _'}</div>}
            <Content component="small">{o.desktop ? (own === `s.desk.${o.variant}` ? t('s.desk.other') : own) : t('s.armbian.cli.desc')}</Content>
            <Content component="small" className="muted">{t('s.armbian.size', { size: sizeWords(o.size) })}</Content>
          </Stack>
        </CardBody>
      </Card>
    );
  };
  return (
    <>
      <Looking what={armbian.offers} words={t('s.armbian.looking')} />
      {/* There the list is not needed. */}
      {errorOf(armbian.offers) && <Hint id="s-armbian-local">{t('local.simple')}</Hint>}
      {/* A file an assistant or the command line named. */}
      {armbian.local.error && <Alert isInline variant="danger" id="armbian-local-error" title={armbian.local.error} />}
      {branches.length > 1 && (
        <FormGroup role="radiogroup" fieldId="s-branch" label={t('s.branch.label')} labelHelp={<Help id="kernel" />} isStack>
          {branches.map((x) => (
            <Radio key={x} id={`s-branch-${x}`} name="s-branch" isChecked={branch === x} description={t(`s.branch.${x}.desc`)}
              label={x === RECOMMENDED_BRANCH ? t('s.branch.recommended', { name: t(`s.branch.${x}`) }) : t(`s.branch.${x}`)} onChange={() => onChoose(switchBranch(offers, chosen, x, simpleOffers(offers, x)))} />
          ))}
        </FormGroup>
      )}
      {offers.length > 0 && <Gallery hasGutter minWidths={{ default: '12rem' }}>{[...on.desktops, ...(on.cli ? [on.cli] : [])].map(card)}</Gallery>}
    </>
  );
}

/** What is known of the chosen image: on its way, there, or why not with a way to ask again. */
export function ImageLine({ there }: { there: string | null }) {
  const { t } = useI18n();
  const { armbian, errorText } = useJobView(), e = errorOf(armbian.image);
  if (e) return <HelperTextItem variant="error">{errorText(e)}{between(errorText(e))}<Button variant="link" isInline className="armbian-again" onClick={armbian.again}>{t('task.retry')}</Button></HelperTextItem>;
  return armbian.image === 'looking' ? <HelperTextItem>{t('s.armbian.checking')}</HelperTextItem> : there ? <HelperTextItem>{there}</HelperTextItem> : null;
}

/** The button for an image on this computer, under its row; how far the reading is, or why the file is no good. */
export function LocalChoose() {
  const { t } = useI18n();
  const { armbian: { local } } = useJobView();
  return (
    <>
      <Flex spaceItems={{ default: 'spaceItemsMd' }} alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem><Button variant="secondary" id="armbian-local-choose" isDisabled={local.note !== null} onClick={() => { void local.choose(); }}>{t('win.choose')}</Button></FlexItem>
      </Flex>
      {local.note ? <Content component="p" id="armbian-local-note">{t('local.reading')} {local.note}</Content> : null}
      {local.error && <Alert isInline variant="danger" id="armbian-local-error" title={local.error} />}
    </>
  );
}

/** What there is to know of an image on this computer before it is written: whether it was checked, and a name that says another board. */
export function LocalNotes({ x }: { x: ArmbianChoice | null }) {
  const { t } = useI18n();
  const { c, j: { facts: f }, change } = useJobView();
  if (!x?.local) return null;
  const other = x.local.otherBoard;
  return (
    <>
      {other && (
        <Alert isInline variant="warning" id="armbian-local-other" title={t('local.other', { file: x.file, other, board: f.board!.name })}>
          <Checkbox id="armbian-local-other-ok" label={t('local.other.ok', { board: f.board!.name })} isChecked={c.otherBoardOk === x.id} onChange={(_e, v) => change({ otherBoardOk: v ? x.id : null })} />
        </Alert>
      )}
      {!x.local.checked && <Alert isInline variant="info" id="armbian-local-unchecked" title={t('local.checked.none')} />}
    </>
  );
}

/** File, size, and what the name tells: release and kernel. */
export function LocalFacts({ x }: { x: ArmbianChoice }) {
  const { t } = useI18n();
  const { say } = useJobView();
  return (
    <FactList label={t('restore.found')} rows={[
      [t('restore.file'), `${x.file}, ${formatBytes(x.size)}`],
      ...(x.version ? [[t('restore.version'), x.version], [t('restore.distro'), `${distroWords(x.distro)}, ${variantWords(x.variant)}`],
        [t('restore.kernel'), t('restore.withNote', { what: x.kernel, note: say({ key: `restore.branch.${x.branch}`, or: x.branch }) })]] as Array<[string, string]> : []),
      ...(x.imageBytes !== null && x.imageBytes !== x.size ? [[t('restore.image'), formatBytes(x.imageBytes)] as [string, string]] : []),
      [t('restore.needs'), t('restore.needs.value', { size: formatBytes(x.minBytes!) })],
      ...(x.local?.checked ? [[t('local.source'), t(`local.checked.${x.local.checked}`)] as [string, string]] : []),
    ]} />
  );
}

function ArmbianShort() {
  const { t } = useI18n();
  const { c, j: { facts: f }, change, say } = useJobView(), a = f.armbian;
  return (
    <FormGroup fieldId="s-armbian" role="radiogroup" label={t('s.armbian.label')}>
      <ArmbianCards chosen={c.armbian} onChoose={(id) => change({ armbian: id })} />
      <FormHelperText><HelperText><ImageLine there={a?.local ? t('local.info', { file: a.file, need: sizeWords(a.minBytes!) }) : a ? t('s.armbian.info', { version: a.version, kernel: a.kernel, branch: say({ key: `restore.branch.${a.branch}`, or: a.branch }), distro: distroWords(a.distro), need: a.minBytes ? sizeWords(a.minBytes) : '?' }) : null} /></HelperText></FormHelperText>
      <LocalNotes x={a} />
    </FormGroup>
  );
}

function ArmbianFull() {
  const { t } = useI18n();
  const { c, w: { offers }, j: { facts: f }, change, say, armbian } = useJobView(), a = f.armbian, b = f.board!;
  const local = isLocalImage(c.armbian);
  const pick = (id: string) => { if (id !== LOCAL_ROW || !local) change({ armbian: id }); };
  return (
    <>
      <Looking what={armbian.offers} words={t('restore.list.looking')} />
      <Table aria-label={t('restore.list')} variant="compact" id="armbian-offers">
        {offers.length > 0 && <Thead><Tr>
          <Th screenReaderText={t('restore.list.pick')} />
          <Th>{t('restore.col.desktop')}</Th><Th>{t('restore.col.system')}</Th><Th>{withHelp(t('restore.col.kernel'), 'kernel')}</Th>
          <Th modifier="nowrap">{t('restore.col.download')}</Th><Th modifier="nowrap">{t('restore.col.date')}</Th>
        </Tr></Thead>}
        <Tbody>
          {offers.map((o, i) => (
            <Tr key={o.id} id={`offer-${o.id}`} isClickable isRowSelected={c.armbian === o.id} onRowClick={() => pick(o.id)}>
              <Td select={{ rowIndex: i, onSelect: () => pick(o.id), isSelected: c.armbian === o.id, variant: 'radio' }} />
              <Td dataLabel={t('restore.col.desktop')}>{o.promoted ? t('restore.withNote', { what: say(kindOfImage(o)), note: t('restore.promoted') }) : say(kindOfImage(o))}</Td>
              <Td dataLabel={t('restore.col.system')}>{distroWords(o.distro)}</Td>
              <Td dataLabel={t('restore.col.kernel')}>{t('restore.withNote', { what: o.kernel, note: say({ key: `restore.branch.${o.branch}`, or: o.branch }) })}</Td>
              <Td dataLabel={t('restore.col.download')} modifier="nowrap">{formatBytes(o.size)}</Td>
              <Td dataLabel={t('restore.col.date')} modifier="nowrap">{o.date}</Td>
            </Tr>
          ))}
          <Tr id="offer-local" isClickable isRowSelected={local} onRowClick={() => pick(LOCAL_ROW)}>
            <Td select={{ rowIndex: offers.length, onSelect: () => pick(LOCAL_ROW), isSelected: local, variant: 'radio' }} />
            <Td colSpan={5}>{t('upgrade.useFile')}</Td>
          </Tr>
        </Tbody>
      </Table>
      {local && <LocalChoose />}
      {/* What to look out for comes before the facts, so that it is in sight. */}
      <LocalNotes x={a} />
      {a?.local && <LocalFacts x={a} />}
      {!local && <Content component="p" className="muted">{t('restore.branches')}</Content>}
      <Looking what={armbian.image} words={t('restore.looking')} />
      {a && !a.local && <FactList label={t('restore.found')} rows={[
        [t('restore.file'), a.file], [t('restore.version'), a.version], [t('restore.kernel'), t('restore.withNote', { what: a.kernel, note: a.branch })],
        [t('restore.distro'), `${distroWords(a.distro)}, ${variantWords(a.variant)}`], [t('restore.signed'), a.signed ?? '?'], [t('restore.download'), formatBytes(a.size)],
        [t('restore.image'), a.imageBytes === null ? t('restore.image.later') : formatBytes(a.imageBytes)],
        [t('restore.needs'), a.minBytes === null ? t('restore.image.later') : t('restore.needs.value', { size: formatBytes(a.minBytes) })],
      ]} />}
      {f.armbianTooBig && <Alert isInline variant="danger" title={t('restore.tooBig', { need: formatBytes(a!.minBytes!), have: formatBytes(b.emmc!.bytes) })} />}
      {!local && <Content component="p">{t('restore.checks')}</Content>}
      <Content component="p"><Button variant="link" isInline component="a" href={ARMBIAN_RESTORE[b.id]!.page} target="_blank">{t('restore.armbianPage')}</Button></Content>
    </>
  );
}

// --- the maker's system ---------------------------------------------------------
function FactoryFile({ amount }: StepProps) {
  const { t, lang, msg } = useI18n();
  const { c, j: { facts: f }, factory } = useJobView(), b = f.board!, x = c.factory, card = c.task === 'factory-card';
  const page = card ? b.factoryCard?.page : b.factoryPage;
  const group = (
    <>
      {card ? <Alert isInline variant="info" id="factory-card-boot" title={t('sd.factory.title', { board: b.name })}>{t(`sd.factory.${b.id}`)}</Alert> : <Content component="p" className="muted">{t('restore.factory.emmcOnly')}</Content>}
      <Content component="p">{t(`restore.factory.${b.id}`)}{between(t(`restore.factory.${b.id}`))}<Button variant="link" isInline component="a" href={lang === 'en' ? page?.en : page?.zh} target="_blank">{t('restore.factory.where')}</Button></Content>
      <Flex><FlexItem><Button variant="secondary" id="choose-factory" onClick={() => { void factory.choose(); }}>{t('restore.factory.choose')}</Button></FlexItem></Flex>
      {factory.error && <Alert isInline variant="danger" title={factory.error} />}
      {x && <FactList label={t('restore.factory.choose')} rows={[
        [t('restore.file'), `${x.fileName}, ${formatBytes(x.size)}`],
        [t('restore.factory.chip'), x.loaderChip && x.loaderChip !== x.chip ? `${x.chip} (loader ${x.loaderChip})` : x.chip],
        [t('restore.factory.model'), [x.manufacturer, x.model].filter(Boolean).join(' ') || '?'],
        [t('restore.factory.version'), `${x.version}, ${x.released}`],
        [t('restore.factory.parts'), x.partitions.map((p) => `${p.name} (${formatBytes(p.bytes)})`).join(', ')],
        [t('restore.factory.md5'), t(x.hasMd5 ? 'restore.factory.md5.yes' : 'restore.factory.md5.no')],
        ...(card ? [[t('restore.factory.card'), t('restore.factory.card.value', { size: formatBytes(x.cardBytes) })] as [string, string]] : []),
      ]} />}
      {x?.refuse && <Alert isInline variant="danger" title={t(card ? 'restore.factory.refused.card' : 'restore.factory.refused')}>{msg(x.refuse)}</Alert>}
    </>
  );
  return amount === 'basic' ? <FormGroup fieldId="s-factory" label={t(`s.what.${c.task}`)}>{group}</FormGroup> : group;
}

// --- the firmware -----------------------------------------------------------------
function UpdateShort() {
  const { t } = useI18n();
  const { c, j: { facts: f }, upgrade: u } = useJobView(), x = c.upgrade;
  return (
    <FormGroup fieldId="s-upgrade" label={t('s.what.upgrade')}>
      {u.error && !x ? <Alert isInline variant="danger" id="s-upgrade-failed" title={u.error} actionLinks={<Button variant="link" isInline onClick={() => { void u.load('release'); }}>{t('task.retry')}</Button>} />
        : <Content component="p">{x ? t('s.upgrade.info', { version: x.version ?? x.origin }) : t(f.releases && f.firmwareUnknown ? 'list.wait' : 's.upgrade.loading')}{u.loading && u.note && <><br />{u.note}</>}</Content>}
    </FormGroup>
  );
}

function UpdateFull() {
  const { t } = useI18n();
  const { c, j: { facts: f }, upgrade: u } = useJobView(), x = c.upgrade;
  return (
    <>
      <Alert isInline variant="info" title={t('upgrade.kept.title')}>{t('upgrade.kept.text')}</Alert>
      <Card isPlain>
        <CardTitle>{t('upgrade.card')}</CardTitle>
        <CardBody>
          <Stack hasGutter>
            {u.loading && <Content component="p">{t('upgrade.loading')}{u.note && <><br />{u.note}</>}</Content>}
            {u.error && <Alert isInline variant="danger" title={u.error} />}
            {x && <FactList label={t('upgrade.card')} rows={[
              [t('upgrade.installed'), t('upgrade.installed.value')], [t('upgrade.new'), `${x.version ?? t('upgrade.noVersion')} (${x.origin})`], [t('upgrade.for'), x.dt],
              [t('upgrade.settingsAt'), t('upgrade.settingsAt.value', { lba: x.nvdataLba, n: x.nvdataSectors })],
            ]} />}
            <Flex spaceItems={{ default: 'spaceItemsMd' }}>
              <FlexItem><Button variant="secondary" isDisabled={u.loading || !f.firmware} onClick={() => { void u.load('release'); }}>{t('upgrade.useRelease', { tag: f.firmwareTag })}</Button></FlexItem>
              <FlexItem><Button variant="secondary" isDisabled={u.loading} onClick={() => { void u.load('file'); }}>{t('upgrade.useFile')}</Button></FlexItem>
            </Flex>
          </Stack>
        </CardBody>
      </Card>
    </>
  );
}

/** A firmware write with nothing to choose: which release it is, or what it waits for. */
function ReleaseFirmware() {
  const { t } = useI18n();
  const { c, j: { facts: f }, say } = useJobView(), b = f.board!, target = targetOf(f);
  if (b.otherUefi && target) return (
    <FormGroup fieldId="s-upgrade" label={say(firmwareText(b, target, 'label'))}>
      <Content component="p" id="s-fw-other">{f.other ? `${f.other.project} ${f.other.tag}, ${f.other.file}` : !f.releases ? t('s.upgrade.loading') : f.otherUnknown ? t('list.wait') : t('why.firmware.other', { project: b.otherUefi.project })}</Content>
      {b.otherUefi.layout === 'rk356x' && <Hint variant="warning">{t('fw.other.limit')}</Hint>}
    </FormGroup>
  );
  return c.task === 'uefi-keep' ? (
    <FormGroup fieldId="s-upgrade" label={t('s.what.upgrade')}>
      <Content component="p">{f.firmware ? t('s.upgrade.info.spi', { version: f.firmwareTag }) : !f.releases ? t('s.upgrade.loading') : t(f.firmwareUnknown ? 'list.wait' : 'why.firmware')}</Content>
    </FormGroup>
  ) : null;
}

/** The form around the controls of a page. */
export const Controls = ({ children, ...more }: { children: React.ReactNode; className?: string; id?: string }) => <Form onSubmit={(e) => e.preventDefault()} {...more}>{children}</Form>;
