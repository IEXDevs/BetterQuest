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
    assert.match(viewer.element.shadowRoot!.querySelector('.meta')!.textContent!, /All questions completed/);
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
