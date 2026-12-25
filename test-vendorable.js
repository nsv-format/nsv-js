// Check the vendorable code in README against the library
const assert = require('assert');
const fs = require('fs');
const nsv = require('./index');
const inputs = require('./test-inputs');

const readme = fs.readFileSync('README.md', 'utf8');
const [, code] = readme.match(/```javascript\n(export const escape[^]*?)```/);

// Memory taken by one cell out of each of the many texts
async function measureKept(getCell) {
  const { setFlagsFromString } = await import('v8');
  const { runInNewContext } = await import('vm');
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc');

  gc();
  const before = process.memoryUsage().heapUsed;
  const kept = [];
  for (let i = 0; i < 500; i++) {
    // Decoded from bytes to get a flat string, same as from a file or network
    const text = Buffer.from(`some-long-identifier-${i}\n${'x'.repeat(50000)}\n\n`).toString();
    kept.push(await getCell(text));
  }
  gc();
  return (process.memoryUsage().heapUsed - before) / kept.length;
}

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

  const sources = {
    'parse': text => nsv.parse(text)[0][0],
    'Reader': async text => (await new nsv.Reader(text).readRow())[0],
    'vendorable parse': text => vendorable.parse(text)[0][0],
    'vendorable readRows': async text => (await vendorable.readRows([text]).next()).value[0],
  };
  for (const [name, getCell] of Object.entries(sources)) {
    const bytes = await measureKept(getCell);
    assert(bytes < 5000, `${name}: a cell keeps ${bytes} bytes in memory`);
  }
  console.log('✓ Cells do not keep the text they came from in memory');
})().catch(error => {
  console.error('✗ Test failed:', error);
  process.exit(1);
});
