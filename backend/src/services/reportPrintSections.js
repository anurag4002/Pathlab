const Test = require('../models/Test');
const BillItem = require('../models/BillItem');
const TestPanel = require('../models/TestPanel');
const TestPackage = require('../models/TestPackage');
const { isInhouseItem, isOutsourceItem } = require('../utils/billItemModality');

// A package is a price bundle of single tests. Where it holds every test of a
// panel (all 14 CBC tests, all 11 LFT tests ...), those tests print as that
// panel - one table under the panel's title - exactly as when the panel is
// billed. Larger panels go first, so a panel inside another (Bilirubin inside
// LFT) does not split it. Remaining tests print as if billed on their own.
// Returns Map testId -> panel (category populated).
async function packagePanels(packageTestIds) {
  const wanted = new Set((packageTestIds || []).map(String));
  if (!wanted.size) return new Map();
  const panels = await TestPanel.find({ tests: { $in: [...wanted] } }).populate('category', 'name createdAt').lean();
  const assigned = new Map();
  const full = panels.filter(panel => (panel.tests || []).length && panel.tests.every(id => wanted.has(String(id))))
    .sort((a, b) => b.tests.length - a.tests.length || (a.displayOrder ?? Infinity) - (b.displayOrder ?? Infinity) || String(a.name).localeCompare(String(b.name)));
  for (const panel of full) {
    const ids = [...new Set(panel.tests.map(String))];
    if (ids.some(id => assigned.has(id))) continue;
    ids.forEach(id => assigned.set(id, panel));
  }
  return assigned;
}

// A package built as "one panel + a few extra tests of the same department"
// (LFT + GGT) prints the extras inside that panel's table, after its rows.
// Packages spanning departments (Surgical profile: CBC + serology ...) or
// holding several panels keep their extras as standalone tests.
// Returns Map testId -> { panel, order }.
async function packageExtras(packages, assigned) {
  const extras = new Map();
  const plans = [];
  for (const pkg of packages || []) {
    const ids = [...new Set((pkg.includedTests || []).map(t => String(t?._id || t)))];
    const inPanels = [...new Map(ids.filter(id => assigned.has(id)).map(id => [String(assigned.get(id)._id), assigned.get(id)])).values()];
    const loose = ids.filter(id => !assigned.has(id));
    if (inPanels.length === 1 && loose.length) plans.push({ panel: inPanels[0], loose });
  }
  if (!plans.length) return extras;
  const lookup = [...new Set(plans.flatMap(plan => [...plan.loose, ...(plan.panel.tests || []).map(String)]))];
  const categoryOf = new Map((await Test.find({ _id: { $in: lookup } }).select('category').lean()).map(test => [String(test._id), test.category ? String(test.category._id || test.category) : '']));
  for (const { panel, loose } of plans) {
    // The panel's department: its own, else the one most of its tests share.
    let department = panel.category ? String(panel.category._id || panel.category) : '';
    if (!department) {
      const counts = new Map();
      (panel.tests || []).map(id => categoryOf.get(String(id))).filter(Boolean).forEach(id => counts.set(id, (counts.get(id) || 0) + 1));
      department = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    }
    if (!department || !loose.every(id => categoryOf.get(id) === department)) continue;
    const base = (panel.tests || []).length;
    loose.forEach((id, index) => { if (!extras.has(id)) extras.set(id, { panel, order: base + index }); });
  }
  return extras;
}

// Keep the billed clinical panel together instead of giving every CBC
// measurement its own page. Standalone catalog tests form their own sections.
async function loadReportPrintTests(report) {
  const ids = [...new Set((report.results || []).map(result => result.test?._id || result.test).filter(Boolean).map(String))];
  const billId = report.bill?._id || report.bill;
  const [tests, billedItems] = await Promise.all([
    ids.length ? Test.find({ _id: { $in: ids } }).populate('category', 'name createdAt').lean() : [],
    billId ? BillItem.find({ billId }).lean() : Promise.resolve([])
  ]);
  const items = billedItems.filter(item => report.entryMode === 'inhouse' ? isInhouseItem(item)
    : report.entryMode === 'outsource' ? isOutsourceItem(item) : true);
  const panelIds = items.filter(item => item.itemType === 'TestPanel').map(item => item.itemId).filter(Boolean);
  const packageIds = items.filter(item => item.itemType === 'TestPackage').map(item => item.itemId).filter(Boolean);
  const [panels, packages] = await Promise.all([
    panelIds.length ? TestPanel.find({ _id: { $in: panelIds } }).populate('category', 'name createdAt').lean() : [],
    packageIds.length ? TestPackage.find({ _id: { $in: packageIds } }).lean() : []
  ]);
  const membership = new Map();
  const packageTestIds = packages.flatMap(record => (record.includedTests || []).map(String));
  // Panels a billed package fully contains print as those panels (see above);
  // a panel billed directly keeps priority over the same panel via a package.
  const viaPackage = await packagePanels(packageTestIds);
  const packagePanelList = [...new Map([...viaPackage.values()].map(panel => [String(panel._id), panel])).values()]
    .filter(panel => !panels.some(billed => String(billed._id) === String(panel._id)));
  for (const item of [...panels, ...packagePanelList].map(record => ({ record, type: 'panel', children: record.tests }))) {
    // reportSectionOrder keeps rows in the panel's defined order (as printed
    // by the reference sheet) rather than the order results were entered.
    (item.children || []).forEach((id, index) => (membership.get(String(id))?.reportSectionKey === `${item.type}:${item.record._id}`) || membership.set(String(id), {
      reportSectionKey: `${item.type}:${item.record._id}`, reportSectionName: item.record.name,
      reportSectionDescription: item.record.description || '', reportSectionOrder: index,
      // The panel's own department and list position, when known.
      reportSectionCategory: item.record.category || null, reportSectionRank: item.record.displayOrder ?? null
    }));
  }
  // Extra tests of a "panel + extras" package join that panel's table.
  for (const [id, { panel, order }] of await packageExtras(packages, viaPackage)) {
    if (membership.has(id)) continue;
    membership.set(id, { reportSectionKey: `panel:${panel._id}`, reportSectionName: panel.name,
      reportSectionDescription: panel.description || '', reportSectionOrder: order,
      reportSectionCategory: panel.category || null, reportSectionRank: panel.displayOrder ?? null,
      // Its own interpretation still prints under the panel (see interpretationLayout).
      reportPackageExtra: true });
  }
  const billedTestIds = [...items.filter(item => item.itemType === 'Test').map(item => item.itemId), ...membership.keys(), ...packageTestIds].filter(Boolean);
  const loaded = new Set(tests.map(test => String(test._id)));
  const missing = [...new Set(billedTestIds.map(String))].filter(id => !loaded.has(id));
  if (missing.length) tests.push(...await Test.find({ _id: { $in: missing } }).populate('category', 'name createdAt').lean());
  const testMap = {};
  for (const test of tests) testMap[String(test._id)] = { ...test, ...membership.get(String(test._id)) };
  return testMap;
}

async function reportInterpretationSections(report) {
  const testMap = await loadReportPrintTests(report);
  const { expandTests } = require('./testDefinitions');
  const { reportNoteBlocks } = require('./interpretationLayout');
  const sections = new Map();
  for (const parent of Object.values(testMap)) {
    const key = parent.reportSectionKey || `test:${parent._id}`;
    if (!sections.has(key)) sections.set(key, { key, title: parent.reportSectionName || parent.name,
      description: parent.reportSectionDescription || '', groups: [{ items: [] }] });
    for (const test of expandTests([parent])) sections.get(key).groups[0].items.push({ test, result: {} });
  }
  // Name-only imported/custom results also support a report-specific note.
  for (const result of report.results || []) {
    if (result.test || result.derived) continue;
    const key = 'uncatalogued';
    if (!sections.has(key)) sections.set(key, { key, title: 'Additional tests', groups: [{ items: [] }] });
    sections.get(key).groups[0].items.push({ test: {}, result });
  }
  return [...sections.values()].map(section => {
    const defaultText = reportNoteBlocks(section).map(block => block.rows ? block.rows.map(row => row.join('\t')).join('\n')
      : block.columns ? [block.columns.map(column => column.heading).join('\t'),
        ...Array.from({ length: Math.max(...block.columns.map(column => column.items.length)) }, (_, i) => block.columns.map(column => column.items[i] || '').join('\t'))].join('\n')
        : block.text).join('\n\n');
    const override = (report.interpretations || []).find(item => item.key === section.key);
    return { key: section.key, title: section.title, defaultText, text: override ? override.text : defaultText, customized: !!override };
  });
}

// Targets for inline editors. Parameter codes keep measurements in a panel
// independent, even when they share the same catalog test ID.
async function reportInterpretationTargets(report) {
  const testMap = await loadReportPrintTests(report);
  const { expandTests, resultKey, includeFormulaDependencies } = require('./testDefinitions');
  const catalog = await Test.find().lean();
  const tests = includeFormulaDependencies(Object.values(testMap), catalog);
  const targets = tests.flatMap(parent => expandTests([parent]).map(test => ({
    key: `result:${resultKey(parent._id, test.parameterCode)}`,
    sectionKey: testMap[String(parent._id)]?.reportSectionKey || `test:${parent._id}`
  })));
  const billId = report.bill?._id || report.bill;
  const items = billId ? await BillItem.find({ billId }).lean() : [];
  for (const row of [...(report.results || []), ...items.filter(item => item.itemType === 'Custom').map(item => ({ testName: item.name }))]) {
    targets.push({ key: `result:${row.test ? resultKey(row.test?._id || row.test, row.parameterCode) : `name:${row.testName}`}`,
      sectionKey: row.test ? testMap[String(row.test?._id || row.test)]?.reportSectionKey || `test:${row.test?._id || row.test}` : 'uncatalogued' });
  }
  return targets;
}

module.exports = { packagePanels, packageExtras, loadReportPrintTests, reportInterpretationSections, reportInterpretationTargets };
