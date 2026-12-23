/**
 * NSV (Newline-Separated Values) format parser and serializer
 *
 * NSV is a plain text data format for sequences of sequences.
 * - Each cell is terminated by a newline
 * - Each row is terminated by an additional newline (an empty line)
 * - Backslash escapes: \\ for \, \n for newline, lone \ for empty cell
 */

/**
 * Unescape NSV-encoded string
 * @param {string} str - The escaped string
 * @returns {string} The unescaped string
 */
function unescape(str) {
  if (str === '\\') {
    return '';
  }
  if (!str.includes('\\')) {
    return str;
  }

  let result = '';
  let i = 0;

  while (i < str.length) {
    if (str[i] === '\\') {
      if (i + 1 < str.length) {
        const next = str[i + 1];
        if (next === '\\') {
          result += '\\';
          i += 2;
        } else if (next === 'n') {
          result += '\n';
          i += 2;
        } else {
          // Unknown escape sequence - pass through literal backslash
          result += str[i];
          i += 1;
        }
      } else {
        // Dangling backslash at end - strip it per spec
        i += 1;
      }
    } else {
      result += str[i];
      i += 1;
    }
  }

  return result;
}

/**
 * Escape string for NSV encoding
 * @param {string} str - The string to escape
 * @returns {string} The escaped string
 */
function escape(str) {
  if (str === '') {
    return '\\';
  }

  return str
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n');
}

// Bytes are carried as latin1 strings internally: lossless, one char per byte.
// These must never reach the caller, convert back to Buffer first.
function bytesToLatin1(bytes) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
}

function latin1ToBuffer(str) {
  return Buffer.from(str, 'latin1');
}

/**
 * Parse NSV into array of arrays
 * @param {string|Uint8Array} text - NSV formatted string, or its raw bytes
 * @returns {string[][]|Buffer[][]} Array of rows, each row is an array of cells;
 *   cells are strings if given a string, Buffers if given bytes
 */
function parse(text) {
  if (ArrayBuffer.isView(text)) {
    return parse(bytesToLatin1(text)).map(row => row.map(latin1ToBuffer));
  }
  if (!text) {
    return [];
  }

  // Use same algorithm as Python/Scala/Rust implementations
  const data = [];
  let row = [];
  let start = 0;

  for (let pos = 0; pos < text.length; pos++) {
    if (text[pos] === '\n') {
      if (pos - start >= 1) {
        // There's content before this newline - it's a cell
        row.push(unescape(text.substring(start, pos)));
      } else {
        // Empty line - row is complete
        data.push(row);
        row = [];
      }
      start = pos + 1;
    }
  }

  // Handle any remaining content after the last newline
  if (start < text.length) {
    row.push(unescape(text.substring(start)));
  }

  // Append final row if it has content
  if (row.length > 0) {
    data.push(row);
  }

  return data;
}

/**
 * Serialize array of arrays to NSV
 * @param {string[][]|Uint8Array[][]} data - Array of rows to serialize
 * @returns {string|Buffer} NSV formatted string, or Buffer if the cells are bytes
 */
function stringify(data) {
  // Use same algorithm as Python/Scala/Rust: build lines array
  const lines = [];
  let strings = false;
  let bytes = false;

  for (const row of data) {
    for (const cell of row) {
      if (ArrayBuffer.isView(cell)) {
        bytes = true;
        lines.push(escape(bytesToLatin1(cell)));
      } else {
        strings = true;
        lines.push(escape(cell));
      }
    }

    // Empty string represents row terminator
    lines.push('');
  }

  // Trailing empty string makes join terminate every line, not just separate them
  lines.push('');
  if (strings && bytes) {
    throw new TypeError('Cannot mix string and Buffer cells, the encoding is ambiguous');
  }
  const text = lines.join('\n');
  return bytes ? latin1ToBuffer(text) : text;
}

/**
 * Parse NSV from a readable stream or string
 * @param {NodeJS.ReadableStream|string} input - Stream or string to parse
 * @returns {Promise<string[][]|Buffer[][]>} Promise resolving to parsed data;
 *   cells are Buffers if the stream has no encoding set
 */
async function read(input) {
  if (typeof input === 'string') {
    return parse(input);
  }

  // Handle stream
  const chunks = [];

  return new Promise((resolve, reject) => {
    input.on('data', chunk => chunks.push(chunk));
    input.on('end', () => {
      try {
        const isText = chunks.every(chunk => typeof chunk === 'string');
        resolve(parse(isText ? chunks.join('') : Buffer.concat(chunks)));
      } catch (error) {
        reject(error);
      }
    });
    input.on('error', reject);
  });
}

/**
 * Serialize data to NSV and write to stream
 * @param {string[][]|Uint8Array[][]} data - Data to serialize
 * @param {NodeJS.WritableStream} output - Stream to write to; its default encoding applies to strings
 * @returns {Promise<void>} Promise that resolves when writing is complete
 */
async function write(data, output) {
  const text = stringify(data);

  return new Promise((resolve, reject) => {
    output.write(text, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

/**
 * Create a writer for incrementally writing NSV rows
 */
class Writer {
  /**
   * @param {NodeJS.WritableStream} stream - The stream to write to
   */
  constructor(stream) {
    this.stream = stream;
  }

  /**
   * Write a single row
   * @param {(string|Uint8Array)[]} row - Array of cell values
   * @returns {Promise<void>}
   */
  async writeRow(row) {
    // Write each cell followed by newline
    for (const cell of row) {
      this.stream.write(ArrayBuffer.isView(cell)
        ? latin1ToBuffer(escape(bytesToLatin1(cell)) + '\n')
        : escape(cell) + '\n');
    }

    // Write row terminator (empty line)
    return new Promise((resolve, reject) => {
      this.stream.write('\n', (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  /**
   * Write multiple rows
   * @param {(string|Uint8Array)[][]} rows - Array of rows
   * @returns {Promise<void>}
   */
  async writeRows(rows) {
    for (const row of rows) {
      await this.writeRow(row);
    }
  }
}

/**
 * Create a reader for incrementally reading NSV rows
 *
 * Cells are Buffers if the stream has no encoding set, strings otherwise
 */
class Reader {
  /**
   * @param {NodeJS.ReadableStream|string} input - Stream or string to read from
   */
  constructor(input) {
    this.input = input;
    this._partial = '';
    this._bytes = null; // whether chunks are bytes, unknown until the first one
    this._atLineStart = true;
    this._rowQueue = [];
    this._rowQueueHead = 0;
    this._started = false;
    this._ended = false;
    this._error = null;
  }

  /**
   * Start streaming if not already started
   * @private
   */
  _start() {
    if (this._started) return;
    this._started = true;

    // If input is a string, process it directly
    if (typeof this.input === 'string') {
      this._processChunk(this.input);
      this._ended = true;
      return;
    }

    // Otherwise set up stream handlers
    this.input.on('data', (chunk) => {
      try {
        const bytes = typeof chunk !== 'string';
        if (this._bytes === null) {
          this._bytes = bytes;
        } else if (this._bytes !== bytes) {
          throw new TypeError('Cannot mix string and Buffer chunks, the encoding is ambiguous');
        }
        this._processChunk(bytes ? bytesToLatin1(chunk) : chunk);
      } catch (error) {
        this._error = error;
      }
    });

    this.input.on('end', () => {
      this._ended = true;
    });

    this.input.on('error', (error) => {
      this._error = error;
    });
  }

  /**
   * Process a chunk of text, extracting complete rows
   * @private
   */
  _processChunk(text) {
    if (text.length === 0) {
      return;
    }
    let end = text.lastIndexOf('\n\n');
    if (end !== -1) {
      end += 2;
    } else if (text[0] === '\n' && this._atLineStart) {
      end = 1;
    }
    this._atLineStart = text[text.length - 1] === '\n';
    if (end === -1) {
      this._partial += text;
      return;
    }
    for (const row of parse(this._partial + text.slice(0, end))) {
      this._rowQueue.push(this._bytes ? row.map(latin1ToBuffer) : row);
    }
    this._partial = end < text.length ? text.slice(end) : '';
  }

  /**
   * Read next row
   * @returns {Promise<string[]|Buffer[]|null>} Next row or null if no more rows
   */
  async readRow() {
    this._start();

    // Wait for a row to be available or stream to finish
    while (this._rowQueueHead === this._rowQueue.length && !this._ended) {
      if (this._error) throw this._error;
      // Wait a tick for more data
      await new Promise(resolve => setImmediate(resolve));
    }

    if (this._error) throw this._error;

    if (this._rowQueueHead < this._rowQueue.length) {
      const row = this._rowQueue[this._rowQueueHead++];
      if (this._rowQueueHead === this._rowQueue.length) {
        this._rowQueue = [];
        this._rowQueueHead = 0;
      }
      return row;
    }

    return null;
  }

  /**
   * Read all remaining rows
   * @returns {Promise<string[][]|Buffer[][]>} All remaining rows
   */
  async readRows() {
    const rows = [];
    let row;
    while ((row = await this.readRow()) !== null) {
      rows.push(row);
    }
    return rows;
  }

  /**
   * Async iterator support
   */
  async *[Symbol.asyncIterator]() {
    let row;
    while ((row = await this.readRow()) !== null) {
      yield row;
    }
  }

  /**
   * Raw encoded text of the row in progress, as consumed so far
   * @returns {string|Buffer} The unparsed text, or bytes; empty when there is none
   */
  partial() {
    this._start();

    return this._bytes ? latin1ToBuffer(this._partial) : this._partial;
  }
}

/**
 * Flatten groups into a sequence with sentinel terminators.
 *
 * spill('', [['a', 'b'], ['c']]) → ['a', 'b', '', 'c', '']
 * spill('\n', ['abc', 'de'])     → [...'abc', '\n', ...'de', '\n']
 *
 * @template T
 * @param {T} sentinel - The sentinel value to use as terminator
 * @param {T[][]} groups - The groups to flatten
 * @returns {T[]} The flattened sequence with sentinel terminators
 */
function spill(sentinel, groups) {
  const result = [];
  for (const group of groups) {
    for (const element of group) {
      result.push(element);
    }
    result.push(sentinel);
  }
  return result;
}

/**
 * Split a sequence on a sentinel into groups (inverse of spill).
 *
 * unspill('', ['a', 'b', '', 'c', '']) → [['a', 'b'], ['c']]
 *
 * @template T
 * @param {T} sentinel - The sentinel value to split on
 * @param {T[]} sequence - The flat sequence to split
 * @returns {T[][]} The recovered groups
 */
function unspill(sentinel, sequence) {
  const groups = [];
  let current = [];
  for (const element of sequence) {
    if (element === sentinel) {
      groups.push(current);
      current = [];
    } else {
      current.push(element);
    }
  }
  // Any remaining elements form an unterminated group
  if (current.length > 0 || groups.length === 0) {
    groups.push(current);
  }
  return groups;
}

// Export API
module.exports = {
  parse,
  stringify,
  escape,
  unescape,
  read,
  write,
  Writer,
  Reader,
  spill,
  unspill,
};
