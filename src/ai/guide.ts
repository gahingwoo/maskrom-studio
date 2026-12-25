// What an assistant is told about this server before the first call (the MCP
// "instructions", from ai/texts.json), the notes added to answers where they
// help (hints, same file), and the prompt "flash_board". The steps for each
// board are not here but in get_connection_steps, from the same texts as the
// app's pages.
import texts from '../../ai/texts.json';
import type { Lang } from '../shared/i18n';

export const GUIDE: string = texts.instructions;
/** The longer rules: how to talk and the way to a finished board. Given with an assistant's first get_status, because some clients cut the instructions. */
export const GUIDE_MORE: string = texts.guide;
export const HINTS = texts.hints;

/** Buttons and pages these texts name in both languages, "允许 (Allow)", as the app has them (renderer/messages*.ts; compared in test/ai-language.test.ts). */
export const NAMES: Array<[zh: string, en: string]> = [
  ['允许 AI 助手协助', 'Let an AI assistant help'], ['修复板子上的 Windows', 'Repair Windows on the board'], ['选择 Windows 文件', 'Choose the Windows file'], ['重新允许请求', 'Allow requests again'], ['开发板现在的位置', 'The board is at'],
  ['启动日志', 'Boot log'], ['报告问题', 'Report a problem'], ['允许读取', 'Let it read'], ['AI 助手', 'AI assistant'], ['不开始', 'Do not start'], ['开始', 'Start'], ['允许', 'Allow'], ['取消', 'Cancel'], ['停止', 'Stop'], ['打开', 'Open'], ['帮助', 'Help'],
];
/** The text for an app in this language: only the names the person sees. */
export const inLang = (text: string, lang: Lang): string => NAMES.reduce((s, [zh, en]) => s.replaceAll(`${zh} (${en})`, lang === 'en' ? en : zh), text);
/** In which language to answer: that of the app, unless the person writes in another. */
export const ANSWER_IN: Record<Lang, string> = {
  en: 'Answer in English, unless the person writes in another language. The app is in English.',
  'zh-CN': '请用简体中文回答，除非使用者用其他语言写。应用的界面是简体中文。',
};
/** The instructions at the start of a connection. */
export const guideIn = (lang: Lang): string => { const [first, ...rest] = inLang(GUIDE, lang).split('\n\n'); return [first, ANSWER_IN[lang], ...rest].join('\n\n'); };
/** The skill file (resources/assistant/SKILL.md) to copy: the language right below its heading. */
export const skillIn = (skill: string, lang: Lang): string => inLang(skill, lang).replace(/^# .*$/m, (heading) => `${heading}\n\n${ANSWER_IN[lang]}`);

export const PROMPT = {
  name: 'flash_board',
  title: 'Set up a board with me',
  description: 'Guides you through installing Windows, Armbian or the boot firmware on a Rockchip board.',
  text: 'Please help me set up my Rockchip board with Maskrom Studio. I am new to this. Start with get_status, then ask me which board I have and what I want on it, and guide me one step at a time.',
};
