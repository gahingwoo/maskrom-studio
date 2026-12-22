// The app's WoA worker with a pretend TaishanPi 3M that is listed on USB but
// does not answer (an attempt before it was interrupted), for
// scripts/electron-retry-e2e.mjs. Never part of the app.
import { FakeBoard } from '../fake-rockchip';

const board = new FakeBoard({ storages: { 1: 62008590336 }, defaultStorage: 1, silent: Infinity });
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });

await import('../../src/woa/woa-worker');
