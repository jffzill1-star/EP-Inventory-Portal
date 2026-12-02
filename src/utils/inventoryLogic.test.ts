import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getStockStatus,
  searchSupplies,
  extractInfoFromOCR,
  parseQSightCSV,
  exportSuppliesToCSV,
  extractGTINFromUDI,
  parseGS1UDI,
  resolveScannedSupply,
} from './inventoryLogic';
import { Supply } from '../types/inventory';

const mockSupplies: Supply[] = [
  {
    catalogNo: 'M004FARAWAVE31',
    productId: '00884450123456',
    description: 'Farawave Pulsed Field Ablation Catheter 31mm',
    alias: 'PFA Loop Catheter',
    quantityOnHand: 4,
    parLevel: 6,
    manufacturer: 'Boston Scientific',
    category: 'Ablation Catheter',
    epicCdm: 'CDM-88401',
    unitCost: 4250.5,
  },
  {
    catalogNo: 'AFAPRO28',
    description: 'Arctic Front Advance Pro Cryoballoon 28mm',
    alias: 'Cryo Balloon',
    quantityOnHand: 0,
    parLevel: 4,
    manufacturer: 'Medtronic',
  },
  {
    catalogNo: 'D133602',
    description: 'Advisor HD Grid Mapping Catheter Sensor Enabled',
    alias: 'HD Grid',
    quantityOnHand: 8,
    parLevel: 4,
    manufacturer: 'Abbott',
  },
];

test('searchSupplies matches catalog number and productId', () => {
  const res = searchSupplies(mockSupplies, 'M004FARAWAVE31');
  assert.equal(res.length, 1);
  assert.equal(res[0].catalogNo, 'M004FARAWAVE31');

  const byGtin = searchSupplies(mockSupplies, '(01)00884450123456(17)271130');
  assert.equal(byGtin.length, 1);
  assert.equal(byGtin[0].catalogNo, 'M004FARAWAVE31');
});

test('searchSupplies matches alias or partial description', () => {
  const res = searchSupplies(mockSupplies, 'cryo');
  assert.equal(res.length, 1);
  assert.equal(res[0].catalogNo, 'AFAPRO28');
});

test('getStockStatus flags out of stock, low stock, and adequate', () => {
  assert.equal(getStockStatus(0, 4).status, 'critical');
  assert.equal(getStockStatus(2, 6).status, 'critical'); // < 50% par
  assert.equal(getStockStatus(4, 6).status, 'low'); // < par
  assert.equal(getStockStatus(6, 6).status, 'adequate');
  assert.equal(getStockStatus(15, 6).status, 'overstocked'); // > 2x par
});

test('extractInfoFromOCR extracts REF and LOT from simulated hospital label', () => {
  const ocrText = `
    BOSTON SCIENTIFIC CORP
    FARAWAVE PFA CATHETER
    REF: M004FARAWAVE31
    LOT: 3349182A
    EXP: 2027-08-31
    STERILE EO
  `;
  const info = extractInfoFromOCR(ocrText);
  assert.equal(info.catalogNo, 'M004FARAWAVE31');
  assert.equal(info.lot, '3349182A');
});

test('extractGTINFromUDI parses parenthesized and raw GS1 UDI barcodes', () => {
  assert.equal(extractGTINFromUDI('(01)00884450123456(17)271130(10)LOT123'), '00884450123456');
  assert.equal(extractGTINFromUDI(']C101008844501234561727113010LOT123'), '00884450123456');
  assert.equal(extractGTINFromUDI(']d20100884450123456'), '00884450123456');
  assert.equal(extractGTINFromUDI('00884450123456'), '00884450123456');
  assert.equal(extractGTINFromUDI('M004FARAWAVE31'), undefined);
});

test('parseGS1UDI extracts GTIN, Expiration Date, and Lot Number from Merit Medical GS1-128 label', () => {
  const parsed = parseGS1UDI('01008844504680121729082510I3284767');
  assert.equal(parsed.gtin, '00884450468012');
  assert.equal(parsed.expirationDate, '2029-08-25');
  assert.equal(parsed.lotNumber, 'I3284767');
});

test('resolveScannedSupply resolves linked GTIN, unlinked GTIN, and direct catalog #', () => {
  const linked = resolveScannedSupply(mockSupplies, '(01)00884450123456(17)271130(10)LOT9');
  assert.equal(linked.supply?.catalogNo, 'M004FARAWAVE31');
  assert.equal(linked.extractedGtin, '00884450123456');

  const unlinked = resolveScannedSupply(mockSupplies, '(01)00999999000001(10)LOT1');
  assert.equal(unlinked.supply, undefined);
  assert.equal(unlinked.extractedGtin, '00999999000001');

  const direct = resolveScannedSupply(mockSupplies, 'REF: AFAPRO28');
  assert.equal(direct.supply?.catalogNo, 'AFAPRO28');
  assert.equal(direct.extractedGtin, undefined);
});

test('parseQSightCSV and exportSuppliesToCSV round-trip correctly including Product ID and cost fields', () => {
  const exported = exportSuppliesToCSV(mockSupplies);
  const parsed = parseQSightCSV(exported);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.supplies.length, 3);
  assert.equal(parsed.supplies[0].catalogNo, 'M004FARAWAVE31');
  assert.equal(parsed.supplies[0].productId, '00884450123456');
  assert.equal(parsed.supplies[0].quantityOnHand, 4);
  assert.equal(parsed.supplies[0].category, 'Ablation Catheter');
  assert.equal(parsed.supplies[0].epicCdm, 'CDM-88401');
  assert.equal(parsed.supplies[0].unitCost, 4250.5);
});
