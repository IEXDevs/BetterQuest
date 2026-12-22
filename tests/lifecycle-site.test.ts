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

  for (const component of ['AnimatedContent', 'BlurText', 'PixelCard', 'LiquidEther']) {
    assert.match(page, new RegExp(component));
  }
  assert.match(page, /Installed/);
  assert.match(page, /You're ready for Quest\./);
  assert.match(page, /Bring your Quest tools back\./);
  assert.match(page, /Open Quest/);
  assert.match(page, /Reinstall BetterQuest/);
  assert.doesNotMatch(page, /Send feedback/);
  assert.match(page, /What you lose/);
  assert.match(page, /What you get/);
  assert.match(page, /QuestStage/);
  const stage = await read('web/src/components/QuestStage.tsx');
  assert.ok(page.includes('FEATURES[cycle.activeIndex]?.key'));
  assert.ok(stage.includes('data-removed={removed}'));
  for (const part of ['quest-streak', 'quest-slip', 'quest-bookmark', 'quest-date', 'quest-knob']) {
    assert.ok(stage.includes(part));
  }
  assert.ok(stage.includes('quest-link'));
  assert.ok(!stage.includes('quest-fire'));
  assert.match(page, /key: 'deadlines'/);
  assert.match(page, /key: 'streaks'/);
  assert.match(page, /key: 'saved'/);
  assert.match(page, /key: 'calendar'/);
  assert.match(page, /key: 'tools'/);
  assert.ok(page.includes("removed={kind === \"uninstall\"}"));
  assert.match(page, /VaseMarker/);
  assert.match(page, /vase-liquid/);
  assert.doesNotMatch(page, /vase-wave/);
  assert.match(page, /lifecycle-bullets/);
  assert.match(page, /bullet-stream-liquid/);
  assert.doesNotMatch(page, /bullet-stream-drop/);
  assert.match(page, /readStillCycle/);
  assert.match(page, /timeline-pause/);
  assert.match(page, /QUEST_STUDENT_URL = 'https:\/\/quest\.cns\.utexas\.edu\/student\/'/);
  assert.match(page, /primaryHref: EXTENSION_INSTALL_URL/);
  assert.doesNotMatch(page, /—|–/);
  assert.doesNotMatch(page, /status-dot|className="pulse"/);
});

test('install page asks the user to pin, keep it on, and use Quest', async () => {
  const page = await read('web/src/pages/LifecyclePage.tsx');

  assert.match(page, /Pin BetterQuest to Chrome/);
  assert.match(page, /puzzle-piece menu/);
  assert.match(page, /Keep BetterQuest on/);
  assert.match(page, /It runs automatically on Quest student pages/);
  assert.match(page, /Sign in to Quest/);
  assert.match(page, /Use your usual UT account/);
});

test('uninstall page spells out detailed losses and the reinstall reason', async () => {
  const page = await read('web/src/pages/LifecyclePage.tsx');

  assert.match(page, /Check each course separately for due dates\./);
  assert.match(page, /Daily streak tracking and freezes stop\./);
  assert.match(page, /Bookmarks and private notes leave the Quest view\./);
  assert.match(page, /Google Calendar stops receiving deadline updates\./);
  assert.match(page, /Quest returns to its usual theme and PDF viewer\./);
  assert.match(page, /Use your existing Quest sign-in\./);
});

test('thank-you and uninstall documents are crawlable and concise', async () => {
  const thankYou = await read('web/thank-you/index.html');
  const uninstall = await read('web/uninstall/index.html');

  assert.match(thankYou, /<title>Installed \| BetterQuest<\/title>/);
  assert.match(thankYou, /You're ready for Quest\./);
  assert.match(thankYou, /Pin BetterQuest to Chrome/);
  assert.match(thankYou, /Keep BetterQuest on/);
  assert.match(thankYou, /https:\/\/quest\.cns\.utexas\.edu\/student\//);
  assert.match(uninstall, /<title>Removed \| BetterQuest<\/title>/);
  assert.match(uninstall, /Bring your Quest tools back\./);
  assert.match(uninstall, /Reinstall BetterQuest/);
  assert.match(uninstall, /Bookmarks and private notes leave the Quest view\./);
  assert.match(uninstall, /chromewebstore\.google\.com\/detail\/betterquest\/haifocmambbdnmklhpjaclhehcmfhpoj/);
  assert.doesNotMatch(`${thankYou}\n${uninstall}`, /—|–/);
});

test('pixel cards render one static frame when reduced motion is requested', async () => {
  const pixelCard = await read('web/src/bits/PixelCard.tsx');

  assert.match(pixelCard, /prefers-reduced-motion: reduce/);
  assert.match(pixelCard, /reduceMotion\.matches[\s\S]*drawFrame\(false\)/);
  assert.match(pixelCard, /reduceMotion\.addEventListener\('change', startMotion\)/);
});

test('lifecycle motion controls are accessible and the scene truly pauses', async () => {
  const page = await read('web/src/pages/LifecyclePage.tsx');
  const styles = await read('web/src/styles.css');
  const blurText = await read('web/src/bits/BlurText.tsx');
  const animatedContent = await read('web/src/bits/AnimatedContent.tsx');
  const liquidEther = await read('web/src/bits/LiquidEther.tsx');
  const pixelCard = await read('web/src/bits/PixelCard.tsx');

  assert.ok(page.includes('aria-controls={stepsId}'));
  assert.ok(page.includes("aria-current={marker.active ? 'step' : undefined}"));
  assert.ok(page.includes('data-paused={paused ? \'true\' : \'false\'}'));
  assert.match(page, /colors="#0b0913,#11101b,#171223,#211838,#2d2150"[\s\S]{0,60}paused=\{paused\}/);
  assert.match(page, /<LiquidEther[\s\S]{0,260}paused=\{paused\}/);
  assert.match(page, /new URLSearchParams\(window\.location\.search\)\.get\('at'\)/);
  assert.match(styles, /\.timeline-pause\[data-paused="true"\]/);
  assert.match(styles, /@container stage \(width < 33rem\)/);
  assert.match(styles, /\.lifecycle-cta:focus-visible \{ outline: 2px solid #e9d5ff; outline-offset: 4px; \}/);
  assert.match(styles, /html\[data-theme="light"\] \.lifecycle-cta:focus-visible \{ outline-color: #4c1d95; \}/);
  assert.ok(styles.includes('.lifecycle-visual.is-paused .quest-model * { animation-play-state: paused !important; }'));
  assert.match(blurText, /window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/);
  assert.match(animatedContent, /prefers-reduced-motion: reduce[\s\S]*visibility: 'visible'/);
  assert.match(liquidEther, /pausedRef/);
  assert.match(pixelCard, /pausedRef/);
});

test('lifecycle step list supports roving keyboard navigation and a rolling step counter', async () => {
  const page = await read('web/src/pages/LifecyclePage.tsx');
  const roll = await read('web/src/components/RollingStepCount.tsx');
  const styles = await read('web/src/styles.css');

  assert.match(page, /tabIndex=\{rovingIndex === index \? 0 : -1\}/);
  assert.match(page, /onKeyDown=\{handleListKeys\}/);
  assert.match(page, /event\.key === 'ArrowDown'/);
  assert.match(page, /event\.key === 'ArrowUp'/);
  assert.match(page, /event\.key === 'Home'/);
  assert.match(page, /event\.key === 'End'/);
  assert.match(page, /RollingStepCount/);
  assert.match(page, /readStaticCycle\(count, index\)/);
  assert.match(page, /readStaticCycle\(count, -1\)/);
  assert.match(roll, /cubic-bezier\(\.65,0,\.25,1\)/);
  assert.match(roll, /visually-hidden/);
  assert.match(styles, /\.roll-slot/);
  assert.match(styles, /font-variant-numeric: tabular-nums/);
  assert.match(styles, /@media \(hover: hover\)/);
});

test('lifecycle timeline stops its frame loop while paused', async () => {
  const page = await read('web/src/pages/LifecyclePage.tsx');

  assert.match(page, /if \(paused\) return;/);
  assert.match(page, /\[count, reducedMotion, frozenAt, paused\]/);
});

test('site routing and lifecycle CSS respect clean paths and viewport boundaries', async () => {
  const config = await read('web/vite.config.ts');
  const styles = await read('web/src/styles.css');

  assert.match(config, /'\/thank-you': '\/thank-you\/index\.html'/);
  assert.match(config, /'\/uninstall': '\/uninstall\/index\.html'/);
  assert.match(config, /thankYou: resolve\(__dirname, 'thank-you\/index\.html'\)/);
  assert.match(config, /uninstall: resolve\(__dirname, 'uninstall\/index\.html'\)/);
  assert.match(styles, /\.lifecycle-main[\s\S]*overflow: clip/);
  assert.match(styles, /\.lifecycle-stage/);
  assert.match(styles, /@keyframes crumble-bit/);
  assert.match(styles, /data-assemble="true"[\s\S]*?crumble-bit .*reverse both/);
  assert.match(styles, /crumble-cell .*reverse both/);
  assert.ok(styles.includes('mask-image: url("#quest-loss")'));
  assert.doesNotMatch(styles, /vase-wave/);
  assert.match(styles, /\.vase-liquid/);
  assert.match(styles, /\.bullet-stream-liquid/);
  assert.match(styles, /--marker-w: 2\.2rem/);
  assert.match(styles, /\.lifecycle-bullets/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.quest-model[\s\S]*animation: none !important/);
  assert.match(styles, /\.lifecycle-grid[\s\S]*width: min\(1320px, calc\(100% - 3rem\)\)/);
  assert.match(styles, /@media \(width < 40em\)[\s\S]*\.lifecycle-actions[\s\S]*flex-direction: column/);
});
