// What is said when a file the user chose is not the one that was checked any more (helper/file-mark.ts). No I/O:
// the page and the worker recognise the sentence too.
export const changedText = (name: string): string => `"${name}" was replaced or changed after it was checked. Choose it again.`;
export const isChangedText = (s: string): boolean => /^".+" was replaced or changed after it was checked\./.test(s);
