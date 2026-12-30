// CI only (scripts/drive-memory-ci.ts): the drives of the test in place of this computer's.
import { readFileSync } from 'node:fs';

export const list = async (): Promise<unknown[]> => JSON.parse(readFileSync('/tmp/drives.json', 'utf8')) as unknown[];
