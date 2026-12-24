/// <reference types="node" />

import { Writable } from 'stream';

/**
 * Escape string for NSV encoding
 * @param str - The string to escape
 * @returns The escaped string
 */
export function escape(str: string): string;

/**
 * Unescape NSV-encoded string
 * @param str - The escaped string
 * @returns The unescaped string
 */
export function unescape(str: string): string;

/**
 * Flatten groups into a sequence with sentinel terminators.
 * @param sentinel - The sentinel value to use as terminator
 * @param groups - The groups to flatten
 * @returns The flattened sequence with sentinel terminators
 */
export function spill<T>(sentinel: T, groups: T[][]): T[];

/**
 * Split a sequence on a sentinel into groups (inverse of spill).
 * Elements after the last sentinel are discarded.
 * @param sentinel - The sentinel value to split on
 * @param sequence - The flat sequence to split
 * @returns The recovered groups
 */
export function unspill<T>(sentinel: T, sequence: T[]): T[][];

/**
 * Parse NSV into array of arrays
 * @param text - NSV formatted string, or its raw bytes
 * @returns Array of rows, each row is an array of cells
 */
export function parse(text: string): string[][];
export function parse(bytes: Uint8Array): Buffer[][];

/**
 * Serialize array of arrays to NSV
 * @param data - Array of rows to serialize
 * @returns NSV formatted string, or Buffer if the cells are bytes
 */
export function stringify(data: string[][]): string;
export function stringify(data: Uint8Array[][]): Buffer;

/**
 * Parse NSV from a readable stream, string, or Buffer
 *
 * Cells are Buffers if the stream has no encoding set, use `read<Buffer>` then.
 * @param input - Stream or data to parse
 * @returns Promise resolving to parsed data
 */
export function read<T extends string | Buffer = string>(input: AsyncIterable<string | Uint8Array> | string | Uint8Array): Promise<T[][]>;

/**
 * Serialize data to NSV and write to stream
 * @param data - Data to serialize
 * @param output - Stream to write to; its default encoding applies to strings
 * @returns Promise that resolves when writing is complete
 */
export function write(data: string[][] | Uint8Array[][], output: Writable): Promise<void>;

/**
 * Writer for incrementally writing NSV rows
 */
export class Writer {
  constructor(stream: Writable);

  /**
   * Write a single row, resolves when the stream can take more
   * @param row - Array of cell values
   */
  writeRow(row: string[] | Uint8Array[]): Promise<void>;

  /**
   * Write multiple rows, resolves when the stream can take more
   * @param rows - Array of rows
   */
  writeRows(rows: string[][] | Uint8Array[][]): Promise<void>;
}

/**
 * Reader for incrementally reading NSV rows
 *
 * Cells are Buffers if the stream has no encoding set, use `Reader<Buffer>` then.
 */
export class Reader<T extends string | Buffer = string> {
  constructor(input: AsyncIterable<string | Uint8Array> | string | Uint8Array);

  /**
   * Read next row
   * @returns Next row or null if no more rows
   */
  readRow(): Promise<T[] | null>;

  /**
   * Read all remaining rows
   * @returns All remaining rows
   */
  readRows(): Promise<T[][]>;

  /**
   * Async iterator support
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<T[]>;

  /**
   * Raw encoded text of the row in progress, as consumed so far
   * @returns The unparsed text, or bytes; empty when there is none
   */
  partial(): T;
}
