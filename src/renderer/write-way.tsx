// How a board's eMMC is written: "Automatic (USB 3 first)" or "MaskROM
// only". One control for Simple and Advanced mode and for every board; it is
// not there at all until the firmware release has the mode for a board of
// usbdisk/contract.ts.

import { Checkbox, Radio, Stack, StackItem } from '@patternfly/react-core';
import { withHelp } from './help';
import { useI18n } from './i18n';

export type WriteWay = 'auto' | 'maskrom';

/** `shown`: the board shows its storage as a USB disk already; null where the job cannot start from that. */
export function WriteWayPicker({ way, onWay, shown, onShown }: { way: WriteWay; onWay: (w: WriteWay) => void; shown: boolean | null; onShown: (v: boolean) => void }) {
  const { t } = useI18n();
  return (
    <Stack hasGutter role="radiogroup" aria-label={t('way.label')} id="write-way">
      <StackItem>
        <Radio id="way-auto" name="write-way" label={t('way.auto')} description={withHelp(t('way.auto.desc'), 'writeWay')} isChecked={way === 'auto'} onChange={() => onWay('auto')}
          body={way === 'auto' && shown !== null ? <Checkbox id="way-shown" label={t('way.shown')} description={t('way.shown.desc')} isChecked={shown} onChange={(_e, v) => onShown(v)} /> : undefined} />
      </StackItem>
      <StackItem><Radio id="way-maskrom" name="write-way" label={t('way.maskrom')} description={t('way.maskrom.desc')} isChecked={way === 'maskrom'} onChange={() => onWay('maskrom')} /></StackItem>
    </Stack>
  );
}
