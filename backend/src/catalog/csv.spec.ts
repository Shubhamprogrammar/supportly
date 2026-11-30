import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv.js';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, commas and newlines in fields', () => {
    const csv = 'sku,title,price\r\nA1,"Shoe, ""Pro""",10\nB2,"Two\nlines",5\n';
    expect(parseCsv(csv)).toEqual([
      ['sku', 'title', 'price'],
      ['A1', 'Shoe, "Pro"', '10'],
      ['B2', 'Two\nlines', '5'],
    ]);
  });

  it('strips a byte-order mark and keeps a last line without newline', () => {
    expect(parseCsv('﻿a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});
