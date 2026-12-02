import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDynamicAddress,
  getDynamicBreadcrumbTokens,
  formatSection,
  formatVerticalTier,
} from './locationFormatter';

test('Dynamic Address Rule: Example 1 - Area and Asset only', () => {
  const loc = {
    area: 'Sterile Core',
    asset: 'Affera Cart',
  };

  const formatted = formatDynamicAddress(loc);
  assert.equal(formatted, 'Sterile Core › Affera Cart');

  const tokens = getDynamicBreadcrumbTokens(loc);
  assert.equal(tokens.length, 2);
  assert.equal(tokens[0].value, 'Sterile Core');
  assert.equal(tokens[1].value, 'Affera Cart');
});

test('Dynamic Address Rule: Example 2 - Outer Core, Rack 1, Right, Shelf 2', () => {
  const loc = {
    area: 'Outer Core',
    asset: 'Rack 1',
    section: 'Right',
    storageType: 'Shelf',
    storageNumber: '2',
  };

  const formatted = formatDynamicAddress(loc);
  assert.equal(formatted, 'Outer Core › Rack 1 › Right Section › Shelf 2');

  const tokens = getDynamicBreadcrumbTokens(loc);
  assert.equal(tokens.length, 4);
  assert.equal(tokens[2].value, 'Right Section');
  assert.equal(tokens[3].value, 'Shelf 2');
});

test('Dynamic Address Rule: Ignores empty or undefined levels', () => {
  const loc = {
    area: 'Lab 1',
    asset: 'Cryo Catheter Cart',
    section: '',
    storageType: '',
    storageNumber: undefined,
    position: 'Hook 3',
    coordinate: undefined,
  };

  const formatted = formatDynamicAddress(loc);
  assert.equal(formatted, 'Lab 1 › Cryo Catheter Cart › Hook 3');

  const tokens = getDynamicBreadcrumbTokens(loc);
  assert.equal(tokens.length, 3);
  assert.equal(tokens[0].value, 'Lab 1');
  assert.equal(tokens[1].value, 'Cryo Catheter Cart');
  assert.equal(tokens[2].value, 'Hook 3');
});

test('Dynamic Address Rule: Full 7-level coordinate address', () => {
  const loc = {
    area: 'EP Supply Room 1',
    asset: 'RFID Cabinet',
    section: 'Center',
    storageType: 'Drawer',
    storageNumber: '3',
    position: 'Tray 2',
    coordinate: 'B2',
  };

  const formatted = formatDynamicAddress(loc);
  assert.equal(formatted, 'EP Supply Room 1 › RFID Cabinet › Center Section › Drawer 3 › Tray 2 › Coord B2');
});

test('formatSection helper avoids double suffixes', () => {
  assert.equal(formatSection('Left'), 'Left Section');
  assert.equal(formatSection('Left Section'), 'Left Section');
  assert.equal(formatSection(''), '');
});

test('formatVerticalTier handles unified levels and legacy type/number cleanly', () => {
  assert.equal(formatVerticalTier('3', 'Shelf'), 'L3 (Shelf)');
  assert.equal(formatVerticalTier('3', ''), 'L3');
  assert.equal(formatVerticalTier(undefined, 'Shelf', '4'), 'Shelf 4');
  assert.equal(formatVerticalTier(undefined, 'Shelf', 'Shelf 4'), 'Shelf 4');
  assert.equal(formatVerticalTier(undefined, 'Hanger', '1'), 'Hanger 1');
  assert.equal(formatVerticalTier(undefined, '', 'Shelf 2'), 'Shelf 2');
});
