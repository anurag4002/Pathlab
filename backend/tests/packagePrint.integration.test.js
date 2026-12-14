process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'package-print';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const path = require('node:path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Report = require('../src/models/Report');
const Patient = require('../src/models/Patient');
const Bill = require('../src/models/Bill');
const BillItem = require('../src/models/BillItem');
const Test = require('../src/models/Test');
const TestPanel = require('../src/models/TestPanel');
const Signature = require('../src/models/Signature');
const Doctor = require('../src/models/Doctor');
const TestCategory = require('../src/models/TestCategory');
const TestPackage = require('../src/models/TestPackage');
const storageService = require('../src/services/storageService');
const reportController = require('../src/controllers/reportController');
const { reportPdfDownload } = reportController;
let database, patient, testDefinition, panel, doctor;
const admin = { _id: new mongoose.Types.ObjectId(), role: 'Admin' };

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri());
  const category = await TestCategory.create({ name: 'Biochemistry' });
  patient = await Patient.create({ name: 'PDF Patient Identity', registrationNumber: 'PDF-001', age: 32, gender: 'Female', phone: '9999999999' });
  doctor = await Doctor.create({ name: 'PDF Referring Doctor', phone: '9999999999' });
  testDefinition = await Test.create({ name: 'ALT', code: 'ALT', price: 0, category: category._id, sampleType: 'Blood', interpretation: 'Clinical significance\nComplete catalog explanation.' });
  panel = await TestPanel.create({ name: 'Liver Function Test', price: 0, tests: [testDefinition._id] });
});
after(async () => { await mongoose.disconnect(); await database?.stop(); });

async function fixture() {
  const bill = await Bill.create({ billNumber: `PDF-${new mongoose.Types.ObjectId()}`, patient: patient._id, totalAmount: 0, dueAmount: 0, createdBy: admin._id, referringDoctor: doctor._id });
  await BillItem.create({ billId: bill._id, itemType: 'TestPanel', itemId: panel._id, name: panel.name, price: 0 });
  return Report.create({ patient: patient._id, bill: bill._id, registrationNumber: 'PDF-001', uploadedBy: admin._id, entryMode: 'inhouse', results: [{ test: testDefinition._id, testName: 'ALT', value: '42', unit: 'U/L' }] });
}
async function render(report, query = {}, user = admin, requestHeaders = {}) {
  const headers = {};
  const res = { statusCode: 200, setHeader(name, value) { headers[name] = value; }, send(bytes) { this.bytes = bytes; return this; }, status(code) { this.statusCode = code; return this; }, end() { return this; } };
  await reportPdfDownload({ params: { id: String(report._id) }, query, user, headers: requestHeaders }, res, error => { throw error; });
  return { bytes: res.bytes, headers, status: res.statusCode };
}
function textOf(pdf) {
  // PDFKit ends streams with "\nendstream". Do not strip a "\r" before it: a
  // compressed stream may end with that byte, and dropping it made the stream
  // unreadable (no text found) about once in 256 renders.
  return [...pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)].map(match => {
    try {
      const stream = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
      return [...stream.matchAll(/<([\da-f]+)>/gi)].map(m => Buffer.from(m[1], 'hex').toString('latin1')).join('');
    } catch { return ''; }
  }).join('\n');
}


// Real packages (Surgical profile, Nasha Mukti) are bundles of SINGLE tests.
// Where a package holds every test of a panel (all CBC tests), those print as
// that panel - one table under the panel title, as when the panel is billed.
// Leftover single tests print as if billed on their own. A panel inside a
// larger one (Bilirubin inside LFT) does not split the larger one.
test('a package prints the panels it fully contains, like billing them', async () => {
  const TestPanel = require('../src/models/TestPanel');
  const haem = await TestCategory.findOne({ name: 'Haematology' }) || await TestCategory.create({ name: 'Haematology' });
  const bio = await TestCategory.findOne({ name: 'Biochemistry' });
  // Essays come from the catalog import (as in the live catalog), which a
  // panel does not print under its table.
  const single = (name, code, category, interpretation = '') => Test.create({ name, code, price: 0, category: category._id, sampleType: 'Blood', interpretation,
    ...(interpretation ? { sourceInterpretation: { text: interpretation } } : {}) });
  const hb = await single('Hemoglobin', 'HBP', haem);
  const tlc = await single('Total Leukocyte Count', 'TLCP', haem, 'TLC ESSAY');
  const plt = await single('Platelet Count', 'PLTP', haem, 'PLATELET ESSAY');
  const tbil = await single('Serum Bilirubin (Total)', 'TBILP', bio);
  const dbil = await single('Serum Bilirubin (Direct)', 'DBILP', bio);
  const sgot = await single('SGOT (AST)', 'SGOTP', bio, 'SGOT ESSAY');
  const urea = await single('Serum Urea', 'UREAP', bio);
  const cbc = await TestPanel.create({ name: 'Complete Blood Count (CBC)', price: 0, category: haem._id, tests: [hb._id, tlc._id, plt._id], description: 'CBC PANEL NOTE' });
  // LFT is NOT fully in the package (urea instead of more LFT tests); its
  // bilirubin sub-panel is.
  const lft = await TestPanel.create({ name: 'Liver Function Test (LFT)', price: 0, category: bio._id, tests: [tbil._id, dbil._id, sgot._id, (await single('Serum Albumin', 'ALBP', bio))._id] });
  const bili = await TestPanel.create({ name: 'Bilirubin Total & Direct', price: 0, category: bio._id, tests: [tbil._id, dbil._id] });
  const pkg = await TestPackage.create({ name: 'Surgical profile', price: 0, includedTests: [urea._id, sgot._id, tbil._id, dbil._id, hb._id, tlc._id, plt._id] });
  const results = [hb, tlc, plt, tbil, dbil, sgot, urea].map((t, i) => ({ test: t._id, testName: t.name, value: String(10 + i), unit: 'u' }));
  const bill = await Bill.create({ billNumber: `PK-${new mongoose.Types.ObjectId()}`, patient: patient._id, totalAmount: 0, dueAmount: 0, createdBy: admin._id });
  await BillItem.create({ billId: bill._id, price: 0, itemType: 'TestPackage', itemId: pkg._id, name: `${pkg.name} (bundle)` });
  const report = await Report.create({ patient: patient._id, bill: bill._id, registrationNumber: 'PK-1', uploadedBy: admin._id, entryMode: 'inhouse', results });
  const text = textOf((await render(report, { qr: '0' })).bytes);
  assert.ok(text.includes('COMPLETE BLOOD COUNT (CBC)'), 'CBC tests print as the CBC panel');
  assert.ok(text.includes('CBC PANEL NOTE'), 'with the panel note, as when the panel is billed');
  assert.ok(!text.includes('TLC ESSAY') && !text.includes('PLATELET ESSAY'), 'member essays do not split the CBC table');
  assert.ok(text.includes('BILIRUBIN TOTAL & DIRECT'), 'a fully contained smaller panel is used');
  assert.ok(!text.includes('LIVER FUNCTION TEST (LFT)'), 'a partly contained panel is not used');
  assert.ok(text.includes('SGOT ESSAY'), 'leftover single tests print as when billed alone');
  assert.ok(!text.includes('SURGICAL PROFILE'), 'no single jumbled package table');
  const cbcAt = text.indexOf('COMPLETE BLOOD COUNT (CBC)');
  for (const name of ['HEMOGLOBIN', 'TOTAL LEUKOCYTE COUNT', 'PLATELET COUNT']) assert.ok(text.indexOf(name) > cbcAt, `${name} inside the CBC table`);
  // Result entry groups the same way, so print options set there apply.
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await reportController.getReportForEntry({ params: { id: String(report._id) }, user: admin, query: {} }, res, (error) => { throw error; });
  const entries = res.body.data.testEntries;
  const byName = (name) => entries.filter((entry) => entry.testName === name);
  for (const name of ['Hemoglobin', 'Total Leukocyte Count', 'Platelet Count']) {
    assert.equal(byName(name).length, 1, `${name} listed once`);
    assert.equal(byName(name)[0].sectionKey, `panel:${cbc._id}`, `${name} grouped under the CBC panel`);
  }
  assert.equal(byName('Serum Bilirubin (Total)')[0].sectionKey, `panel:${bili._id}`);
  assert.equal(byName('Serum Urea')[0].sectionKey, `test:${urea._id}`, 'leftover test stays on its own');
  assert.equal(byName('SGOT (AST)')[0].sectionKey, `test:${sgot._id}`);
  void lft;
});

// "LFT + GGT": a package of one whole panel plus extra tests of the same
// department prints the extras inside that panel's table, after its rows.
// An extra from another department (Urine Cotinine) stays on its own.
test('a package of one panel plus same-department extras prints the extras in that panel', async () => {
  const bio = await TestCategory.findOne({ name: 'Biochemistry' });
  const clin = await TestCategory.create({ name: 'Clinical Pathology' });
  const make = (name, code, category) => Test.create({ name, code, price: 0, category: category._id, sampleType: 'Blood' });
  const alp = await make('Alkaline Phosphatase', 'ALPX', bio);
  const alb = await make('Serum Albumin X', 'ALBX', bio);
  const ggt = await Test.create({ name: 'Gamma Glutamyl Transferase, GGT', code: 'GGTX', price: 0, category: bio._id, sampleType: 'Blood',
    interpretation: 'GGT ESSAY', sourceInterpretation: { text: 'GGT ESSAY' } });
  const lft = await TestPanel.create({ name: 'LFT Panel X', price: 0, tests: [alp._id, alb._id] }); // no panel category: its tests decide
  const pkg = await TestPackage.create({ name: 'LFT GGT', price: 0, includedTests: [ggt._id, alp._id, alb._id] });
  const make2 = async (includedTests, name) => {
    const bundle = await TestPackage.create({ name, price: 0, includedTests });
    const bill = await Bill.create({ billNumber: `PX-${new mongoose.Types.ObjectId()}`, patient: patient._id, totalAmount: 0, dueAmount: 0, createdBy: admin._id });
    await BillItem.create({ billId: bill._id, price: 0, itemType: 'TestPackage', itemId: bundle._id, name });
    const results = includedTests.map((id, i) => ({ test: id, testName: 'x', value: String(20 + i) }));
    return Report.create({ patient: patient._id, bill: bill._id, registrationNumber: 'PX-1', uploadedBy: admin._id, entryMode: 'inhouse', results });
  };
  const bill = await Bill.create({ billNumber: `PX-${new mongoose.Types.ObjectId()}`, patient: patient._id, totalAmount: 0, dueAmount: 0, createdBy: admin._id });
  await BillItem.create({ billId: bill._id, price: 0, itemType: 'TestPackage', itemId: pkg._id, name: pkg.name });
  const report = await Report.create({ patient: patient._id, bill: bill._id, registrationNumber: 'PX-1', uploadedBy: admin._id, entryMode: 'inhouse',
    results: [ggt, alp, alb].map((t, i) => ({ test: t._id, testName: t.name, value: String(30 + i) })) });
  const text = textOf((await render(report, { qr: '0' })).bytes);
  const at = text.indexOf('LFT PANEL X');
  assert.ok(at >= 0, 'LFT prints as its panel');
  assert.ok(text.indexOf('ALKALINE PHOSPHATASE') > at && text.indexOf('GAMMA GLUTAMYL TRANSFERASE, GGT') > text.indexOf('SERUM ALBUMIN X'), 'GGT inside the LFT table, after its rows');
  assert.equal((text.match(/TESTVALUEUNITREFERENCE/g) || []).length, 1, 'one table');
  assert.ok(text.indexOf('GGT ESSAY') > text.indexOf('GAMMA GLUTAMYL TRANSFERASE, GGT'), "GGT's own interpretation still prints under the LFT table");
  const entry = async (r) => { const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await reportController.getReportForEntry({ params: { id: String(r._id) }, user: admin, query: {} }, res, (e) => { throw e; }); return res.body.data.testEntries; };
  const rows = (await entry(report)).filter((e) => e.testName === ggt.name);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sectionKey, `panel:${lft._id}`, 'entry screen groups GGT under LFT too');
  // Another department's extra keeps everything as before.
  const cot = await make('Urine Cotinine X', 'COTX', clin);
  const mixed = await make2([ggt._id, alp._id, alb._id, cot._id], 'LFT GGT Cotinine');
  const mixedRows = await entry(mixed);
  assert.equal(mixedRows.find((e) => e.testName === ggt.name).sectionKey, `test:${ggt._id}`);
  assert.equal(mixedRows.find((e) => e.testName === cot.name).sectionKey, `test:${cot._id}`);
});
