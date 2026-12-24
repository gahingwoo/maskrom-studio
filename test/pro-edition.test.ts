import { describe, expect, it } from 'vitest';
import { proEdition } from '../src/job/choose';

describe('which edition is Windows Pro', () => {
  const zh = [
    { name: 'Windows 11 家庭版', editionId: 'Core' },
    { name: 'Windows 11 教育版', editionId: 'Education' },
    { name: 'Windows 11 专业教育版', editionId: 'ProfessionalEducation' },
    { name: 'Windows 11 专业工作站版', editionId: 'ProfessionalWorkstation' },
    { name: 'Windows 11 专业版', editionId: 'Professional' },
  ];
  it('finds Pro in a Chinese image by its EditionID', () => {
    expect(proEdition(zh)?.name).toBe('Windows 11 专业版');
  });
  it('falls back to the name, English or Chinese, when the image gives no EditionID', () => {
    expect(proEdition(zh.map((e) => ({ name: e.name })))?.name).toBe('Windows 11 专业版');
    expect(proEdition([{ name: 'Windows 11 Home' }, { name: 'Windows 11 Pro for Workstations' }, { name: 'Windows 11 Pro Education' }, { name: 'Windows 11 Pro' }])?.name).toBe('Windows 11 Pro');
    expect(proEdition([{ name: 'Windows 11 專業版', editionId: '' }])?.name).toBe('Windows 11 專業版');
  });
  it('does not take another edition for Pro', () => {
    expect(proEdition([{ name: 'Windows 11 Home', editionId: 'Core' }, { name: 'Windows 11 Pro N', editionId: 'ProfessionalN' }])).toBeUndefined();
    expect(proEdition([{ name: 'Windows 11 专业工作站版' }, { name: 'Windows 11 家庭版' }])).toBeUndefined();
  });
});
