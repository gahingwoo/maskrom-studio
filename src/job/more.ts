// The group "More boards" on the board page: which of them have something to
// offer on this computer now.

import { feature, shown, type FeatureId } from '../shared/features';
import { MORE_BOARDS, type WoaBoard } from '../woa/boards';
import { here } from './facts';
import type { World } from './types';

const HAVE: FeatureId[] = ['firmware', 'firmware-keep', 'firmware-card'];

/** In the order of the page. A board without an image in any release is not there; one whose list could not be read is, and says so. */
export function moreBoards(w: World): WoaBoard[] {
  const h = here(w), r = w.releases;
  return MORE_BOARDS.filter((b) => HAVE.some((id) => shown(feature(id, b.id, h))) && (!!r?.boardUefi?.[b.id] || !!r?.lists.uefi[b.id]?.failed));
}
