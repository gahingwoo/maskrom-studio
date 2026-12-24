// What an assistant is told about this server before the first call (the MCP
// "instructions", from ai/texts.json), the notes added to answers where they
// help (hints, same file), and the prompt "flash_board". The steps for each
// board are not here but in get_connection_steps, from the same texts as the
// app's pages.
import texts from '../../ai/texts.json';

export const GUIDE: string = texts.instructions;
/** The longer rules: how to talk and the way to a finished board. Given with an assistant's first get_status, because some clients cut the instructions. */
export const GUIDE_MORE: string = texts.guide;
export const HINTS = texts.hints;

export const PROMPT = {
  name: 'flash_board',
  title: 'Set up a board with me',
  description: 'Guides you through installing Windows, Armbian or the boot firmware on a Rockchip board.',
  text: 'Please help me set up my Rockchip board with Maskrom Studio. I am new to this. Start with get_status, then ask me which board I have and what I want on it, and guide me one step at a time.',
};
