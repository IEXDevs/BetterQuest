// Focused LOCAL browser probe, not the full test suite. Start serve.mjs first.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const profile = mkdtempSync(join(tmpdir(), 'betterquest-frq-'));
const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
let socket, browserPort;
const pending = new Map(); let sequence = 0;
const errors = [];
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
  return response.result.value;
};
async function waitFor(expression) {
  for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await delay(100); }
  throw new Error(`Timed out: ${expression}\n${errors.join('\n')}\n${await evaluate(`document.body.innerText.slice(-2000)`)}\n${await evaluate(`${shadow}?.textContent?.slice(-600)`)}`);
}
const shadow = `document.querySelector('[data-betterquest="interactive-pdf"]')?.shadowRoot`;
const rail = `document.querySelector('[data-betterquest="assessment-rail"]')?.shadowRoot`;
const editor = `${rail}?.querySelector('.free-response[data-question="23"]')`;
const editorArea = `${editor}?.querySelector('textarea')`;
async function openEditable(query = '') {
  await send('Page.navigate', { url: `http://127.0.0.1:4179/student/instances/show?instance=courseuserassignment_900023${query}` });
  await waitFor(`${editor} && ${shadow}.querySelector('.option-hit[data-question="22"]')`);
  assert.equal(await evaluate(`${shadow}.querySelectorAll('.pdf-free-response').length`), 0, 'prose editor must stay out of the PDF');
}
try {
  for (let i = 0; i < 100 && !existsSync(join(profile, 'DevToolsActivePort')); i++) await delay(100);
  browserPort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  const target = await (await fetch(`http://127.0.0.1:${browserPort}/json/new?about:blank`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const item = pending.get(message.id); pending.delete(message.id);
      if (message.error) item?.reject(new Error(message.error.message)); else item?.resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1800, height: 1100, deviceScaleFactor: 1, mobile: false });

  await openEditable();
  assert.equal(await evaluate(`${shadow}.querySelectorAll('.option-hit').length`), 66, '22 three-choice MCQs remain interactive');
  const badgeGeometry = await evaluate(`(() => { const hit=${shadow}.querySelector('.option-hit[data-question="1"]'); const face=hit.querySelector('.option-hit-face'); const hitBox=hit.getBoundingClientRect(); const faceBox=face.getBoundingClientRect(); return { hitWidth:hitBox.width, faceWidth:faceBox.width, faceHeight:faceBox.height }; })()`);
  assert.ok(badgeGeometry.hitWidth > 100, `answer row stays easy to activate, hit width ${badgeGeometry.hitWidth}`);
  assert.ok(badgeGeometry.faceWidth <= 30 && badgeGeometry.faceHeight <= 32, `visible badge hugs the number, got ${badgeGeometry.faceWidth}x${badgeGeometry.faceHeight}`);
  assert.equal(await evaluate(`${editorArea}?.tagName`), 'TEXTAREA');
  mkdirSync('output/frq-debug-evidence', { recursive: true });
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('output/frq-debug-evidence/sidebar-only.png', Buffer.from(shot.data, 'base64'));

  // Selection never submits; the native dropdown remains authoritative.
  await evaluate(`${shadow}.querySelector('.option-hit[data-question="22"]').click()`);
  assert.equal(await evaluate(`document.querySelector('tr[data-id="cuaip_22"] select').value`), '1');
  await waitFor(`document.querySelector('#fixture-report').textContent.includes('native submits: 0')`);

  // The sidebar is the only prose editor and mirrors the native field exactly.
  await evaluate(`(() => { const input=${editorArea}; input.value='21.0833'; input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  assert.equal(await evaluate(`document.querySelector('tr[data-id="cuaip_23"] textarea').value`), '21.0833');
  await evaluate(`${editor}.querySelector('button').click()`);
  await waitFor(`document.querySelector('tr[data-id="cuaip_23"] .status').textContent.trim() === 'Correct'`);
  await waitFor(`!${editor}`);
  await waitFor(`document.querySelector('#fixture-report').textContent.includes('native submits: 1')`);
  assert.equal(await evaluate(`${shadow}.querySelectorAll('.pdf-free-response[data-question="23"],.option-hit[data-question="23"]').length`), 0);

  await evaluate(`document.querySelector('#rerender').click()`);
  await delay(600);
  assert.equal(await evaluate(`${rail}.querySelectorAll('.question[data-question-number="23"]').length`), 1, 'rerendered rows keep one sidebar card');
  assert.equal(await evaluate(`${shadow}.querySelectorAll('.pdf-free-response').length`), 0);

  // Incorrect FRQs stay editable and retry through the same native control.
  await openEditable();
  await evaluate(`document.querySelector('#incorrect').click(); (() => { const input=${editorArea}; input.value='Synthetic retry'; input.dispatchEvent(new Event('input',{bubbles:true})); })(); ${editor}.querySelector('button').click()`);
  await waitFor(`document.querySelector('tr[data-id="cuaip_23"] .status').textContent.trim() === 'Incorrect'`);
  await waitFor(`${editorArea} && !${editorArea}.disabled`);
  assert.equal(await evaluate(`${editor}.querySelector('button').disabled`), false, 'wrong prose remains retryable from the sidebar');

  // Historical completion never generates PDF prose controls or choices for Q23.
  await send('Page.navigate', { url: 'http://127.0.0.1:4179/student/instances/show?instance=courseuserassignment_900023&completed=1' });
  await waitFor(`${shadow}?.querySelector('.option-hit[data-question="22"]') && ${rail}`);
  assert.equal(await evaluate(`${shadow}.querySelectorAll('.pdf-free-response[data-question="23"],.option-hit[data-question="23"]').length`), 0);
  assert.equal(await evaluate(`${rail}.querySelectorAll('.free-response[data-question="23"]').length`), 0, 'completed prose stays a submitted sidebar card');
  await evaluate(`(() => { const row=document.querySelector('tr[data-id="cuaip_23"]'); row.querySelector('textarea').disabled=false; row.querySelector('textarea').value=''; row.querySelector('button').disabled=false; row.querySelector('.status').textContent=''; row.querySelector('.previous').textContent='0 / 3'; })()`);
  await waitFor(`${editorArea} && !${editorArea}.disabled`);

  // Dense pages, following boundaries, and missing boundaries still leave prose in the sidebar.
  for (const layout of ['next', 'tight', 'no-boundary']) await openEditable(`&layout=${layout}`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'PASS: sidebar-only FRQ editing, compact PDF answer badges, native syncing/submission, MCQs, completion refresh, rerender deduplication, incorrect retry, and layout stability', errors }, null, 2));
} finally {
  if (socket?.readyState === WebSocket.OPEN) { try { await send('Browser.close'); } catch {} socket.close(); }
  browser.kill();
}
