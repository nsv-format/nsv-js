// Check the vendorable code in README against the library
import assert from 'assert';
import fs from 'fs';
import * as nsv from './index.js';
import inputs from './test-inputs.js';

const readme = fs.readFileSync('README.md', 'utf8');
const [, code] = readme.match(/```javascript\n(export const escape[^]*?)```/);

(async () => {
  const vendorable = await import('data:text/javascript,' + encodeURIComponent(code));

  for (const input of inputs) {
    const rows = nsv.parse(input);
    assert.deepStrictEqual(vendorable.parse(input), rows);
    assert.strictEqual(vendorable.stringify(rows), nsv.stringify(rows));

    const streamed = [];
    for await (const row of vendorable.readRows(input)) { // character by character
      streamed.push(row);
    }
    assert.deepStrictEqual(streamed, await new nsv.Reader(input).readRows());
  }
  console.log(`✓ Vendorable code matches the library on ${inputs.length} inputs`);
})().catch(error => {
  console.error('✗ Test failed:', error);
  process.exit(1);
});
