import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { EXTENSION_INSTALL_URL } from '../web/src/content/links.js';
import { INSTALL_THANK_YOU_URL, UNINSTALL_CONFIRMATION_URL } from '../src/shared/site.js';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('extension lifecycle URLs target the published BetterQuest site', () => {
  assert.equal(INSTALL_THANK_YOU_URL, 'https://betterquest.iexdevs.com/thank-you');
  assert.equal(UNINSTALL_CONFIRMATION_URL, 'https://betterquest.iexdevs.com/uninstall');
  assert.match(EXTENSION_INSTALL_URL, /^https:\/\/chromewebstore\.google\.com\/detail\/betterquest\//);
});

test('background wires install and uninstall lifecycle pages', async () => {
  const background = await read('src/background/index.ts');

  assert.match(background, /chrome\.runtime\.onInstalled\.addListener/);
  assert.match(background, /details\.reason !== 'install'/);
  assert.match(background, /chrome\.tabs\.create\(\{ url: INSTALL_THANK_YOU_URL, active: true \}\)/);
  assert.match(background, /chrome\.runtime\.setUninstallURL\(UNINSTALL_CONFIRMATION_URL/);
});

test('lifecycle pages use polished React Bits compositions and concise actions', async () => {
  const page = await read('web/src/pages/LifecyclePage.tsx');

  for (const component of ['AnimatedContent', 'BlurText', 'PixelCard']) {
    assert.match(page, new RegExp(component));
  }
  assert.match(page, /Thanks for installing/);
  assert.match(page, /You're ready for Quest\./);
  assert.match(page, /Sorry to see you go\./);
  assert.match(page, /Open Quest/);
  assert.match(page, /Reinstall BetterQuest/);
  assert.match(page, /Send feedback/);
  assert.match(page, /What you lose/);
  assert.match(page, /LossIsoScene/);
  assert.match(page, /lifecycle-loss-list/);
  assert.match(page, /lifecycle-loss-stream-fill/);
  assert.match(page, /iso-scene-part--assignments/);
  assert.match(page, /iso-scene-part--streaks/);
  assert.match(page, /iso-scene-part--notes/);
  assert.match(page, /iso-scene-part--tools/);
  assert.match(page, /Assignment deadlines and progress/);
  assert.match(page, /Streaks and freezes/);
  assert.match(page, /Saved questions/);
  assert.doesNotMatch(page, /—|–/);
  assert.doesNotMatch(page, /status-dot|className="pulse"/);
  assert.doesNotMatch(page, /Runs only on Quest student pages|Never submits answers|Sign in as usual|Reinstalling starts fresh|No extra account or setup needed/);
});

test('thank-you and uninstall documents are crawlable and concise', async () => {
  const thankYou = await read('web/thank-you/index.html');
  const uninstall = await read('web/uninstall/index.html');

  assert.match(thankYou, /<title>Installed \| BetterQuest<\/title>/);
  assert.match(thankYou, /You're ready for Quest\./);
  assert.match(thankYou, /https:\/\/quest\.cns\.utexas\.edu\/student\//);
  assert.match(uninstall, /<title>Removed \| BetterQuest<\/title>/);
  assert.match(uninstall, /Sorry to see you go\./);
  assert.match(uninstall, /chromewebstore\.google\.com\/detail\/betterquest\/haifocmambbdnmklhpjaclhehcmfhpoj/);
  assert.doesNotMatch(`${thankYou}\n${uninstall}`, /—|–/);
});

test('pixel cards render one static frame when reduced motion is requested', async () => {
  const pixelCard = await read('web/src/bits/PixelCard.tsx');

  assert.match(pixelCard, /prefers-reduced-motion: reduce/);
  assert.match(pixelCard, /reduceMotion\.matches[\s\S]*drawFrame\(false\)/);
  assert.match(pixelCard, /reduceMotion\.addEventListener\('change', startMotion\)/);
});

test('site routing and lifecycle CSS respect clean paths and viewport boundaries', async () => {
  const config = await read('web/vite.config.ts');
  const styles = await read('web/src/styles.css');

  assert.match(config, /'\/thank-you': '\/thank-you\/index\.html'/);
  assert.match(config, /'\/uninstall': '\/uninstall\/index\.html'/);
  assert.match(config, /thankYou: resolve\(__dirname, 'thank-you\/index\.html'\)/);
  assert.match(config, /uninstall: resolve\(__dirname, 'uninstall\/index\.html'\)/);
  assert.match(styles, /\.lifecycle-main[\s\S]*overflow: clip/);
  assert.match(styles, /@keyframes lifecycle-iso-scene-float/);
  assert.match(styles, /@keyframes lifecycle-iso-focus-assignments/);
  assert.match(styles, /@keyframes lifecycle-iso-focus-streaks/);
  assert.match(styles, /@keyframes lifecycle-iso-focus-notes/);
  assert.match(styles, /@keyframes lifecycle-iso-focus-tools/);
  assert.match(styles, /@keyframes lifecycle-loss-liquid-cycle/);
  assert.match(styles, /@keyframes lifecycle-loss-stream-cycle/);
  assert.match(styles, /\.lifecycle-loss-stream-fill/);
  assert.match(styles, /\.lifecycle-loss-list li:nth-child\(4\) \{ --loss-delay: 9\.6s; \}/);
  assert.match(styles, /\.lifecycle-loss-list/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.iso-scene-part[\s\S]*animation: none !important/);
  assert.match(styles, /\.lifecycle-grid[\s\S]*width: min\(1180px, calc\(100% - 3rem\)\)/);
  assert.match(styles, /@media \(max-width: 640px\)[\s\S]*\.lifecycle-actions[\s\S]*flex-direction: column/);
});
