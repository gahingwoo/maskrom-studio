// The little of jsdom the page harness uses.
declare module 'jsdom' {
  export class JSDOM {
    constructor(html: string, options?: { url?: string; runScripts?: 'outside-only' | 'dangerously'; pretendToBeVisual?: boolean });
    readonly window: Window & typeof globalThis;
  }
}
