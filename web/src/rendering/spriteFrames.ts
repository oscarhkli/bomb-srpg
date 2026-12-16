import type Phaser from 'phaser';

const resolvedFrameCache = new Map<string, string>();

export function firstNonBaseFrame(scene: Phaser.Scene, textureKey: string): string {
  const cached = resolvedFrameCache.get(textureKey);
  if (cached !== undefined) {
    return cached;
  }
  const frames = scene.textures.get(textureKey).frames;
  const frameName = Object.keys(frames).find(name => name !== '__BASE');
  if (frameName === undefined || frameName === '') {
    throw new Error(`Texture "${textureKey}" has no real frame besides '__BASE'`);
  }
  resolvedFrameCache.set(textureKey, frameName);
  return frameName;
}
