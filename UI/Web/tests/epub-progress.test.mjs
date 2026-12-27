import assert from 'node:assert/strict';
import test from 'node:test';
import {EpubProgress} from '../src/app/book-reader/_components/book-reader/epub-progress.ts';

test('restoring a position does not establish reading intent', () => {
  const progress = new EpubProgress();
  progress.open(0, 1);
  assert.equal(progress.consumeScroll(900), null);
  assert.equal(progress.completed, false);
});

test('a single document remains in progress until its end', () => {
  const progress = new EpubProgress();
  progress.open(0, 1);
  progress.beginScroll(0);
  progress.beginScroll(200);
  assert.equal(progress.consumeScroll(250), 'forward');
  assert.equal(progress.record(0, 1, false), 0);
  assert.equal(progress.completed, false);
  assert.equal(progress.record(0, 1, true), 1);
  assert.equal(progress.record(0, 1, true), null);
  assert.equal(progress.record(0, 1, false), null);
});

test('only the end of the final document completes a book', () => {
  const progress = new EpubProgress();
  progress.open(0, 3);
  assert.equal(progress.record(0, 3, true), 0);
  assert.equal(progress.record(1, 3, true), 1);
  assert.equal(progress.record(2, 3, false), 2);
  assert.equal(progress.record(2, 3, true), 3);
});

test('a completed entry stays complete until explicitly reset', () => {
  const progress = new EpubProgress();
  progress.open(3, 3);
  assert.equal(progress.record(1, 3, false), null);
  progress.open(0, 3);
  assert.equal(progress.record(1, 3, false), 1);
});

test('reflow and chapter changes invalidate earlier input', () => {
  const progress = new EpubProgress();
  progress.beginScroll(20);
  progress.cancelScroll();
  assert.equal(progress.consumeScroll(50), null);
  progress.beginScroll(10);
  progress.open(0, 1);
  assert.equal(progress.consumeScroll(200), null);
});

test('stationary and backward input are distinct from forward reading', () => {
  const progress = new EpubProgress();
  progress.beginScroll(40);
  assert.equal(progress.consumeScroll(40), null);
  progress.beginScroll(40);
  assert.equal(progress.consumeScroll(10), 'backward');
  assert.equal(progress.consumeScroll(40), null);
});
