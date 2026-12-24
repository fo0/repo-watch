import { describe, expect, it } from 'vitest';
import { menuCorner } from './menuPlace';

const panel = { left: 0, top: 0, right: 360, bottom: 560 };
const size = { width: 200, height: 80 };
const row = (top: number) => ({ left: 14, top, right: 346, bottom: top + 34 });

describe('menuCorner', () => {
  it('opens under its owner, right edges aligned', () => {
    expect(menuCorner(panel, row(100), size, null)).toEqual({
      left: 146,
      top: 138,
    });
  });
  it('opens at the pointer', () => {
    expect(menuCorner(panel, row(100), size, { x: 40, y: 110 })).toEqual({
      left: 40,
      top: 110,
    });
  });
  it('opens upwards when there is no room below', () => {
    expect(menuCorner(panel, row(500), size, null).top).toBe(416);
    expect(menuCorner(panel, row(500), size, { x: 40, y: 510 }).top).toBe(430);
  });
  it('stays inside the panel', () => {
    expect(menuCorner(panel, row(100), size, { x: 340, y: 110 }).left).toBe(
      152,
    );
    // An owner taller than the panel leaves no room on either side.
    const tall = { ...row(-40), bottom: 700 };
    expect(menuCorner(panel, tall, size, null).top).toBe(8);
  });
});
