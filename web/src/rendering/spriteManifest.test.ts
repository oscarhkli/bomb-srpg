import { describe, it, expect } from 'vitest';
import neutral from '../../public/assets/sprites/buttons/Button-Neutral.json';
import neutralBW from '../../public/assets/sprites/buttons/Button-Neutral-BW.json';
import move from '../../public/assets/sprites/buttons/Button-Move.json';
import moveBW from '../../public/assets/sprites/buttons/Button-Move-BW.json';
import bomb from '../../public/assets/sprites/buttons/Button-Bomb.json';
import bombBW from '../../public/assets/sprites/buttons/Button-Bomb-BW.json';
import skill from '../../public/assets/sprites/buttons/Button-Skill.json';
import skillBW from '../../public/assets/sprites/buttons/Button-Skill-BW.json';
import { BUTTON_SPRITE_MANIFEST, UNIT_SPRITE_MANIFEST } from './spriteManifest';

function geometry(atlas: typeof neutral) {
  return {
    frames: Object.values(atlas.frames).map(f => ({
      frame: f.frame,
      trimmed: f.trimmed,
      spriteSourceSize: f.spriteSourceSize,
      sourceSize: f.sourceSize,
    })),
    size: atlas.meta.size,
  };
}

describe('grey button assets', () => {
  it.each([
    ['Neutral', neutral, neutralBW],
    ['Move', move, moveBW],
    ['Bomb', bomb, bombBW],
    ['Skill', skill, skillBW],
  ])('%s-BW has the same frame data as the colour export', (_name, colour, grey) => {
    expect(geometry(grey)).toEqual(geometry(colour));
  });

  it.each([
    ['button_neutral_bw', 'Button-Neutral-BW'],
    ['button_label_move_bw', 'Button-Move-BW'],
    ['button_label_bomb_bw', 'Button-Bomb-BW'],
    ['button_label_skill', 'Button-Skill'],
    ['button_label_skill_bw', 'Button-Skill-BW'],
    ['button_label_pray', 'Button-Pray'],
  ])('loads %s from %s', (key, file) => {
    expect(BUTTON_SPRITE_MANIFEST).toContainEqual({
      key,
      png: `buttons/${file}.png`,
      json: `buttons/${file}.json`,
    });
  });
});

describe('Cleric assets', () => {
  it.each([
    ['unit_cleric_blue', 'Cleric-Blue'],
    ['unit_cleric_red', 'Cleric-Red'],
  ])('loads %s from %s', (key, file) => {
    expect(UNIT_SPRITE_MANIFEST).toContainEqual({
      key,
      png: `units/${file}.png`,
      json: `units/${file}.json`,
    });
  });
});
