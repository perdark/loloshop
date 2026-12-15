'use strict';
// lib/queueView.js buildSearchHits — «البحث الموحد» (2026-12-12). Pure: no DB.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSearchHits, SEARCH_LIMIT } = require('../lib/queueView');

function row(id, over = {}) {
  return {
    id, status: 'pressing', source: 'retail', product_type: 'sash', product_name: 'وشاح',
    student_name: 'طالب', university_name: null, department: null, wholesaler_name: null,
    batch_name: null, deadline: null, search_text: null, price: 25000, group_price: 50000,
    ...over,
  };
}

test('finds a piece at ANY stage, delivered included', () => {
  const rows = [
    row('a', { student_name: 'أحمد علي', status: 'delivered' }),
    row('b', { student_name: 'احمد حسن', status: 'embroidery' }),
    row('c', { student_name: 'زينب' }),
  ];
  const r = buildSearchHits(rows, 'احمد');
  assert.deepEqual(r.data.map((h) => h.id), ['b', 'a']); // still on the line first
  assert.equal(r.total, 2);
});

test('same matcher as the queue: every token, any field, Arabic variants folded', () => {
  const rows = [
    row('a', { student_name: 'فاطمة', department: 'طب الأسنان' }),
    row('b', { student_name: 'فاطمه', department: 'هندسة' }),
    row('c', { student_name: 'سارة', search_text: 'د. فاطمة' }),
  ];
  assert.deepEqual(buildSearchHits(rows, 'فاطمة طب').data.map((h) => h.id), ['a']);
  assert.deepEqual(buildSearchHits(rows, 'فاطمه').data.map((h) => h.id).sort(), ['a', 'b', 'c']);
});

test('short or empty queries return nothing instead of the whole line', () => {
  const rows = [row('a'), row('b')];
  assert.equal(buildSearchHits(rows, '').total, 0);
  assert.equal(buildSearchHits(rows, ' ط ').total, 0);
});

test('caps the list but reports the true total', () => {
  const rows = Array.from({ length: SEARCH_LIMIT + 5 }, (_, i) => row(String(i), { student_name: 'علي' }));
  const r = buildSearchHits(rows, 'علي');
  assert.equal(r.data.length, SEARCH_LIMIT);
  assert.equal(r.total, SEARCH_LIMIT + 5);
});

test('never carries money, whatever the row holds', () => {
  const [h] = buildSearchHits([row('a', { student_name: 'مريم' })], 'مريم').data;
  assert.equal('price' in h, false);
  assert.equal('group_price' in h, false);
});
