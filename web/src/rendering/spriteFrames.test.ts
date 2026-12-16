import { describe, it, expect, vi } from 'vitest';
import { firstNonBaseFrame } from './spriteFrames';

function fakeScene(frames: Record<string, unknown>) {
  return {
    textures: { get: () => ({ frames }) },
  } as never;
}

describe('firstNonBaseFrame', () => {
  it('returns the one real frame name, skipping __BASE', () => {
    const scene = fakeScene({ __BASE: {}, 'Fighter #Blue.aseprite': {} });
    expect(firstNonBaseFrame(scene, 'unit_fighter_blue')).toBe('Fighter #Blue.aseprite');
  });

  it('reads the texture once per key', () => {
    const get = vi.fn(() => ({ frames: { __BASE: {}, 'King #Red.aseprite': {} } }));
    const scene = { textures: { get } } as never;
    firstNonBaseFrame(scene, 'unit_king_red');
    expect(firstNonBaseFrame(scene, 'unit_king_red')).toBe('King #Red.aseprite');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('throws when only __BASE exists', () => {
    const scene = fakeScene({ __BASE: {} });
    expect(() => firstNonBaseFrame(scene, 'broken')).toThrow(/no real frame/);
  });
});
