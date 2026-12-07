import { expect } from '@playwright/test';
import { test } from './fixtures';
import { openTitle } from './flows';

test('webgl probe', async ({ page, browserName }) => {
  await openTitle(page);
  const probe = await page.evaluate(() => {
    const gl =
      document.createElement('canvas').getContext('webgl2') ??
      document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      phaserRenderer: window.__game?.renderer.type,
      context: gl ? String(gl.getParameter(gl.VERSION)) : 'none',
      glRenderer: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'n/a',
    };
  });
  const line = `WEBGL-PROBE ${browserName}: phaserRenderer=${probe.phaserRenderer} (2=WebGL,1=Canvas) context=${probe.context} glRenderer=${probe.glRenderer}`;
  console.log(line);
  test.info().annotations.push({ type: 'webgl-probe', description: line });
  expect(probe.phaserRenderer, line).toBe(2);
});
