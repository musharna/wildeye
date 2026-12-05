import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneFold } from './phoneFold.js';

// The open SPECIES panel covered the top half of a phone's globe (critic 2026-12-05). These pin who folds it, where focus goes, and
// what a cancel gives back.
const rig = ({ phone = true, open = true } = {}) => {
  const doc = { activeElement: null, body: { name: 'body' } };
  const node = (name) => ({ name, isConnected: true, focus() { doc.activeElement = this; } });
  const armButton = node('arm');
  const openButton = node('open');
  const close = node('card-close');
  const classes = new Set(open ? [] : ['collapsed']);
  const calls = [];
  const panel = {
    classList: { contains: (c) => classes.has(c) },
    contains: (n) => n === armButton || n === openButton,
    querySelector: (sel) => (sel === '.panel-collapse-btn' ? openButton : null),
  };
  const setPanelCollapsed = (c) => { calls.push(c); if (c) classes.add('collapsed'); else classes.delete('collapsed'); };
  const fold = createPhoneFold({ isPhone: () => phone, panel, setPanelCollapsed, cardClose: () => close, doc });
  return { fold, doc, armButton, openButton, close, calls, collapsed: () => classes.has('collapsed') };
};

test('armed on a phone: the panel folds, focus goes to the card ×, and a cancel gives both back', () => {
  const r = rig();
  r.armButton.focus();
  r.fold.fold('armed');
  assert.equal(r.collapsed(), true);
  assert.equal(r.doc.activeElement, r.close);
  r.fold.onArmedChange(false, 'cancel');
  assert.equal(r.collapsed(), false);
  assert.equal(r.doc.activeElement, r.armButton);
});

test('armed then picked: the panel stays folded for the results card', () => {
  const r = rig();
  r.armButton.focus();
  r.fold.fold('armed');
  r.fold.onArmedChange(false, 'pick');
  assert.equal(r.collapsed(), true);
  assert.deepEqual(r.calls, [true]);
  // and a later cancel of another arm (not folded by us) gives nothing back
  r.fold.onArmedChange(false, 'cancel');
  assert.deepEqual(r.calls, [true]);
});

test('mapped on a phone: the panel folds and focus that was inside goes to its own open button; a cancel later reopens nothing', () => {
  const r = rig();
  r.armButton.focus();
  r.fold.fold('mapped');
  assert.equal(r.collapsed(), true);
  assert.equal(r.doc.activeElement, r.openButton);
  r.fold.onArmedChange(false, 'cancel');
  assert.equal(r.collapsed(), true);
});

test('focus outside the panel stays where it is', () => {
  const r = rig();
  const elsewhere = { isConnected: true, focus() { r.doc.activeElement = this; } };
  elsewhere.focus();
  r.fold.fold('armed');
  assert.equal(r.collapsed(), true);
  assert.equal(r.doc.activeElement, elsewhere);
});

test('not a phone, or already folded: nothing moves (positive control above folds the same rig)', () => {
  const wide = rig({ phone: false });
  wide.fold.fold('armed');
  wide.fold.fold('mapped');
  assert.deepEqual(wide.calls, []);
  const shut = rig({ open: false });
  shut.fold.fold('armed');
  shut.fold.onArmedChange(false, 'cancel');
  assert.deepEqual(shut.calls, []);
});

// A tapped suggestion is removed before the choice lands, so the browser leaves focus on the body (review #201): the fold puts it on the
// panel's open button. Focus on something else outside the panel (test above) is still left alone.
test('mapped after the focused suggestion was removed: focus goes from the body to the panel\'s open button', () => {
  const r = rig();
  r.doc.activeElement = r.doc.body;
  r.fold.fold('mapped');
  assert.equal(r.collapsed(), true);
  assert.equal(r.doc.activeElement, r.openButton);
});
