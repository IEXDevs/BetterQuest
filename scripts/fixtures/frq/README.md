# Local FRQ debugging fixture

From the BetterQuest repository root:

```sh
node scripts/fixtures/frq/serve.mjs
```

Open **http://127.0.0.1:4179/**. The fixture uses the real `src/content/index.ts`, adapters, workspace, answer components, and PDF.js. This is Vite development serving only; it does not package the extension.

The fixture generates an eight-page PDF and native-style response table with 22 MCQs and a final textarea FRQ, Q23. All names, IDs, answers, statuses, and submission results are synthetic. The Chrome messaging shim uses the real `LocalRepository` with an in-memory backend instead of the extension worker. Only this dev server replaces Quest's origin guard with its loopback origin; production URL matching and permissions are untouched. PDF workers/fonts are served from the installed local PDF.js package. No Quest requests or login. Regular viewer zoom/dark-page preferences can persist in localhost storage.

## Reproduce and inspect

1. **Go to Q23** scrolls the PDF to the FRQ anchor. The PDF must not contain a prose editor or invented answer choices for Q23.
2. Q23 appears in the sidebar with a textarea. Enter any synthetic answer; verify it appears in the hidden native response field. Submit delegates to the mock native button exactly once. Default result: Correct.
3. **Rerender responses** checks recycled rows without duplicating the sidebar card.
4. **Reload completed Q23** verifies that historical completion stays a submitted sidebar card and never creates PDF controls. Reopening the synthetic row restores the sidebar editor.
5. **Next submit: incorrect** tests editing and retrying a wrong answer.
6. The layout selector adds a following header/separator, removes overlay room, or removes Q23's PDF boundary. In every layout, the prose editor remains sidebar-only.

Inspect through the real Shadow DOM:

```js
const pdf = document.querySelector('[data-betterquest="interactive-pdf"]').shadowRoot;
const rail = document.querySelector('[data-betterquest="assessment-rail"]').shadowRoot;
({
  pdfProseEditors: pdf.querySelectorAll('.pdf-free-response').length,
  sidebarEditor: rail.querySelector('.free-response[data-question="23"] textarea'),
});
```

## Focused local browser check

With the server running and Chrome installed:

```sh
node scripts/fixtures/frq/check.mjs
```

Uses a new temporary Chrome profile, headless, against loopback only. Set `CHROME_PATH` if Chrome is installed elsewhere. Checks actual browser behavior for sidebar-only FRQ editing, native synchronization/submission, MCQ selection, incorrect retries, completion/rerender behavior, and every layout variant. A screenshot goes to ignored `output/frq-debug-evidence/`. Synthetic local evidence does not establish compatibility with every authenticated Quest document.
