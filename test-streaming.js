// Test streaming with chunked data
const assert = require('assert');
const { Readable, Writable } = require('stream');
const nsv = require('./index');
const inputs = require('./test-inputs');

console.log('Testing true streaming behavior...\n');

// Test 1: Reader processes chunks incrementally
async function testChunkedReading() {
  console.log('Test 1: Reading data that arrives in chunks');

  // Create a stream that emits data in small chunks
  const chunks = ['a\n', 'b\n', '\n', 'c\n', 'd\n', '\n'];
  let index = 0;

  const stream = new Readable({
    encoding: 'utf8',
    read() {
      if (index < chunks.length) {
        this.push(chunks[index++]);
      } else {
        this.push(null); // End of stream
      }
    }
  });

  const reader = new nsv.Reader(stream);
  const rows = [];

  for await (const row of reader) {
    rows.push(row);
    console.log(`  Got row: ${JSON.stringify(row)}`);
  }

  const expected = [['a', 'b'], ['c', 'd']];
  if (JSON.stringify(rows) === JSON.stringify(expected)) {
    console.log('✓ Chunked reading works\n');
  } else {
    console.error('✗ Expected:', expected);
    console.error('  Got:', rows);
    process.exit(1);
  }
}

// Test 2: Writer incrementally writes rows
async function testIncrementalWriting() {
  console.log('Test 2: Writing rows incrementally');

  let output = '';
  const stream = new Writable({
    write(chunk, encoding, callback) {
      output += chunk.toString();
      console.log(`  Wrote chunk: ${JSON.stringify(chunk.toString())}`);
      callback();
    }
  });

  const writer = new nsv.Writer(stream);

  await writer.writeRow(['name', 'value']);
  console.log('  First row written');

  await writer.writeRow(['Alice', '100']);
  console.log('  Second row written');

  await writer.writeRow(['Bob', '200']);
  console.log('  Third row written');

  const expected = 'name\nvalue\n\nAlice\n100\n\nBob\n200\n\n';
  if (output === expected) {
    console.log('✓ Incremental writing works\n');
  } else {
    console.error('✗ Expected:', JSON.stringify(expected));
    console.error('  Got:', JSON.stringify(output));
    process.exit(1);
  }
}

// Test 3: Simulate processing infinite stream
async function testInfiniteStream() {
  console.log('Test 3: Processing stream without loading all data');

  // Create a stream that emits rows one at a time with delays
  const dataRows = [
    ['row1-a', 'row1-b'],
    ['row2-a', 'row2-b'],
    ['row3-a', 'row3-b']
  ];

  let rowIndex = 0;
  const stream = new Readable({
    encoding: 'utf8',
    read() {
      if (rowIndex < dataRows.length) {
        const row = dataRows[rowIndex++];
        const nsvRow = row.map(cell => cell + '\n').join('') + '\n';
        this.push(nsvRow);
      } else {
        this.push(null);
      }
    }
  });

  const reader = new nsv.Reader(stream);
  let processedCount = 0;

  // Process rows one at a time as they arrive
  for await (const row of reader) {
    processedCount++;
    console.log(`  Processed row ${processedCount}: ${JSON.stringify(row)}`);
    // In real use case, you could do expensive processing here
    // without holding entire dataset in memory
  }

  if (processedCount === 3) {
    console.log('✓ Stream processing works without buffering all data\n');
  } else {
    console.error('✗ Expected 3 rows, got', processedCount);
    process.exit(1);
  }
}

// Test 4: Empty rows survive streaming, including across chunk boundaries
async function testEmptyRows() {
  console.log('Test 4: Streaming inputs with empty rows match parse()');

  const cases = [
    { name: 'empty row between rows', chunks: ['a\n\n\nb\n\n'] },
    { name: 'only empty rows', chunks: ['\n\n\n\n'] },
    { name: 'consecutive empty rows', chunks: ['first\n\n\n\nsecond\n\n'] },
    { name: 'empty row split across chunk boundary', chunks: ['a\n\n', '\nb\n\n'] },
    { name: 'every newline its own chunk', chunks: ['a', '\n', '\n', '\n', 'b', '\n', '\n'] },
  ];

  for (const { name, chunks } of cases) {
    let index = 0;
    const stream = new Readable({
      encoding: 'utf8',
      read() {
        if (index < chunks.length) {
          this.push(chunks[index++]);
        } else {
          this.push(null);
        }
      }
    });

    const reader = new nsv.Reader(stream);
    const rows = [];
    for await (const row of reader) {
      rows.push(row);
    }

    const expected = nsv.parse(chunks.join(''));
    if (JSON.stringify(rows) === JSON.stringify(expected)) {
      console.log(`  ✓ ${name}: ${JSON.stringify(rows)}`);
    } else {
      console.error(`✗ ${name}`);
      console.error('  Expected:', expected);
      console.error('  Got:', rows);
      process.exit(1);
    }
  }
  console.log('✓ Empty rows handled correctly\n');
}

// Test 5: Buffer chunks are bytes — result independent of chunk boundaries
async function testBufferChunksAreBytes() {
  console.log('Test 5: Buffer chunks treated as bytes, invariant under chunk boundaries');

  function bufferStream(chunks) {
    let index = 0;
    return new Readable({
      read() {
        this.push(index < chunks.length ? chunks[index++] : null);
      }
    });
  }

  async function readBoth(chunks) {
    const readerRows = [];
    for await (const row of new nsv.Reader(bufferStream(chunks))) {
      readerRows.push(row);
    }
    const readRows = await nsv.read(bufferStream(chunks));
    return [['Reader', readerRows], ['read()', readRows]];
  }

  const cases = [
    { name: '2-byte (é)', text: 'café\n\né\n\n' },
    { name: '3-byte (★)', text: 'a★b\n\n★\n\n' },
    { name: '4-byte (🎉)', text: 'a\u{1f389}b\n\n\u{1f389}\n\n' },
  ];

  for (const { name, text } of cases) {
    const bytes = Buffer.from(text, 'utf8');
    const expected = nsv.parse(bytes);

    const recovered = expected.map(row => row.map(cell => cell.toString('utf8')));
    if (JSON.stringify(recovered) !== JSON.stringify(nsv.parse(text))) {
      console.error(`✗ ${name}: Buffer cells are not byte-faithful`);
      console.error('  Expected:', nsv.parse(text));
      console.error('  Got:', recovered);
      process.exit(1);
    }

    for (let split = 0; split <= bytes.length; split++) {
      const chunks = [bytes.slice(0, split), bytes.slice(split)];
      for (const [path, rows] of await readBoth(chunks)) {
        if (JSON.stringify(rows) !== JSON.stringify(expected)) {
          console.error(`✗ ${name} via ${path}, split at byte ${split}`);
          console.error('  Expected:', expected);
          console.error('  Got:', rows);
          process.exit(1);
        }
      }
    }
    console.log(`  ✓ ${name}: byte-faithful, all ${bytes.length + 1} split positions, Reader and read()`);
  }

  {
    const text = 'a\\nb\n\né\u{1f389}\n\n';
    const bytes = Buffer.from(text, 'utf8');
    const expected = nsv.parse(bytes);
    const escapeSplit = 2;
    const codePointSplit = bytes.length - 4;
    const chunks = [
      bytes.slice(0, escapeSplit),
      bytes.slice(escapeSplit, codePointSplit),
      bytes.slice(codePointSplit),
    ];
    for (const [path, rows] of await readBoth(chunks)) {
      if (JSON.stringify(rows) !== JSON.stringify(expected)) {
        console.error(`✗ combined escape+code-point split via ${path}`);
        console.error('  Expected:', expected);
        console.error('  Got:', rows);
        process.exit(1);
      }
    }
    console.log('  ✓ combined: boundary in escape sequence + boundary in code point');
  }
  console.log('✓ Buffer chunks handled as bytes correctly\n');
}

// Every way to split the input into chunks
function* chunkings(input) {
  yield [input];
  for (let i = 1; i < input.length; i++) {
    for (const rest of chunkings(input.slice(i))) {
      yield [input.slice(0, i), ...rest];
    }
  }
}

// Test 6: Reader yields the rows terminated so far and keeps the rest, however the input is chunked
async function testEveryChunking() {
  console.log('Test 6: Reader matches parse() for every chunking of every short input');

  for (const input of inputs) {
    // Everything up to the last empty line
    const terminated = input.match(/^([^]*\n)?\n|/)[0];

    for (const chunks of chunkings(input)) {
      const reader = new nsv.Reader(Readable.from(chunks));
      const context = `${JSON.stringify(input)} as ${JSON.stringify(chunks)}`;

      assert.deepStrictEqual(await reader.readRows(), nsv.parse(terminated), context);
      assert.strictEqual(reader.partial(), input.slice(terminated.length), context);
    }
  }
  console.log(`✓ ${inputs.length} inputs match\n`);
}

// Test 7: Reader takes no more chunks than it needs
async function testBackpressure() {
  console.log('Test 7: Reader pulls chunks on demand');

  let pulled = 0;
  async function* endless() {
    while (true) {
      pulled++;
      yield 'row\n\n';
    }
  }

  const reader = new nsv.Reader(endless());
  await reader.readRow();
  await reader.readRow();
  assert.strictEqual(pulled, 2);
  console.log('✓ Two rows read, two chunks pulled\n');
}

// Test 8: Reader stays consistent when not simply read to the end
async function testInterruptions() {
  console.log('Test 8: Concurrent reads, breaking off, stream errors');

  const concurrent = new nsv.Reader(Readable.from(['a\n', '\nb\n', '\n']));
  assert.deepStrictEqual(
    await Promise.all([concurrent.readRow(), concurrent.readRow(), concurrent.readRow()]),
    [['a'], ['b'], null]
  );

  const resumed = new nsv.Reader(Readable.from(['a\n\nb\n\n', 'c\n\n']));
  for await (const row of resumed) {
    break;
  }
  assert.deepStrictEqual(await resumed.readRows(), [['b'], ['c']]);

  async function* failing() {
    yield 'a\n\nb';
    throw new Error('connection lost');
  }
  const failed = new nsv.Reader(failing());
  assert.deepStrictEqual(await failed.readRow(), ['a']);
  await assert.rejects(failed.readRow(), /connection lost/);
  await assert.rejects(nsv.read(failing()), /connection lost/);
  console.log('✓ Nothing lost, reordered or swallowed\n');
}

// Test 9: Writer writes whole rows or nothing, waits when the stream is full, reports failures
async function testWriter() {
  console.log('Test 9: Writer with invalid rows, slow and failing streams');

  let output = '';
  let release;
  const slow = new Writable({
    highWaterMark: 8,
    write(chunk, encoding, callback) {
      output += chunk;
      release = callback;
    }
  });
  const writer = new nsv.Writer(slow);

  await assert.rejects(writer.writeRow(['id', 5]), TypeError);
  assert.strictEqual(output, '');

  await writer.writeRow(['fits']); // resolves although nothing was released
  let done = false;
  const blocked = writer.writeRow(['too much']).then(() => { done = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(done, false);
  release();
  release();
  await blocked;
  assert.strictEqual(output, 'fits\n\ntoo much\n\n');

  const failing = new Writable({
    write(chunk, encoding, callback) {
      setImmediate(callback, new Error('disk full'));
    }
  });
  const failure = new Promise(resolve => failing.on('error', resolve));
  await new nsv.Writer(failing).writeRow(['a']); // resolves, the failure comes later
  assert.strictEqual((await failure).message, 'disk full');
  await assert.rejects(new nsv.Writer(failing).writeRow(['b']));
  console.log('✓ No partial rows, waits when needed, fails when broken\n');
}

// Run all tests
(async () => {
  await testChunkedReading();
  await testIncrementalWriting();
  await testInfiniteStream();
  await testEmptyRows();
  await testBufferChunksAreBytes();
  await testEveryChunking();
  await testBackpressure();
  await testInterruptions();
  await testWriter();
  console.log('✓ All streaming tests passed!');
})().catch(error => {
  console.error('✗ Test failed:', error);
  process.exit(1);
});
