// Compare parse and stringify against the Python implementation, on well-formed and malformed inputs alike
const assert = require('assert');
const { execFileSync } = require('child_process');
const nsv = require('./index');
const inputs = require('./test-inputs');

const script = `
import json, sys, nsv
parsed = [nsv.loads(s) for s in json.load(sys.stdin)]
json.dump({'version': nsv.__version__, 'parsed': parsed, 'encoded': [nsv.dumps(d) for d in parsed]}, sys.stdout)
`;
const python = JSON.parse(execFileSync('python3', ['-c', script], {
  input: JSON.stringify(inputs),
  encoding: 'utf8',
  maxBuffer: Infinity
}));

inputs.forEach((input, i) => {
  const parsed = nsv.parse(input);
  assert.deepStrictEqual(parsed, python.parsed[i], `parse(${JSON.stringify(input)})`);
  assert.strictEqual(nsv.stringify(parsed), python.encoded[i], `stringify(${JSON.stringify(parsed)})`);
});

console.log(`✓ Matches Python ${python.version} on ${inputs.length} inputs`);
