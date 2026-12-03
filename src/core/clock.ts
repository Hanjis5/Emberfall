// The ONLY time source for game logic (energy regen, cooldowns, daily reset, shop timers). Never call Date.now() elsewhere.
export interface Clock { now(): number }
export const systemClock: Clock = { now: () => Date.now() };

/** Server-synced clock: call `sync(serverNowMs)` after any API response. */
export class OffsetClock implements Clock {
  private offset = 0;
  constructor(private base: Clock = systemClock) {}
  sync(serverNow: number): void { this.offset = serverNow - this.base.now(); }
  now(): number { return this.base.now() + this.offset; }
}
export class FakeClock implements Clock { constructor(public t = 0) {} now() { return this.t; } advance(ms: number) { this.t += ms; } }

/** Device UTC offset in minutes (e.g. +120). Used only to place the free-refill windows on the player's local clock. */
export const localOffsetMin = (): number => -new Date(systemClock.now()).getTimezoneOffset();
