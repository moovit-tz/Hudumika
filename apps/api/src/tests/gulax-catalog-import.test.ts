import { describe, it, expect } from 'vitest';
import { parseCsv, csvToRecords, normaliseRow, contentHash, findDuplicateKeys } from '../lib/gereji-catalog-import.js';

describe('gereji catalogue import — CSV', () => {
  it('parses quotes, doubled quotes, CRLF and a BOM', () => {
    const rows = parseCsv('﻿a,b,c\r\n"x, y","say ""hi""",3\r\n\r\n');
    expect(rows).toEqual([['a', 'b', 'c'], ['x, y', 'say "hi"', '3']]);
  });
  it('maps headers and normalises the rest', () => {
    const recs = csvToRecords('Part No,Item Name,Ignore me\nP1,Pad,zzz\n', { 'Part No': 'oem_pn', 'Ignore me': '-' });
    expect(recs).toEqual([{ oem_pn: 'P1', item_name: 'Pad' }]);
  });
});

describe('gereji catalogue import — validation', () => {
  it('accepts a good part and keys it by SKU when the feed has no id', () => {
    const r = normaliseRow('parts', { oem_pn: '04465-60320', name: 'Pad', list_price: '185,000' }, 2);
    expect(r.ok).toBe(true);
    if (r.ok) { expect((r.value as any).list_price).toBe(185000); expect((r.value as any).source_record_id).toBe('nk:04465-60320'); expect((r.value as any).provenance_tier).toBe('unverified'); }
  });
  it('refuses an import that claims verified genuine', () => {
    const r = normaliseRow('parts', { oem_pn: 'X', name: 'Y', provenance_tier: 'verified_genuine' }, 3);
    expect(r.ok).toBe(false);
  });
  it('needs rights for an image and an https link', () => {
    expect(normaliseRow('parts', { oem_pn: 'X', name: 'Y', image_url: 'https://a/b.jpg' }, 2).ok).toBe(false);
    expect(normaliseRow('parts', { oem_pn: 'X', name: 'Y', image_url: 'http://a/b.jpg', image_rights: 'CC BY 4.0' }, 2).ok).toBe(false);
    expect(normaliseRow('parts', { oem_pn: 'X', name: 'Y', image_url: 'https://a/b.jpg', image_rights: 'CC BY 4.0' }, 2).ok).toBe(true);
  });
  it('rejects bad model years and missing market', () => {
    expect(normaliseRow('models', { make: 'Toyota', model: 'Hilux', market: 'TZ', prod_year_from: '2024', prod_year_to: '2016' }, 2).ok).toBe(false);
    expect(normaliseRow('models', { make: 'Toyota', model: 'Hilux' }, 2).ok).toBe(false);
    expect(normaliseRow('models', { make: 'Toyota', model: 'Hilux' }, 2, { market: 'Tanzania' }).ok).toBe(true);
  });
  it('requires evidence for fitment', () => {
    expect(normaliseRow('fitment', { part_ref: 'P1', make: 'Toyota', model: 'Hilux' }, 2).ok).toBe(false);
    const ok = normaliseRow('fitment', { part_ref: 'P1', make: 'Toyota', model: 'Hilux', fits: 'no', evidence: 'EPC page 12' }, 2);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect((ok.value as any).fits).toBe(false);
  });
});

describe('gereji catalogue import — idempotency', () => {
  it('hashes the same content the same regardless of key order', () => {
    expect(contentHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(contentHash({ b: [1, { d: 3, c: 2 }], a: 1 }));
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: 2 }));
  });
  it('finds the same record twice in one file', () => {
    const rows = [2, 3, 4].map(n => normaliseRow('parts', { oem_pn: n === 4 ? 'B' : 'A', name: 'x' }, n));
    const dups = findDuplicateKeys('parts', rows);
    expect([...dups.values()]).toEqual([[2, 3]]);
  });
});
