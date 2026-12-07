import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readAssessmentResponses } from '../src/adapters/quest/assessment';

const row = (control: string, submitted = false) => `<tr class="instanceitempart" data-id="cuaip_6"><td>6.</td><td>${control}</td><td class="status">${submitted ? 'Correct' : ''}</td><td class="previous">${submitted ? 1 : 0} / 7</td><td>${submitted ? '' : '<button aria-label="Submit response">Submit</button>'}</td></tr>`;

test('a numeric FRQ submitted as 3 stays numeric when Quest replaces its row', () => {
  const dom = new JSDOM(`<div data-betterquest-native-visible="true"><table><tbody>${row('<input type="text" name="response" title="Enter integer, decimal or scientific notation.">')}</tbody></table></div>`);
  const table = dom.window.document.querySelector('table')!;
  try {
    assert.equal(readAssessmentResponses(table)[0].kind, 'numeric');
    table.tBodies[0].innerHTML = row('3', true);
    const response = readAssessmentResponses(table)[0];
    assert.equal(response.kind, 'numeric');
    assert.equal(response.select.value, '3');
    assert.equal(response.answered, true);
    assert.deepEqual(response.options, []);
  } finally { dom.window.close(); }
});

test('a three-choice response does not grow to seven choices after submission', () => {
  const dom = new JSDOM(`<div data-betterquest-native-visible="true"><table><tbody>${row('<select name="response"><option value=""></option><option value="1">1</option><option value="2">2</option><option value="3">3</option></select>')}</tbody></table></div>`);
  const table = dom.window.document.querySelector('table')!;
  try {
    assert.equal(readAssessmentResponses(table)[0].options.length, 3);
    table.tBodies[0].innerHTML = row('2', true);
    const response = readAssessmentResponses(table)[0];
    assert.equal(response.kind, undefined); // Existing choice bindings use the default kind.
    assert.equal(response.optionsVerified, true);
    assert.deepEqual(response.options.map(option => option.value), ['1', '2', '3']);
    assert.equal(response.select.value, '2');
  } finally { dom.window.close(); }
});

test('a static digit on a fresh page is not verified evidence of a choice list', () => {
  const dom = new JSDOM(`<div data-betterquest-native-visible="true"><table><tbody>${row('3', true)}</tbody></table></div>`);
  try {
    const response = readAssessmentResponses(dom.window.document.querySelector('table')!)[0];
    assert.equal(response.optionsVerified, false);
    assert.equal(response.select.value, '3');
    assert.equal(response.options.length, 1, 'only the submitted value is represented, not guessed alternatives');
  } finally { dom.window.close(); }
});
