import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const textRun = (text: string, top: number, left = 55) => ({ text, page: 1, left, top, width: 12, height: 12 });

test('retained correct choice feedback ignores clicks while unfinished questions remain selectable', async () => {
  const { createInteractivePdfViewer } = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<div></div>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const choices: number[] = [];
  const viewer = createInteractivePdfViewer(dom.window.document.querySelector('div')!, {
    url: '/student/images/problem_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2], [2, 2]]), onChoose: q => choices.push(q),
    openDocument: async () => ({ pageCount: 1, destroy() {}, async renderPage() {
      return { width: 600, height: 800, runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 150), textRun('002', 300), textRun('1.', 350), textRun('2.', 400)] };
    } }),
  });
  try {
    assert.equal(await viewer.ready, true);
    viewer.setAnsweredQuestions(new Set([1]));
    viewer.celebrate(1, '1', true);
    const shadow = viewer.element.shadowRoot!;
    const correct = shadow.querySelector<HTMLButtonElement>('.option-hit.is-correct')!;
    assert.equal(correct.hidden, false);
    correct.click();
    shadow.querySelector<HTMLButtonElement>('.option-hit[data-question="1"][data-option="2"]')!
      .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.deepEqual(choices, []);
    shadow.querySelector<HTMLButtonElement>('.option-hit[data-question="2"]')!.click();
    assert.deepEqual(choices, [2]);
  } finally { viewer.dispose(); dom.window.close(); }
});

test('interactive PDF viewer turns mapped answer rows into wide explicit-choice controls', async () => {
  const module = await import('../src/features/assessment/pdf-viewer').catch(() => null);
  assert.ok(module, 'interactive PDF viewer module must exist');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const selected: Array<[number, number]> = [];
  let destroyed = false;
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 3]]),
    onChoose: (questionNumber, optionValue) => selected.push([questionNumber, optionValue]),
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 130), textRun('2.', 190), { text: 'x^2 + y^2', page: 1, left: 75, top: 190, width: 90, height: 12 }, textRun('3.', 250), textRun('12.', 280), textRun('002', 340)],
      }),
      destroy: () => { destroyed = true; },
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const buttons = [...viewer.element.shadowRoot!.querySelectorAll<HTMLButtonElement>('.option-hit')];
    assert.equal(buttons.length, 3);
    assert.equal(buttons[1].getAttribute('aria-label'), 'Select option 2 for question 1');
    assert.ok(Number.parseFloat(buttons[1].style.width) >= 15, 'the equation row, not only its number, should remain clickable');
    const face = buttons[1].querySelector<HTMLElement>('.option-hit-face');
    assert.ok(face, 'the visible answer marker is separate from the row-sized hit area');
    const hitWidth = Number.parseFloat(buttons[1].style.width);
    const faceWidth = hitWidth * Number.parseFloat(face!.style.width) / 100;
    const faceLeft = Number.parseFloat(buttons[1].style.left) + hitWidth * Number.parseFloat(face!.style.left) / 100;
    const faceRightPdfUnits = (faceLeft + faceWidth) * 6;
    assert.ok(faceWidth < 5, `visible marker should hug only the answer number, got ${faceWidth}% of page width`);
    assert.ok(faceRightPdfUnits <= 75, `visible marker must stop before equation content at x=75, got ${faceRightPdfUnits}`);
    buttons[1].click();
    assert.deepEqual(selected, [[1, 2]]);
    viewer.setSelected(1, '2');
    assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
    const submitBtn = viewer.element.shadowRoot!.querySelector<HTMLButtonElement>('.pdf-submit-btn');
    assert.ok(submitBtn, 'Floating submit button must appear on PDF when equation is selected');
    assert.equal(submitBtn.getAttribute('aria-label'), 'Submit question 1');
    assert.match(submitBtn.style.left || submitBtn.style.right, /calc\(|8px/, 'Submit button must be positioned to the right of the equation');

    // Clicking outside dismisses active selection and confirm button
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.equal(viewer.element.shadowRoot!.querySelector('.pdf-submit-btn'), null, 'Clicking outside must remove confirm button');
    assert.equal(buttons[1].getAttribute('aria-pressed'), 'true', 'Dismissing Confirm must preserve the selected answer');

    // Only one question can be chosen at a time
    viewer.setSelected(1, '2');
    assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
    viewer.setSelected(2, '1');
    assert.equal(buttons[1].getAttribute('aria-pressed'), 'false', 'Choosing another question must deselect previous question');
  } finally {
    viewer.dispose();
    assert.equal(destroyed, true);
    assert.equal(dom.window.document.querySelector('#mount')?.childElementCount, 0);
    dom.window.close();
  }
});

test('interactive PDF viewer fits a wide page to the available viewing area', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  let openDocument!: (document: {
    pageCount: number;
    renderPage: () => Promise<{ width: number; height: number; runs: ReturnType<typeof textRun>[] }>;
    destroy: () => void;
  }) => void;
  const pendingDocument = new Promise<Parameters<typeof openDocument>[0]>(resolve => { openDocument = resolve; });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => pendingDocument,
  });
  try {
    const pages = viewer.element.shadowRoot!.querySelector<HTMLElement>('.pages')!;
    Object.defineProperty(pages, 'clientWidth', { configurable: true, value: 320 });
    openDocument({
      pageCount: 1,
      renderPage: async () => ({
        width: 600,
        height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    });
    assert.equal(await viewer.ready, true);
    const page = viewer.element.shadowRoot!.querySelector<HTMLElement>('.page')!;
    assert.ok(Math.abs(Number.parseFloat(page.style.getPropertyValue('--bq-pdf-page-width')) - 320) < 0.01, 'the fitted page should use the full viewer width');
    const zoomLabel = viewer.element.shadowRoot!.querySelector('output')!;
    assert.match(zoomLabel.textContent || '', /100%/, 'PDF zoom must default to 100%');
    viewer.element.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click();
    assert.equal(pages.classList.contains('is-zoomed'), true);
    viewer.element.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click();
    assert.equal(pages.classList.contains('is-zoomed'), false);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF viewer refits when its container changes width', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  let resizeCallback!: ResizeObserverCallback;
  let observed: Element | undefined;
  class FakeResizeObserver {
    constructor(callback: ResizeObserverCallback) { resizeCallback = callback; }
    observe(target: Element) { observed = target; }
    disconnect() {}
    unobserve() {}
  }
  Object.defineProperty(dom.window, 'ResizeObserver', { configurable: true, value: FakeResizeObserver });
  let availableWidth = 320;
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600,
        height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    const pages = viewer.element.shadowRoot!.querySelector<HTMLElement>('.pages')!;
    Object.defineProperty(pages, 'clientWidth', { configurable: true, get: () => availableWidth });
    assert.equal(await viewer.ready, true);
    assert.equal(observed, pages);
    availableWidth = 500;
    resizeCallback([], {} as ResizeObserver);
    const page = viewer.element.shadowRoot!.querySelector<HTMLElement>('.page')!;
    assert.ok(Math.abs(Number.parseFloat(page.style.getPropertyValue('--bq-pdf-page-width')) - 500) < 0.01);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF viewer uses inherited theme colors for its chrome', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const css = viewer.element.shadowRoot!.querySelector('style')!.textContent!;
    assert.match(css, /background:var\(--bq-surface/);
    assert.match(css, /color:var\(--bq-text/);
    assert.match(css, /background:var\(--bq-raised/);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF floating submit button invokes onSubmit with the chosen question number', async () => {
  const module = await import('../src/features/assessment/pdf-viewer').catch(() => null);
  assert.ok(module);
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const submittedQuestions: number[] = [];
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    onSubmit: (qNum) => { submittedQuestions.push(qNum); return true; },
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    viewer.setSelected(1, '1');
    const submitBtn = viewer.element.shadowRoot!.querySelector<HTMLButtonElement>('.pdf-submit-btn');
    assert.ok(submitBtn);
    submitBtn.click();
    assert.deepEqual(submittedQuestions, [1]);
    assert.equal(submitBtn.disabled, true, 'Successful submit keeps the control busy');
    assert.match(submitBtn.textContent || '', /Submitting/);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF failed submit restores the confirm control for retry', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    onSubmit: () => false,
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    viewer.setSelected(1, '1');
    const submitBtn = viewer.element.shadowRoot!.querySelector<HTMLButtonElement>('.pdf-submit-btn')!;
    assert.ok(submitBtn);
    submitBtn.click();
    assert.equal(submitBtn.disabled, false, 'Failed submit must hand control back');
    assert.equal(submitBtn.dataset.failed, 'true');
    assert.match(submitBtn.getAttribute('aria-label') || '', /did not reach Quest/);
    assert.ok(viewer.element.shadowRoot!.querySelector('.pdf-submit-btn'), 'Confirm must remain for retry');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF keeps question-local Confirm without a redundant toolbar submit', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const submitted: number[] = [];
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    onSubmit: (qNum) => { submitted.push(qNum); return true; },
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    assert.equal(viewer.element.shadowRoot!.querySelector('.submit-pill'), null);
    viewer.setSelected(1, '2');
    const confirm = viewer.element.shadowRoot!.querySelector<HTMLButtonElement>('.pdf-submit-btn')!;
    assert.ok(confirm);
    assert.equal(viewer.element.shadowRoot!.querySelector('.submit-pill'), null);
    confirm.click();
    assert.deepEqual(submitted, [1]);
    assert.equal(confirm.disabled, true);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF marks wrong answers and celebrates correct ones', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 3]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160), textRun('3.', 220)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    viewer.markWrong(1, '2');
    const wrongBox = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="2"]')!;
    assert.ok(wrongBox.classList.contains('is-wrong'), 'Wrong answer gets struck through with an X');

    viewer.celebrate(1, '1', true);
    const boxes = viewer.element.shadowRoot!.querySelectorAll<HTMLElement>('.option-hit[data-question="1"]');
    const visible = viewer.element.shadowRoot!.querySelectorAll<HTMLElement>('.option-hit[data-question="1"]:not([hidden])');
    assert.equal(visible.length, 3, 'All printed options remain visible for review after a correct answer');
    assert.ok(boxes[0].classList.contains('is-correct'), 'Correct answer is highlighted green');
    assert.ok(!boxes[0].classList.contains('is-wrong'));
    const party = dom.window.document.body.querySelector<HTMLElement>('.bq-celebration');
    assert.equal(party, null, 'Default feedback stays on the question without a full-screen overlay');
    assert.match(viewer.element.shadowRoot!.querySelector('.meta')!.textContent!, /All questions completed/, 'Review markers are not counted as unanswered choices');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('a fresh verdict reveals a suppressed answer box and still celebrates', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    // Quest's reflection suppresses the answered question before the verdict lands.
    viewer.setAnsweredQuestions(new Set([1]));
    const boxes = [...viewer.element.shadowRoot!.querySelectorAll<HTMLElement>('.option-hit[data-question="1"]')];
    assert.ok(boxes.length > 0, 'Answered question has boxes');
    assert.ok(boxes.every(box => box.hidden), 'Answered questions start suppressed');
    const target = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="2"]')!;

    // Reload restores an old correct answer without replaying celebration.
    viewer.celebrate(1, '2', false);
    assert.ok(!target.hidden, 'Historical correct answers remain visible for review');
    assert.equal(dom.window.document.body.querySelector('.bq-celebration'), null, 'No celebration replay on load');

    // Fresh verdict: the box comes back and the screen lights up green.
    viewer.celebrate(1, '2', true);
    assert.ok(!target.hidden, 'The celebrated box comes back for the verdict');
    assert.ok(target.classList.contains('is-correct'), 'And is highlighted green');
    assert.equal(dom.window.document.body.querySelector('.bq-celebration'), null, 'Whimsy remains off by default');
    const css = [...viewer.element.shadowRoot!.querySelectorAll('style')].map(s => s.textContent).join('\n');
    assert.match(css, /\.option-hit\.is-correct \.option-hit-face::after\{[^}]*left:calc\(100% \+ 3px\)/, 'Checkmark sits beside the compact marker');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('reduced motion keeps inline verdict feedback without enabling whimsy', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  Object.defineProperty(dom.window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: /prefers-reduced-motion/.test(query),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }),
  });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    viewer.celebrate(1, '2', true);
    const layer = dom.window.document.body.querySelector<HTMLElement>('.bq-celebration');
    assert.equal(layer, null, 'Reduced motion does not opt the user into whimsy');
    assert.ok(viewer.element.shadowRoot!.querySelector('.option-hit.is-correct'));
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('opt-in whimsy displays a picture without creating any verdict wall tiles', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  (globalThis as { chrome?: { runtime?: { getURL?: (path: string) => string } } }).chrome = {
    runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
  };
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    dom.window.document.documentElement.dataset.betterquestWhimsy = 'enabled';
    viewer.celebrate(1, '2', true);
    const badge = dom.window.document.body.querySelector<HTMLElement>('.bq-badge')!;
    const img = badge.querySelector('img');
    assert.ok(img, 'The opt-in whimsy picture is present');
    assert.match(img!.getAttribute('src')!, /^chrome-extension:\/\/test\/correct/);
    assert.equal(dom.window.document.querySelector('.bq-verdict-tile'), null);
  } finally {
    delete (globalThis as { chrome?: unknown }).chrome;
    viewer.dispose();
    dom.window.close();
  }
});

test('celebrations can be turned off in settings', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    dom.window.document.documentElement.dataset.betterquestAnimations = 'disabled';
    viewer.celebrate(1, '2', true);
    assert.equal(dom.window.document.body.querySelector('.bq-celebration'), null, 'No wall when animations and whimsy are both off');
    dom.window.document.dispatchEvent(new dom.window.CustomEvent('betterquest:party', { detail: 'wrong' }));
    assert.equal(dom.window.document.body.querySelector('.bq-screen-flash'), null, 'No sad face wall either');
    dom.window.document.documentElement.dataset.betterquestWhimsy = 'enabled';
    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    assert.ok(dom.window.document.body.querySelector('.bq-celebration'), 'Opt-in whimsy can show its picture');
    assert.equal(dom.window.document.querySelector('.bq-verdict-tile'), null);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('only opt-in whimsy animates its picture and backdrop, never a verdict wall', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  const calls: { keyframes: unknown; options: { delay?: number } }[] = [];
  (dom.window.HTMLElement.prototype as unknown as { animate: (keyframes: unknown, options?: unknown) => unknown }).animate =
    function (keyframes: unknown, options?: unknown) {
      calls.push({ keyframes, options: options as { delay?: number } });
      return { cancel() {}, finish() {}, onfinish: null };
    };
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    viewer.celebrate(1, '2', true);
    assert.equal(calls.length, 0, 'No full-screen animation without explicit whimsy opt-in');
    dom.window.document.documentElement.dataset.betterquestWhimsy = 'enabled';
    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    assert.equal(calls.length, 2, 'Only the whimsy picture and its backdrop animate');
    assert.ok(calls.some(call => (call.options?.delay ?? 0) > 0), 'Tiles ripple out from the center with staggered delays');
    assert.ok(calls.some(call => Array.isArray(call.keyframes) && call.keyframes.length === 3), 'The pop-in overshoots before it settles');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('the console party trigger shows the green celebration and the red flash on demand', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    assert.equal(dom.window.document.body.querySelector('.bq-celebration'), null);
    dom.window.document.documentElement.dataset.betterquestWhimsy = 'enabled';
    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    assert.ok(dom.window.document.body.querySelector('.bq-celebration'), 'Console event shows the green celebration');
    dom.window.document.dispatchEvent(new dom.window.CustomEvent('betterquest:party', { detail: 'wrong' }));
    assert.ok(dom.window.document.body.querySelector('.bq-screen-flash'), 'Console event flashes red for a wrong verdict');
    viewer.dispose();
    const layers = dom.window.document.body.querySelectorAll('.bq-celebration').length;
    const flashes = dom.window.document.body.querySelectorAll('.bq-screen-flash').length;
    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    assert.equal(dom.window.document.body.querySelectorAll('.bq-celebration').length, layers, 'A disposed viewer stops listening');
    assert.equal(dom.window.document.body.querySelectorAll('.bq-screen-flash').length, flashes, 'A disposed viewer stops flashing');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('whimsy mode replaces the default emoji mascot with a randomized picture from the pool', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  (globalThis as { chrome?: { runtime?: { getURL?: (path: string) => string } } }).chrome = {
    runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
  };
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);

    // Test correct answer (whimsy enabled)
    dom.window.document.documentElement.dataset.betterquestWhimsy = 'enabled';
    viewer.celebrate(1, '1', true);
    const party = dom.window.document.body.querySelector<HTMLElement>('.bq-celebration');
    assert.ok(party, 'Correct answer triggers celebration');
    const badge = party!.querySelector<HTMLElement>('.bq-badge');
    assert.ok(badge, 'Badge exists');
    const correctImg = badge!.querySelector<HTMLImageElement>('img.bq-whimsy-img');
    assert.ok(correctImg, 'Whimsy image is rendered directly instead of default emoji');
    assert.match(correctImg!.getAttribute('src') || '', /^chrome-extension:\/\/test\/correct\d*\.png$/, 'Src matches one of the correct images in the pool');
    assert.equal(badge!.querySelector('.bq-badge-face'), null, 'Smiley face emoji is replaced');

    // Test wrong answer
    dom.window.document.dispatchEvent(new dom.window.CustomEvent('betterquest:party', { detail: 'wrong' }));
    const flash = dom.window.document.body.querySelector<HTMLElement>('.bq-screen-flash');
    assert.ok(flash, 'Wrong answer triggers flash wall');
    const wrongBadge = flash!.querySelector<HTMLElement>('.bq-badge');
    assert.ok(wrongBadge, 'Wrong badge exists');
    const wrongImg = wrongBadge!.querySelector<HTMLImageElement>('img.bq-whimsy-img');
    assert.ok(wrongImg, 'Whimsy image is rendered directly for wrong answer');
    assert.match(wrongImg!.getAttribute('src') || '', /^chrome-extension:\/\/test\/wrong\d+\.png$/, 'Src matches one of the wrong images in the pool');
    assert.equal(wrongBadge!.querySelector('.bq-badge-face'), null, 'Sad face emoji is replaced');

    // Test turning whimsy off
    dom.window.document.body.querySelectorAll('.bq-celebration, .bq-screen-flash').forEach(el => el.remove());
    delete dom.window.document.documentElement.dataset.betterquestWhimsy;
    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    const offParty = dom.window.document.body.querySelector<HTMLElement>('.bq-celebration');
    assert.equal(offParty, null, 'Disabling whimsy removes full-screen feedback');
  } finally {
    delete (globalThis as { chrome?: unknown }).chrome;
    viewer.dispose();
    dom.window.close();
  }
});

test('when animations are disabled and whimsy is enabled, whimsy overtakes and animates with images', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1' });
  (globalThis as { chrome?: { runtime?: { getURL?: (path: string) => string } } }).chrome = {
    runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
  };
  const calls: { keyframes: unknown; options: { duration?: number; delay?: number } }[] = [];
  (dom.window.HTMLElement.prototype as unknown as { animate: (keyframes: unknown, options?: unknown) => unknown }).animate =
    function (keyframes: unknown, options?: unknown) {
      calls.push({ keyframes, options: options as { duration?: number; delay?: number } });
      return { cancel() {}, finish() {}, onfinish: null };
    };
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    // Animations are disabled, but whimsy is enabled
    dom.window.document.documentElement.dataset.betterquestAnimations = 'disabled';
    dom.window.document.documentElement.dataset.betterquestWhimsy = 'enabled';
    viewer.markWrong(1, '2');
    const wrongBox = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="2"]')!;
    assert.ok(wrongBox.classList.contains('is-wrong'), 'Inline strikethrough stays enabled even with animations off');

    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    // Whimsy overtakes: wall animates with the images (duration: 430)
    const springCalls = calls.filter(c => c.options?.duration === 520);
    assert.ok(springCalls.length > 0, 'Whimsy overtakes disabled animations and animates with images');
    const party = dom.window.document.body.querySelector<HTMLElement>('.bq-celebration');
    assert.ok(party, 'Celebration wall shows');
    assert.ok(party!.querySelector('img.bq-whimsy-img'), 'Whimsy image is present');

    // But when BOTH animations and whimsy are disabled, the wall is completely disabled
    dom.window.document.body.querySelectorAll('.bq-celebration, .bq-screen-flash').forEach(el => el.remove());
    delete dom.window.document.documentElement.dataset.betterquestWhimsy;
    dom.window.document.dispatchEvent(new dom.window.Event('betterquest:party'));
    assert.equal(dom.window.document.body.querySelector('.bq-celebration'), null, 'Wall is disabled when both animations and whimsy are off');
  } finally {
    delete (globalThis as { chrome?: unknown }).chrome;
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF verdict toast tells the user correct or wrong', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    viewer.announce(1, 'wrong');
    const toast = viewer.element.shadowRoot!.querySelector<HTMLElement>('.verdict-toast')!;
    assert.ok(toast);
    assert.equal(toast.getAttribute('role'), 'status');
    assert.match(toast.textContent || '', /incorrect/);
    assert.equal(dom.window.document.querySelector('.bq-screen-flash'), null, 'Default wrong-answer feedback stays inline');
    viewer.announce(1, 'correct');
    assert.equal(viewer.element.shadowRoot!.querySelectorAll('.verdict-toast').length, 1, 'Only one verdict shows at a time');
    assert.match(viewer.element.shadowRoot!.querySelector('.verdict-toast')!.textContent || '', /correct/);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF image answers get full-territory boxes', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      // Labels only: no text runs between them, like image-based answers.
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const first = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="1"]')!;
    const heightPct = Number.parseFloat(first.style.height);
    const widthPct = Number.parseFloat(first.style.width);
    assert.ok(heightPct > 6, `Image answer box must fill the inter-label span, got ${heightPct}% height`);
    assert.ok(widthPct > 80, `Image answer box must span the column, got ${widthPct}% width`);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF zoom persists across viewer sessions', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div><div id="mount2"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  dom.window.localStorage.setItem('betterquest_pdf_zoom', '2.5');
  const openDocument = async () => ({
    pageCount: 1,
    renderPage: async () => ({
      width: 600, height: 800,
      runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
    }),
    destroy: () => {},
  });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument,
  });
  try {
    assert.equal(await viewer.ready, true);
    assert.match(viewer.element.shadowRoot!.querySelector('output')!.textContent || '', /250%/, 'Restores the saved zoom');
    viewer.element.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click();
    assert.equal(dom.window.localStorage.getItem('betterquest_pdf_zoom'), '2.4');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('pinch and ctrl+wheel zoom continuously, and +/- return to 10% steps', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const openDocument = async () => ({
    pageCount: 1,
    renderPage: async () => ({
      width: 600, height: 800,
      runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 160)],
    }),
    destroy: () => {},
  });
  const dom = new JSDOM('<body><div id="mount"></div><div id="mount2"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  dom.window.localStorage.setItem('betterquest_pdf_zoom', '1');
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument,
  });
  dom.window.localStorage.setItem('betterquest_pdf_zoom', '1.73');
  const snapped = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount2')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument,
  });
  try {
    assert.equal(await viewer.ready, true);
    const root = viewer.element.shadowRoot!;
    const pages = root.querySelector<HTMLElement>('.pages')!;
    const readout = () => root.querySelector('output')!.textContent || '';
    const wheel = (deltaY: number, ctrlKey: boolean) => {
      const event = new dom.window.WheelEvent('wheel', { deltaY, ctrlKey, bubbles: true, cancelable: true, clientX: 40, clientY: 40 });
      pages.dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(wheel(-40, false), false);
    assert.equal(readout(), '100%');
    assert.equal(wheel(-100, true), true);
    const pinched = Number.parseInt(readout(), 10);
    assert.ok(pinched > 100 && pinched < 130, `Ctrl+wheel should zoom in smoothly, got ${readout()}`);
    assert.equal(wheel(100, true), true);
    const backed = Number.parseInt(readout(), 10);
    assert.ok(backed < pinched, 'Ctrl+wheel the other way zooms back out');

    assert.equal(await snapped.ready, true);
    const snapRoot = snapped.element.shadowRoot!;
    assert.equal(snapRoot.querySelector('output')!.textContent, '173%');
    snapRoot.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click();
    assert.equal(snapRoot.querySelector('output')!.textContent, '180%');
    assert.equal(dom.window.localStorage.getItem('betterquest_pdf_zoom'), '1.8');
    snapRoot.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click();
    assert.equal(snapRoot.querySelector('output')!.textContent, '170%');
    snapRoot.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click();
    assert.equal(snapRoot.querySelector('output')!.textContent, '160%');
  } finally {
    viewer.dispose();
    snapped.dispose();
    dom.window.close();
  }
});

test('PDF points extraction reads per-question points possible', async () => {
  const { extractQuestionPoints } = await import('../src/adapters/quest/assessment');
  const runs = [
    textRun('008', 50),
    textRun('8. CalC3i08s 10 pts possible', 80),
    textRun('1.', 130),
    textRun('2.', 190),
    textRun('009', 260),
    textRun('9. Something 5 points possible', 290),
  ];
  assert.deepEqual([...extractQuestionPoints(runs)], [[8, 10], [9, 5]]);
});

test('interactive PDF options spanning page breaks are mapped to their respective pages and remain selectable', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const selected: Array<[number, number]> = [];
  const pRun = (text: string, top: number, page: number, left = 55) => ({ text, page, left, top, width: 12, height: 12 });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 3]]),
    onChoose: (q, opt) => selected.push([q, opt]),
    openDocument: async () => ({
      pageCount: 2,
      renderPage: async (pageNumber: number) => ({
        width: 600,
        height: 800,
        runs: pageNumber === 1
          ? [pRun('001', 50, 1), pRun('1.', 120, 1), pRun('2.', 200, 1)]
          : [pRun('3.', 80, 2), pRun('002', 150, 2)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const page1 = viewer.element.shadowRoot!.querySelector<HTMLElement>('[aria-label="PDF page 1"]')!;
    const page2 = viewer.element.shadowRoot!.querySelector<HTMLElement>('[aria-label="PDF page 2"]')!;
    assert.ok(page1);
    assert.ok(page2);

    const page1Buttons = page1.querySelectorAll<HTMLButtonElement>('.option-hit');
    const page2Buttons = page2.querySelectorAll<HTMLButtonElement>('.option-hit');
    assert.equal(page1Buttons.length, 2, 'Options 1 and 2 must mount on page 1');
    assert.equal(page2Buttons.length, 1, 'Option 3 must mount on page 2 across the page break');

    // Selecting option 3 on page 2
    page2Buttons[0].click();
    assert.deepEqual(selected, [[1, 3]]);
    viewer.setSelected(1, '3');
    assert.equal(page2Buttons[0].getAttribute('aria-pressed'), 'true');
    const confirmBtn = page2.querySelector<HTMLButtonElement>('.pdf-submit-btn');
    assert.ok(confirmBtn, 'Confirm button should appear on page 2 next to option 3');

    // Switching selection to option 1 on page 1 removes confirm from page 2 and places on page 1
    page1Buttons[0].click();
    assert.deepEqual(selected, [[1, 3], [1, 1]]);
    viewer.setSelected(1, '1');
    assert.equal(page2.querySelector('.pdf-submit-btn'), null);
    assert.ok(page1.querySelector('.pdf-submit-btn'));
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF viewer suppresses boxes for answered questions and always shows boxes for all possible answers on unanswered questions', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const selected: Array<[number, number]> = [];
  const pRun = (text: string, top: number, page = 1, left = 55) => ({ text, page, left, top, width: 12, height: 12 });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    optionMaximums: new Map([[1, 3], [2, 4]]),
    answeredQuestions: new Set([1]),
    onChoose: (q, opt) => selected.push([q, opt]),
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600,
        height: 800,
        runs: [
          pRun('001', 50), pRun('1.', 100), pRun('2.', 150), pRun('3.', 200),
          pRun('002', 280), pRun('1.', 320), pRun('2.', 370), pRun('3.', 420),
        ],
      }),
      destroy: () => {},
    }),
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
  });
  try {
    assert.equal(await viewer.ready, true);
    const q1Buttons = viewer.element.shadowRoot!.querySelectorAll<HTMLButtonElement>('.option-hit[data-question="1"]');
    assert.equal(q1Buttons.length, 0, 'Answered question 1 must NOT show any clickable option boxes on PDF');

    const q2Buttons = viewer.element.shadowRoot!.querySelectorAll<HTMLButtonElement>('.option-hit[data-question="2"]');
    assert.equal(q2Buttons.length, 4, 'Unanswered question 2 must have boxes for ALL 4 possible answers');

    // Attempting to select an answered question does nothing
    viewer.setSelected(1, '2');
    assert.equal(viewer.element.shadowRoot!.querySelector('.pdf-submit-btn'), null);

    // Selecting unanswered question 2 option 4 works
    q2Buttons[3].click();
    assert.deepEqual(selected, [[2, 4]]);
    viewer.setSelected(2, '4');
    assert.equal(q2Buttons[3].getAttribute('aria-pressed'), 'true');
    assert.ok(viewer.element.shadowRoot!.querySelector('.pdf-submit-btn'));

    // Dynamically marking question 2 as answered hides its boxes without deleting them
    viewer.setAnsweredQuestions(new Set([1, 2]));
    const hiddenQ2 = [...viewer.element.shadowRoot!.querySelectorAll<HTMLButtonElement>('.option-hit[data-question="2"]')];
    assert.equal(hiddenQ2.length, 4);
    assert.ok(hiddenQ2.every(box => box.hidden), 'Answered boxes hide instead of deleting');
    assert.equal(viewer.element.shadowRoot!.querySelector('.pdf-submit-btn'), null);
    const meta = viewer.element.shadowRoot!.querySelector('.meta')!.textContent!;
    assert.match(meta, /All questions completed/);

    // A transient misread (half-rendered row) must self-heal instead of wiping boxes
    viewer.setAnsweredQuestions(new Set([1]));
    const restoredQ2 = [...viewer.element.shadowRoot!.querySelectorAll<HTMLButtonElement>('.option-hit[data-question="2"]')];
    assert.ok(restoredQ2.length === 4 && restoredQ2.every(box => !box.hidden), 'Boxes return when the question is answerable again');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF viewer provides question anchors and scrollToQuestion scrolls the PDF even when all questions are complete', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 4], [2, 4], [14, 5]]),
    answeredQuestions: new Set([1, 2, 14]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 2,
      renderPage: async (pageNumber: number) => ({
        width: 600, height: 800,
        runs: pageNumber === 1
          ? [textRun('001', 50), textRun('1.', 100), textRun('2.', 140), textRun('002', 200), textRun('1.', 250)]
          : [textRun('014', 80, 55), textRun('1.', 120), textRun('2.', 160)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    // Question anchors exist for every question even though all questions are answered
    const anchor1 = viewer.element.shadowRoot!.querySelector<HTMLElement>('.question-anchor[data-question="1"]');
    const anchor2 = viewer.element.shadowRoot!.querySelector<HTMLElement>('.question-anchor[data-question="2"]');
    const anchor14 = viewer.element.shadowRoot!.querySelector<HTMLElement>('.question-anchor[data-question="14"]');
    assert.ok(anchor1, 'Anchor for question 1 exists');
    assert.ok(anchor2, 'Anchor for question 2 exists');
    assert.ok(anchor14, 'Anchor for question 14 exists');

    // Calling scrollToQuestion scrolls the anchor into view
    let scrolled14 = false;
    anchor14!.scrollIntoView = () => { scrolled14 = true; };
    const result = viewer.scrollToQuestion(14);
    assert.equal(result, true);
    assert.equal(scrolled14, true, 'scrollToQuestion must scroll question 14 anchor into view');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF viewer bounds left-column options on two-column pages so they do not bleed into the right column', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const pRun = (text: string, top: number, left: number, width = 12, height = 12) => ({ text, page: 2, left, top, width, height });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[5, 6]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 2,
      renderPage: async (pageNumber: number) => ({
        width: 600, height: 800,
        runs: pageNumber === 1
          ? [pRun('005 (part 1 of 4)', 50, 320), pRun('1.', 100, 320), pRun('2.', 140, 320), pRun('3.', 180, 320), pRun('4.', 220, 320)]
          : [
              // Page 2: Column 1 has options 5 and 6
              pRun('5. f\'(x) = -2x/(9+x^2)', 60, 45, 120),
              pRun('6. f\'(x) = -1/(9+x^2)^2', 100, 45, 120),
              pRun('006 (part 2 of 4)', 160, 45),
              // Page 2: Column 2 has other content spanning across the right side
              pRun('properties of the function f(x) = (9-x)^1/2 on its domain', 60, 320, 240),
            ],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const page2 = viewer.element.shadowRoot!.querySelector<HTMLElement>('[aria-label="PDF page 2"]')!;
    assert.ok(page2);
    const opt5 = page2.querySelector<HTMLButtonElement>('.option-hit[data-option="5"]');
    const opt6 = page2.querySelector<HTMLButtonElement>('.option-hit[data-option="6"]');
    assert.ok(opt5, 'Option 5 must exist on page 2');
    assert.ok(opt6, 'Option 6 must exist on page 2');

    const width5 = Number.parseFloat(opt5!.style.width);
    const width6 = Number.parseFloat(opt6!.style.width);
    assert.ok(width5 < 45, `Option 5 width must stay within the left column (<45%), got ${width5}%`);
    assert.ok(width6 < 45, `Option 6 width must stay within the left column (<45%), got ${width6}%`);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF image answers give the final option full height matching preceding options', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 3]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      // 3 options spaced 100px apart: option 1 at 100, option 2 at 200, option 3 at 300
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 100), textRun('2.', 200), textRun('3.', 300)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const opt1 = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="1"]')!;
    const opt3 = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="3"]')!;
    const h1 = Number.parseFloat(opt1.style.height);
    const h3 = Number.parseFloat(opt3.style.height);
    assert.ok(h1 > 10, `Option 1 must fill inter-label span, got ${h1}%`);
    assert.ok(h3 > 10, `Final option 3 must have full territory matching previous options, got ${h3}%`);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF options are vertically line-by-line and do not swallow the next question header', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [
          textRun('001 10.0 points', 50, 45),
          textRun('What is the value of x?', 80, 45),
          textRun('1.', 120, 45),
          textRun('2.', 160, 45),
          textRun('002 10.0 points', 220, 45),
        ],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const opt1 = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="1"]')!;
    const opt2 = viewer.element.shadowRoot!.querySelector<HTMLElement>('.option-hit[data-option="2"]')!;
    const top1 = Number.parseFloat(opt1.style.top);
    const height1 = Number.parseFloat(opt1.style.height);
    const top2 = Number.parseFloat(opt2.style.top);
    const height2 = Number.parseFloat(opt2.style.height);

    // Option 1 must not overlap Option 2
    assert.ok(top1 + height1 <= top2 + 0.5, `Option 1 must end before Option 2 starts (${top1 + height1}% <= ${top2}%)`);
    // Option 2 (last option of Q1) must NEVER extend into Question 2 (at y=220px, which is 27.5% of 800px)
    assert.ok(top2 + height2 <= 27.5, `Option 2 must end before Question 2 header (${top2 + height2}% <= 27.5%)`);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});


test('interactive PDF estimated fallback options start after the prompt and distribute down to the next question', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 4]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      // Prompt spans from 50 to 200, next question starts at 600. No text labels for options.
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [
          textRun('001 10.0 points', 50),
          textRun('A complicated diagram with equations and formula text.', 120),
          textRun('The prompt text ends here around y=180.', 180),
          textRun('002 10.0 points', 600),
        ],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const hits = [...viewer.element.shadowRoot!.querySelectorAll<HTMLElement>('.option-hit[data-question="1"]')];
    assert.equal(hits.length, 4, 'Must generate 4 options for unanswered question');
    const top1 = Number.parseFloat(hits[0].style.top);
    const top4 = Number.parseFloat(hits[3].style.top);
    const height1 = Number.parseFloat(hits[0].style.height);
    // top1 must start AFTER the prompt (y=180px in 800px page is 22.5%)
    assert.ok(top1 >= 22, `Option 1 must start after the prompt text, got top=${top1}%`);
    // top4 must span down near the next question (y=600px is 75%), NOT bunched up at top1
    assert.ok(top4 - top1 > 25, `Options must span across the question territory, span was only ${top4 - top1}%`);
    assert.ok(height1 >= 8, `Option boxes must be tall enough for image/equation territory, got height=${height1}%`);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF viewer strips adjacent formula text from option numbers so badges display clean digits', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 3]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [
          textRun('001', 50),
          textRun('1. r(t) = < 3 sin t, -3, -3 sin t >', 130),
          textRun('2. r(t) = < 3, 3 sin t, -3 cos t >', 190),
          textRun('3. plane and sphere do not intersect', 250),
          textRun('002', 340),
        ],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const buttons = [...viewer.element.shadowRoot!.querySelectorAll<HTMLButtonElement>('.option-hit')];
    assert.equal(buttons.length, 3);
    assert.equal(buttons[0].textContent, '1', 'Option 1 text must be strictly "1", not "1r" or formula text');
    assert.equal(buttons[1].textContent, '2', 'Option 2 text must be strictly "2", not "2r"');
    assert.equal(buttons[2].textContent, '3', 'Option 3 text must be strictly "3"');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF viewer mounts compact circular badges directly on option numbers with no badge options panel', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 130), textRun('2.', 190), textRun('002', 260)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const shadow = viewer.element.shadowRoot!;
    assert.equal(shadow.querySelector('button[data-betterquest-badge-config="true"]'), null, 'Badges toolbar button must be removed');
    assert.equal(shadow.querySelector('.badge-popover'), null, 'Badge options popover panel must be removed');

    const css = shadow.querySelector('style')!.textContent!;
    assert.match(css, /\.option-hit\{[^}]*background:transparent/, 'row-sized hit areas stay invisible instead of covering answer content');
    assert.match(css, /\.option-hit-face\{[^}]*border-radius:999px/, 'visible marker remains a compact rounded badge');
    assert.match(css, /\.option-hit-digit\{font-size:72cqh/, 'badge digits scale with their PDF-sized marker');
    assert.doesNotMatch(css, /\.option-hit-digit\{[^}]*transform:translate/, 'badge digits stay grid-centered without an extra positional offset');
    assert.doesNotMatch(css, /width:calc\(40px \* var\(--bq-pdf-zoom, 1\)\)!important/, 'badges no longer use a fixed oversized box');
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});

test('interactive PDF option badges and confirm buttons scale with zoom level in and out', async () => {
  const module = await import('../src/features/assessment/pdf-viewer');
  const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'https://quest.cns.utexas.edu/student/instances/show' });
  const viewer = module.createInteractivePdfViewer(dom.window.document.querySelector<HTMLElement>('#mount')!, {
    url: '/student/images/download_pdf?instance=courseuserassignment_1',
    optionMaximums: new Map([[1, 2]]),
    onChoose: () => {},
    openDocument: async () => ({
      pageCount: 1,
      renderPage: async () => ({
        width: 600, height: 800,
        runs: [textRun('001', 50), textRun('1.', 130), textRun('2.', 190), textRun('002', 260)],
      }),
      destroy: () => {},
    }),
  });
  try {
    assert.equal(await viewer.ready, true);
    const shadow = viewer.element.shadowRoot!;
    const host = viewer.element;
    const page = shadow.querySelector<HTMLElement>('.page')!;
    const zoomInBtn = shadow.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;
    const zoomOutBtn = shadow.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!;

    // Initial scale is 1
    assert.equal(host.style.getPropertyValue('--bq-pdf-zoom'), '1');
    assert.equal(page.style.getPropertyValue('--bq-pdf-zoom'), '1');

    // Zoom in: scale increases so badges get bigger with page
    zoomInBtn.click();
    const zoomedInScale = Number.parseFloat(host.style.getPropertyValue('--bq-pdf-zoom'));
    assert.ok(zoomedInScale > 1, 'Zooming in must scale option badges up');
    assert.equal(page.style.getPropertyValue('--bq-pdf-zoom'), String(zoomedInScale));

    // Zoom out: scale decreases so badges get smaller when zooming out
    zoomOutBtn.click();
    zoomOutBtn.click();
    const zoomedOutScale = Number.parseFloat(host.style.getPropertyValue('--bq-pdf-zoom'));
    assert.ok(zoomedOutScale < 1, 'Zooming out must scale option badges down');
    assert.equal(page.style.getPropertyValue('--bq-pdf-zoom'), String(zoomedOutScale));

    // Confirm button positioned relative to active option hit respects zoom variable
    viewer.setSelected(1, '1');
    const submitBtn = shadow.querySelector<HTMLButtonElement>('.pdf-submit-btn');
    assert.ok(submitBtn, 'Confirm button should be mounted');
    assert.match(submitBtn.style.left, /34px \* var\(--bq-pdf-zoom, 1\)/);
  } finally {
    viewer.dispose();
    dom.window.close();
  }
});
