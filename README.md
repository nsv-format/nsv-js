[![CI](https://github.com/nsv-format/nsv-js/workflows/CI/badge.svg)](https://github.com/nsv-format/nsv-js/actions)

# NSV JS

JavaScript implementation of the [NSV (Newline-Separated Values)](https://nsv-format.org) format.

## Installation

```bash
npm install @nsv-format/nsv
```

## Basic usage

```javascript
import * as nsv from '@nsv-format/nsv';

// Parse NSV text
const data = nsv.parse('name\nemail\n\nAlice\nalice@example.com\n\n');
// => [['name', 'email'], ['Alice', 'alice@example.com']]

// Serialize to NSV
const text = nsv.stringify([['name', 'email'], ['Alice', 'alice@example.com']]);
// => 'name\nemail\n\nAlice\nalice@example.com\n\n'
```


## Streaming

For large files, one can use `Reader` and `Writer` to process data incrementally without loading everything into memory:

```javascript
import fs from 'fs';

const reader = new nsv.Reader(fs.createReadStream('input.nsv', { encoding: 'utf8' }));
const writer = new nsv.Writer(fs.createWriteStream('output.nsv'));

for await (const row of reader) {
  const processed = row.map(cell => cell.toUpperCase());
  await writer.writeRow(processed);
}
```

The `Writer` waits only when the stream is full, so failures may come after `writeRow` is done: listen to the stream's `error` event.

The `Reader` parses incrementally as data arrives, and only takes more once you ask for it, so infinite streams are fine.  
Any async iterable of chunks will do, including the web streams:

```javascript
const response = await fetch(url);
const reader = new nsv.Reader(response.body.pipeThrough(new TextDecoderStream()));
```

**Encoding:** NSV does not prescribe one, and neither does this library.  
Same as with `fs.readFile`, set an encoding to get strings, or omit it to get the cells as raw `Buffer`s:

```javascript
await nsv.read(fs.createReadStream('input.nsv', { encoding: 'utf8' })); // string cells
await nsv.read(fs.createReadStream('input.nsv'));                       // Buffer cells
```

`parse` and `stringify` follow the same rule: strings in, strings out; Buffers in, Buffers out.  
When writing, `Buffer` cells go out as they are, strings use the stream's default encoding (UTF-8, unless changed).

**Stream API:**
- `read(stream)` - read entire stream into memory as array
- `write(data, stream)` - write entire array to stream
- `reader.readRow()` - read next row (returns `null` when done)
- `reader.readRows()` - read all remaining rows into array
- `reader.partial()` - raw text (or bytes) of the row in progress
- `writer.writeRow(row)` - write a single row
- `writer.writeRows(rows)` - write multiple rows

## In the browser

The library is a single ES module, so there is no need for a bundler:

```html
<script type="module">
  import * as nsv from 'https://cdn.jsdelivr.net/npm/@nsv-format/nsv/index.js';

  const response = await fetch('data.nsv');
  const data = nsv.parse(await response.text());
</script>
```

- Safari cannot iterate over web streams yet, `Reader` needs an adapter there, see [below](#vendor)
- Raw bytes are only supported where `Buffer` is, decode them first
- `write` and `Writer` are for Node streams

## Spill/unspill

Flatten/recover seqseq dimension with terminators.

```javascript
const flat = nsv.spill('', [['a', 'b'], ['c']]);
// => ['a', 'b', '', 'c', '']

const structured = nsv.unspill('', flat);
// => [['a', 'b'], ['c']]
```

Generic — works with any sentinel type. These decompose the encode/decode pipeline:

```
encode = spill('\n') ∘ spill('') ∘ map(map(escape))
decode = map(map(unescape)) ∘ unspill('') ∘ unspill('\n')
```

## TypeScript

Type definitions are included:

```typescript
import * as nsv from '@nsv-format/nsv';

const data: string[][] = nsv.parse(text);
```

## Vendor

The core NSV format is frozen by-design.  
Unless you rely on ENSV features or need raw bytes, copying the code below directly to your codebase may be the better way to handle NSV files.  
Controllable code, controllable interfaces, zero chance of a supply-chain attack.

For strings, these are drop-in replacements for their namesakes in the library:

```javascript
export const escape = s => s === '' ? '\\' : s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');

// `\\` → `\`, `\n` → LF, dangling `\` → nothing, the rest is left as is
export const unescape = s => s.includes('\\')
  ? s.replace(/\\(\\|n|$)/g, (_, c) => c === 'n' ? '\n' : c)
  : s;

export function parse(text) {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop(); // LF terminates lines, split separates them

  const rows = [];
  let row = [];
  for (const line of lines) {
    if (line !== '') {
      row.push(unescape(line));
    } else {
      rows.push(row);
      row = [];
    }
  }
  if (row.length > 0) rows.push(row); // unterminated final row
  return rows;
}

export function stringify(rows) {
  return rows.map(row => row.map(cell => escape(cell) + '\n').join('') + '\n').join('');
}

// Yields rows as they get completed, discards the unterminated final row.
// Takes any async iterable of strings, chunk boundaries can be anywhere
export async function* readRows(chunks) {
  let rest = '';
  let row = [];
  for await (const chunk of chunks) {
    const lines = chunk.split('\n');
    lines[0] = rest + lines[0];
    rest = lines.pop();
    for (const line of lines) {
      if (line !== '') {
        row.push(unescape(line));
      } else {
        yield row;
        row = [];
      }
    }
  }
}
```

If you don't need streaming, omit `readRows`. If you do, this is how to consume an API with it:

```javascript
const response = await fetch(url);
for await (const row of readRows(response.body.pipeThrough(new TextDecoderStream()))) {
  console.log(row);
}
```

Safari cannot iterate over web streams yet, wrap the stream in this if you need to support it:

```javascript
async function* iterate(stream) {
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel();
  }
}
```

