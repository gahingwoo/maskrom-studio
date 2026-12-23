// What the pretend release's images support: the recorded FEATURES.json of a release (firmware-features.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFeatures, type ReleaseFeatures } from '../src/woa/firmware-features';
export const featuresFromRelease = (): ReleaseFeatures => ({ from: 'release', boards: parseFeatures(readFileSync(join(__dirname, 'fixtures', 'edk2-features.json'), 'utf8')) }) as ReleaseFeatures;
