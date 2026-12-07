import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPdfAssessmentWorkspace } from '../src/features/assessment/workspace';
import { createInteractivePdfViewer } from '../src/features/assessment/pdf-viewer';

function completedPage() {
  return new JSDOM('<div id="target"><div id="pdf-frame"><div id="presentation-pdf-frame"><iframe title="Assignment PDF" src="/student/images/problem_pdf?instance=courseuserassignment_1"></iframe></div></div><div id="view-responses-table-id"><table id="instance-table-courseuserassignment_1"><tbody><tr class="instanceitempart" data-id="cuaip_6"><td>6.</td><td>3</td><td class="status">Correct</td><td class="previous">1 / 7</td><td></td></tr></tbody></table></div></div>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1', pretendToBeVisual: true });
}

test('a completed assignment with no verified choice lists still renders its PDF', async () => {
  const dom = completedPage();
  const doc = dom.window.document;
  let viewer: ReturnType<typeof createInteractivePdfViewer> | undefined;
  let renders = 0;
  const workspace = createPdfAssessmentWorkspace(doc.querySelector<HTMLElement>('#target')!, {
    createPdfViewer(container, options) {
      assert.equal(options.optionMaximums.size, 0, 'submitted digit must not fabricate choices');
      viewer = createInteractivePdfViewer(container, { ...options, openDocument: async () => ({
        pageCount: 1, destroy() {}, async renderPage() {
          renders++;
          return { width: 600, height: 800, runs: [{ text: '006', page: 1, top: 50, left: 50, width: 24, height: 12 }] };
        },
      }) });
      return viewer;
    },
  });
  try {
    workspace.reconcile();
    assert.ok(viewer, 'create a viewer even without active answer controls');
    assert.equal(await viewer.ready, true);
    await Promise.resolve();
    assert.equal(renders, 1);
    assert.equal(viewer.element.hidden, false);
    assert.ok(viewer.element.shadowRoot!.querySelector('.page canvas'));
    assert.equal(viewer.element.shadowRoot!.querySelector('.option-hit'), null);
    const restored = viewer.element.shadowRoot!.querySelector<HTMLElement>('.pdf-numeric-response[data-question="6"]')!;
    assert.equal(restored.hidden, false);
    assert.equal(restored.querySelector('input')!.value, '3');
    assert.equal(restored.dataset.correct, 'true');
    assert.match(viewer.element.shadowRoot!.querySelector('.meta')!.textContent!, /All questions completed/);
  } finally { workspace.dispose(); dom.window.close(); }
});

for (const complete of [false, true]) test(`${complete ? 'fully' : 'partially'} completed fresh pages restore actual choice lists and correct numeric answers`, async () => {
  const dom = completedPage();
  const doc = dom.window.document;
  const table = doc.querySelector('table')!;
  const answerRow = (q: number, answer: string, correct: boolean) => `<tr class="instanceitempart" data-id="cuaip_${q}"><td>${q}.</td><td>${answer}</td><td class="status">${correct ? 'Correct' : ''}</td><td class="previous">${correct ? 1 : 0} / 7</td><td>${correct ? '' : '<button aria-label="Submit response">Submit</button>'}</td></tr>`;
  table.tBodies[0].innerHTML = answerRow(1, '2', true) + answerRow(6, '3', true) + answerRow(9, complete ? '1' : '<select name="response"><option value=""></option><option value="1">1</option><option value="2">2</option><option value="3">3</option></select>', complete);
  let viewer: ReturnType<typeof createInteractivePdfViewer> | undefined;
  const run = (text: string, top: number) => ({ text, page: 1, top, left: 50, width: 20, height: 12 });
  const workspace = createPdfAssessmentWorkspace(doc.querySelector<HTMLElement>('#target')!, {
    createPdfViewer(container, options) {
      viewer = createInteractivePdfViewer(container, { ...options, openDocument: async () => ({ pageCount: 1, destroy() {}, async renderPage() {
        return { width: 600, height: 800, runs: [run('001', 50), run('1.', 100), run('2.', 140), run('3.', 180), run('006', 280), run('Numeric prompt', 330), run('009', 500), run('1.', 550), run('2.', 590), run('3.', 630)] };
      } }) }); return viewer;
    },
  });
  try {
    workspace.reconcile();
    assert.ok(viewer); assert.equal(await viewer.ready, true);
    await Promise.resolve();
    workspace.reconcile();
    const shadow = viewer.element.shadowRoot!;
    assert.equal(shadow.querySelectorAll('.option-hit[data-question="1"]').length, 3, 'restore only the three choices actually printed in the PDF');
    const correct = shadow.querySelector<HTMLButtonElement>('.option-hit[data-question="1"][data-option="2"]')!;
    assert.equal(correct.hidden, false);
    assert.equal(correct.classList.contains('is-correct'), true);
    assert.equal(correct.getAttribute('aria-disabled'), 'true');
    const numeric = shadow.querySelector<HTMLElement>('.pdf-numeric-response[data-question="6"]')!;
    assert.equal(numeric.hidden, false);
    assert.equal(numeric.querySelector('input')!.value, '3');
    assert.equal(numeric.querySelector('input')!.readOnly, true);
    assert.equal(numeric.dataset.correct, 'true');
    assert.equal(shadow.querySelector('.option-hit[data-question="6"]'), null);
    assert.equal(shadow.querySelectorAll('.option-hit[data-question="9"]').length, 3);
    if (complete) assert.equal(shadow.querySelector('.option-hit[data-question="9"][data-option="1"]')!.classList.contains('is-correct'), true);
    else assert.equal(shadow.querySelector('.option-hit[data-question="9"]')!.getAttribute('aria-disabled'), null);
  } finally { workspace.dispose(); dom.window.close(); }
});

test('a workspace without a replacement viewer keeps the native PDF visible', () => {
  const dom = completedPage();
  const doc = dom.window.document;
  const workspace = createPdfAssessmentWorkspace(doc.querySelector<HTMLElement>('#target')!);
  try {
    workspace.reconcile();
    assert.equal(doc.querySelector('#pdf-frame')!.getAttribute('data-betterquest-pdf-mode'), 'basic');
    assert.equal(doc.querySelector('iframe')!.hidden, false);
    assert.ok(doc.querySelector('iframe')!.getAttribute('src'));
  } finally { workspace.dispose(); dom.window.close(); }
});
