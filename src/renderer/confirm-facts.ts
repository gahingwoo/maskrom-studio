// What the question before a write says, put into words (confirm.tsx shows it).
import type { ReactNode } from 'react';
import type { HelpId } from './messages-help';
import { cleanText } from '../ai/protocol';
import { sentences } from '../shared/i18n';

/** Name, value, and the question mark beside the name. */
export type Row = [string, ReactNode, HelpId?];

/** A name is said once: values of rows with the same name stand together under it. */
export function oncePerName(rows: Row[]): Row[] {
  const out: Row[] = [];
  for (const r of rows) {
    const there = out.find((x) => x[0] === r[0]);
    if (!there) out.push([...r]);
    else if (there[1] !== r[1]) there[1] = typeof there[1] === 'string' && typeof r[1] === 'string' ? sentences(there[1], r[1]) : [there[1], ' ', r[1]];
  }
  return out;
}

/**
 * A partition's name as the question shows it. Whoever made the disk chose it: one line, nothing hidden or turned
 * round, cut, and in quotes unless it is a plain word, so that it cannot pass for a sentence of the app.
 */
export function partName(raw: string): string {
  const s = cleanText(String(raw).replace(/\s+/g, ' '), 36).trim();
  return /^[\w.-]*$/.test(s) ? s : `"${s.replace(/"/g, "'")}"`;
}

/** The partitions a person would miss, the largest first; firmware and start partitions are nobody's files. */
export function whatIsThere(parts: Array<{ name: string; bytes: number }>): string[] {
  const own = parts.filter((p) => p.bytes >= 1e9 && !/^(firmware|uboot|u-boot|loader\d?|trust|efi|esp|boot|misc|recovery)$/i.test(p.name.trim()));
  const names = own.sort((a, b) => b.bytes - a.bytes).map((p) => (/^(basic data partition|windows)$/i.test(p.name.trim()) ? 'Windows' : partName(p.name))).filter(Boolean);
  return [...new Set(names)].slice(0, 3);
}

/** A long path with its middle left out: where it begins and the folder it ends in stay. */
export const shortPath = (p: string, max = 48): string => (p.length <= max ? p : `${p.slice(0, Math.floor(max / 3))}...${p.slice(p.length - (max - 3 - Math.floor(max / 3)))}`);
