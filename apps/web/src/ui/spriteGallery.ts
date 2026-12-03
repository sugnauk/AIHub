/** Dev page: open the dashboard with #sprites to see every avatar frame at 4×. */
import { CONFIG } from '../config';
import { makeReaperSheet, makeSpriteSheet } from '../office/sprites';

export function showSpriteGallery() {
  document.body.innerHTML = '';
  document.body.style.cssText = 'background:#c9b48f;padding:16px;overflow:auto;display:flex;flex-direction:column;gap:16px;align-items:flex-start';
  const show = (src: HTMLCanvasElement, label: string, scale = 4) => {
    const c = document.createElement('canvas');
    c.width = src.width * scale;
    c.height = src.height * scale;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, 0, 0, c.width, c.height);
    c.style.imageRendering = 'pixelated';
    const fig = document.createElement('figure');
    fig.style.margin = '0';
    const cap = document.createElement('figcaption');
    cap.textContent = label;
    cap.style.font = '14px monospace';
    fig.append(cap, c);
    document.body.append(fig);
  };
  for (const a of CONFIG.agents) show(makeSpriteSheet(a.look), `${a.name}: idle, blink, walk×4, sit, type×2, sit-talk, talk (front / back)`);
  show(makeReaperSheet(), 'Reaper: drift×2, beckon×2');
}
