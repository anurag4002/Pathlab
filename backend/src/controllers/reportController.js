const { reportFileName, reportFileNameFor, extOf, disposition } = require('../utils/reportFileName');
const path = require('path');
const reportService = require('../services/reportService');
const storageService = require('../services/storageService');
const { reportPdf } = require('../services/pdfService');
const { qrDataURL, qrBuffer, reportVerifyUrl } = require('../services/qrService');
const Report = require('../models/Report');
const Test = require('../models/Test');
const Bill = require('../models/Bill');
const BillItem = require('../models/BillItem');
const LabProfile = require('../models/LabProfile');
const Signature = require('../models/Signature');
const { successResponse, errorResponse } = require('../utils/response');
const Activity = require('../models/Activity');
const { expandTests, resultKey, includeFormulaDependencies } = require('../services/testDefinitions');
const { resolveReferenceRange } = require('../services/referenceRangeService');
const { getResultOptions } = require('../services/resultOptionsService');

const { getBranchFilter, resolveBranchForCreate, assertBranchAccess } = require('../middleware/branchMiddleware');
const { persistRequestFiles } = require('../middleware/uploadMiddleware');
const { escapeRegex } = require('../utils/escapeRegex');
const { parseTestTags, parsePublishFlag, setFilePublished, findReportFile, describeReportFiles } = require('../utils/reportFiles');

const assertReportAccess = async (req, id) => {
  const doc = await Report.findById(id).select('branch');
  if (!doc) {
    const err = new Error('Report not found');
    err.statusCode = 404;
    throw err;
  }
  assertBranchAccess(req, doc.branch);
  return doc;
};

// Upload responses carry the file list and per-test coverage too.
const withFileInfo = async (report) => {
  const plain = typeof report?.toObject === 'function' ? report.toObject() : { ...report };
  const items = plain.bill ? await BillItem.find({ billId: plain.bill._id || plain.bill }).select('name itemType itemId reportDepartment').sort({ _id: 1 }).lean() : [];
  const { reportTestNames } = require('../utils/billItemModality');
  return { ...plain, testNames: reportTestNames(plain, items), ...describeReportFiles(plain, items) };
};

const getReports = async (req, res, next) => {
  try {
    const branchScope = getBranchFilter(req);
    const filters = {
      ...branchScope,
      patientId: req.query.patientId,
      billId: req.query.billId,
      registrationNumber: req.query.registrationNumber || req.query.regNo,
      regNo: req.query.regNo,
      status: req.query.status,
      uhid: req.query.uhid,
      dailyCaseNo: req.query.dailyCaseNo,
      cc: req.query.cc,
      test: req.query.test,
      firstName: req.query.firstName || req.query.patientName,
      referredBy: req.query.referredBy,
      duration: req.query.duration,
      from: req.query.from || req.query.startDate,
      to: req.query.to || req.query.endDate,
      search: req.query.search,
      page: req.query.page,
      limit: req.query.limit
    };
    const data = await reportService.getReports(filters);
    return successResponse(res, 'Reports loaded successfully', data);
  } catch (error) {
    next(error);
  }
};

const uploadReport = async (req, res, next) => {
  try {
    // memoryStorage (multer 2.x): persist the validated buffer to disk
    // (/tmp/uploads on Vercel, backend/<UPLOAD_DIR> locally) so that
    // `req.file.filename` + storageService keep working unchanged.
    await persistRequestFiles(req, 'reports');
    if (!req.file) {
      return errorResponse(res, 'Please upload a file', 400);
    }

    const { patient, bill, test } = req.body;
    if (!patient || !bill) {
      return errorResponse(res, 'Patient ID and Bill ID are required', 400);
    }

    const report = await reportService.createReport(
      { patient, bill, test, branch: resolveBranchForCreate(req, req.body) },
      req.file,
      req.user,
      { tests: parseTestTags(req.body.tests), publish: parsePublishFlag(req.body.publish) }
    );

    // Log Activity
    await Activity.create({
      user: req.user._id,
      action: 'Upload Report',
      module: 'Lab',
      description: `Uploaded laboratory findings report for patient registration ${report.registrationNumber}.`
    });

    return successResponse(res, 'Report uploaded successfully', await withFileInfo(report), 201);
  } catch (error) {
    next(error);
  }
};

/** POST /reports/:id/file — attach PDF/image to an existing (e.g. outsource) report */
const attachReportFile = async (req, res, next) => {
  try {
    await persistRequestFiles(req, 'reports');
    if (!req.file) {
      return errorResponse(res, 'Please upload a file', 400);
    }
    await assertReportAccess(req, req.params.id);
    const report = await reportService.attachReportFile(req.params.id, req.file, req.user, { tests: parseTestTags(req.body?.tests), publish: parsePublishFlag(req.body?.publish) });
    await Activity.create({
      user: req.user._id,
      action: 'Upload Report',
      module: 'Lab',
      description: `Attached findings file to report ${report.registrationNumber}.`
    });
    return successResponse(res, 'Report file uploaded successfully', await withFileInfo(report));
  } catch (error) {
    next(error);
  }
};

/** POST /reports/:id/files/:fileId/publish { published: true|false } — show one outside-lab file to the patient. */
const publishReportFile = async (req, res, next) => {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await Report.findById(req.params.id);
    if (!report) return errorResponse(res, 'Report not found', 404);
    const published = parsePublishFlag(req.body?.published);
    const file = setFilePublished(report, req.params.fileId, published, req.user?._id || null);
    if (!file) return errorResponse(res, 'Report file not found', 404);
    await report.save();
    const tests = (file.tests || []).join(', ');
    await Activity.create({
      user: req.user._id,
      action: published ? 'Publish Report File' : 'Unpublish Report File',
      module: 'Lab',
      description: `${published ? 'Published' : 'Unpublished'} outside-lab file${tests ? ` (${tests})` : ''} on report ${report.registrationNumber} ${published ? 'to' : 'from'} the patient.`
    });
    return successResponse(res, published ? 'File published to the patient' : 'File hidden from the patient', await withFileInfo(report));
  } catch (error) {
    next(error);
  }
};

const downloadReport = async (req, res, next) => {
  try {
    const { id } = req.params;
    await assertReportAccess(req, id);
    const report = await Report.findById(id);
    // ?file=<id> picks one of several uploaded files; default is the newest.
    const file = report ? findReportFile(report, req.query?.file) : null;
    if (!file) {
      return errorResponse(res, 'Report file not found', 404);
    }

    const filepath = await storageService.ensureFilePath(file.url);
    if (!filepath) {
      return errorResponse(res, 'Physical report file missing on server', 404);
    }

    const filename = await reportFileNameFor(report, extOf(file.url));
    return res.download(filepath, filename);
  } catch (error) {
    next(error);
  }
};

const deleteReport = async (req, res, next) => {
  try {
    const { id } = req.params;
    await assertReportAccess(req, id);
    await reportService.deleteReport(id);

    // Log Activity
    await Activity.create({
      user: req.user._id,
      action: 'Delete Report',
      module: 'Lab',
      description: `Deleted laboratory report ID ${id}.`
    });

    return successResponse(res, 'Report deleted successfully');
  } catch (error) {
    next(error);
  }
};

// PUT /reports/:id/print-settings — per-section print options and ordering
// chosen on the result-entry screen. Only known fields are stored.
async function updatePrintSettings(req, res, next) {
  try {
    const report = await Report.findById(req.params.id);
    if (!report) return errorResponse(res, 'Report not found', 404);
    const { sectionSettings, departmentOrder, printCategoriesFromNewPage, sectionNotes, moreDetails } = req.body || {};
    if (sectionSettings !== undefined) {
      if (!Array.isArray(sectionSettings)) return errorResponse(res, 'sectionSettings must be a list', 400);
      const seen = new Set();
      report.sectionSettings = sectionSettings.filter(item => item && typeof item.key === 'string' && item.key.trim() && !seen.has(item.key) && seen.add(item.key)).map(item => ({
        key: item.key.trim(),
        printReady: item.printReady !== false,
        keepTogether: item.keepTogether !== false,
        newPage: item.newPage === true,
        pageBreakAfter: item.pageBreakAfter === true,
        skipInterpretation: item.skipInterpretation === true,
        order: Number.isFinite(Number(item.order)) && item.order !== null && item.order !== '' ? Number(item.order) : null
      }));
    }
    if (departmentOrder !== undefined) {
      if (!Array.isArray(departmentOrder)) return errorResponse(res, 'departmentOrder must be a list', 400);
      report.departmentOrder = [...new Set(departmentOrder.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim()))];
    }
    if (printCategoriesFromNewPage !== undefined) report.printCategoriesFromNewPage = printCategoriesFromNewPage !== false;
    if (sectionNotes !== undefined) {
      if (!Array.isArray(sectionNotes)) return errorResponse(res, 'sectionNotes must be a list', 400);
      const clean = value => String(value ?? '').trim().slice(0, 2000);
      const seen = new Set();
      report.sectionNotes = sectionNotes
        .filter(item => item && typeof item.key === 'string' && item.key.trim() && !seen.has(item.key) && seen.add(item.key))
        .map(item => ({ key: item.key.trim(), notes: clean(item.notes), remarks: clean(item.remarks), advice: clean(item.advice) }))
        .filter(item => item.notes || item.remarks || item.advice);
    }
    if (moreDetails !== undefined) report.moreDetails = String(moreDetails ?? '').trim().slice(0, 4000);
    await report.save();
    return successResponse(res, 'Print settings saved', {
      sectionSettings: report.sectionSettings, departmentOrder: report.departmentOrder, printCategoriesFromNewPage: report.printCategoriesFromNewPage,
      sectionNotes: report.sectionNotes, moreDetails: report.moreDetails
    });
  } catch (error) { return next(error); }
}

module.exports = {
  updatePrintSettings,
  getReports,
  uploadReport,
  attachReportFile,
  publishReportFile,
  downloadReport,
  deleteReport,
  createResultReport,
  saveResults,
  signReport,
  updateTat,
  getInterpretations,
  updateInterpretations,
  reportPdfDownload,
  sendReportPdf,
  reportQr,
  getPendingLabCases,
  getReportForEntry,
  removeStaleTest,
  previewResults,
  saveResultsDraft,
  submitResults,
  verifyReport,
  rejectReport,
  resendReport,
  addReportComment,
  getDeliveryStatus
};

// ---- Result entry ----

async function createResultReport(req, res, next) {
  try {
    const { patient, bill, entryMode } = req.body;
    if (!patient || !bill) return errorResponse(res, 'Patient ID and Bill ID are required', 400);
    const report = await reportService.createResultReport({
      patient,
      bill,
      entryMode,
      branch: resolveBranchForCreate(req, req.body)
    }, req.user);
    await Activity.create({
      user: req.user._id, action: 'Create Result Report', module: 'Lab',
      description: `Registered result entry for ${report.registrationNumber}.`
    });
    return successResponse(res, 'Result report registered', report, 201);
  } catch (error) {
    next(error);
  }
}

async function saveResults(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const { results } = req.body;
    if (!Array.isArray(results) || results.length === 0) {
      return errorResponse(res, 'At least one result is required', 400);
    }
    const report = await reportService.saveResults(req.params.id, results, req.user);
    await Activity.create({
      user: req.user._id, action: 'Save Results', module: 'Lab',
      description: `Saved ${report.results.length} results for ${report.registrationNumber}.`
    });
    return successResponse(res, 'Results saved with auto-calculations', report);
  } catch (error) {
    next(error);
  }
}

async function signReport(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await reportService.signReport(req.params.id, req.body.signatureId, req.user);
    await Activity.create({
      user: req.user._id, action: 'Sign Report', module: 'Lab',
      description: `Signed report ${report.registrationNumber}.`
    });
    return successResponse(res, 'Report signed', report);
  } catch (error) {
    next(error);
  }
}

async function updateTat(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await reportService.updateTat(req.params.id, req.body || {});
    await Activity.create({ user: req.user._id, action: 'Update Report TAT', module: 'Lab', description: `Updated report date and time for ${report.registrationNumber}.` });
    return successResponse(res, 'TAT updated', report);
  } catch (error) {
    next(error);
  }
}

async function getInterpretations(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await Report.findById(req.params.id);
    const sections = await require('../services/reportPrintSections').reportInterpretationSections(report);
    return successResponse(res, 'Report interpretations loaded', sections);
  } catch (error) { next(error); }
}

async function updateInterpretations(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await Report.findById(req.params.id);
    let reopenedFrom = null;
    if (['Signed', 'Verified', 'Completed'].includes(report.status)) {
      // Admins may change a signed-off report; it goes back to Reported and
      // must be signed again. Other staff cannot.
      if (req.user?.role !== 'Admin') return errorResponse(res, 'Only an admin can change a signed report.', 403);
      reopenedFrom = report.status;
    }
    let entries = req.body.interpretations;
    if (!Array.isArray(entries) || entries.length > 500 || entries.some(item => !item || typeof item.key !== 'string' || typeof item.text !== 'string' || item.text.length > 100000)) {
      return errorResponse(res, 'Provide valid report interpretations (maximum 100,000 characters per section)', 400);
    }
    entries = entries.map(({ key, text }) => ({ key, text: require('../services/richInterpretation').sanitizeInterpretation(text) }));
    const sections = await require('../services/reportPrintSections').reportInterpretationSections(report);
    const targets = await require('../services/reportPrintSections').reportInterpretationTargets(report);
    const allowed = new Set([...sections, ...targets].map(section => section.key));
    if (entries.some(item => !allowed.has(item.key)) || new Set(entries.map(item => item.key)).size !== entries.length) {
      return errorResponse(res, 'Unknown or duplicate report section', 400);
    }
    if (reopenedFrom) {
      report.signatures = [];
      report.verifiedBy = null;
      report.verifiedAt = null;
      report.status = 'Reported';
      await report.save();
      await Activity.create({ user: req.user._id, action: 'Edit Submitted Report', module: 'Lab', description: `Changed the interpretation of ${report.registrationNumber} after it was ${reopenedFrom.toLowerCase()}; sign-off removed - sign it again.` });
    }
    let savedReport;
    if (req.body.merge === true) {
      const resetKeys = req.body.resetKeys || [];
      if (!Array.isArray(resetKeys) || resetKeys.length > 500 || resetKeys.some(key => typeof key !== 'string' || !allowed.has(key))) {
        return errorResponse(res, 'Unknown report interpretation to reset', 400);
      }
      const changed = [...entries.map(item => item.key), ...resetKeys];
      const sectionKeys = targets.filter(target => changed.includes(target.key)).map(target => target.sectionKey);
      const removed = [...new Set([...changed, ...sectionKeys])];
      // Merge a single test atomically; edits to neighbouring tests survive.
      savedReport = await Report.findOneAndUpdate({ _id: report._id, status: { $nin: ['Signed', 'Verified', 'Completed'] } }, [{ $set: {
        interpretations: { $concatArrays: [
          { $filter: { input: { $ifNull: ['$interpretations', []] }, as: 'item', cond: { $not: [{ $in: ['$$item.key', { $literal: removed }] }] } } },
          { $literal: entries.map(({ key, text }) => ({ key, text })) }
        ] }
      } }], { new: true });
      if (!savedReport) return errorResponse(res, 'The report was finalized. Reopen it before editing.', 409);
    } else {
      report.interpretations = entries.map(({ key, text }) => ({ key, text }));
      savedReport = await report.save();
    }
    await Activity.create({ user: req.user._id, action: 'Update Report Interpretation', module: 'Lab', description: `Updated interpretations for ${report.registrationNumber}.` });
    return successResponse(res, 'Report interpretations saved', savedReport);
  } catch (error) { next(error); }
}

// ---- Server-rendered PDF (letterhead toggle) + QR ----

async function loadReportPdfContext(id, req, options = {}) {
  const [report, profile] = await Promise.all([
    Report.findById(id),
    LabProfile.findOne().lean().catch(() => null)
  ]);
  if (req) assertBranchAccess(req, report ? report.branch : null);
  if (!report) {
    const err = new Error('Report not found');
    err.statusCode = 404;
    throw err;
  }
  const effective = require('../services/pdfService').resolveReportOptions(options, profile || {});
  const tokenPromise = effective.qr ? reportService.ensureQrToken(report) : Promise.resolve(report.qrToken);
  const sigIds = (report.signatures || []).map((s) => s.signature).filter(Boolean);
  // These reads are independent once report/branch access is established.
  // Avoid serial populate + catalog + profile + signature round trips.
  const [token, testMap, patient, bill, sigDocs, qrPng] = await Promise.all([
    tokenPromise,
    require('../services/reportPrintSections').loadReportPrintTests(report),
    report.patient ? require('../models/Patient').findById(report.patient).lean() : null,
    report.bill ? Bill.findById(report.bill).populate('referringDoctor', 'name').lean() : null,
    effective.signatures && sigIds.length ? Signature.find({ _id: { $in: sigIds } }).lean() : [],
    effective.qr ? tokenPromise.then(token => qrBuffer(reportVerifyUrl(token))) : null
  ]);
  const sigById = {};
  sigDocs.forEach((s) => { sigById[String(s._id)] = s; });
  const signaturePngs = (await Promise.all((report.signatures || []).map(async (s) => {
    const d = sigById[String(s.signature)];
    if (!d || !d.imageUrl) return null;
    const abs = await storageService.ensureFilePath(d.imageUrl);
    if (!abs) return null;
    try {
      return { png: await require('fs').promises.readFile(abs), name: d.name, title: d.title };
    } catch (e) { return null; }
  }))).filter(Boolean);
  return { report, patient, bill, profile, testMap, token, signaturePngs, qrPng };
}

async function reportPdfDownload(req, res, next) {
  return sendReportPdf(req, res, next);
}

// branchCheck=false only for callers that already checked who may see this
// report (the referring doctor's API checks the report is theirs and final).
async function sendReportPdf(req, res, next, { branchCheck = true } = {}) {
  try {
    const { reportOptionsFromQuery } = require('../services/pdfService');
    // Per-request flags (?barcode=0&qr=0…) override the stored LabProfile
    // print options; absent flags fall back to the profile defaults.
    const options = reportOptionsFromQuery(req.query);
    const ctx = await loadReportPdfContext(req.params.id, branchCheck ? req : null, options);
    const { reportPdfCache, reportPdfKey } = require('../services/reportPdfCache');
    const etag = `"${reportPdfKey(ctx, options)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache, must-revalidate');
    res.setHeader('Access-Control-Expose-Headers', 'ETag, X-Report-PDF-Cache');
    const matches = String(req.headers?.['if-none-match'] || '').split(',').some(value => value.trim().replace(/^W\//, '') === etag);
    if (matches) {
      res.setHeader('X-Report-PDF-Cache', 'REVALIDATED');
      return res.status(304).end();
    }
    const cached = await reportPdfCache.getOrCreate(etag, () => reportPdf(ctx, { ...options, qrPng: ctx.qrPng }));
    res.setHeader('X-Report-PDF-Cache', cached.status);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Report-PDF', 'v7-editable-interpretations');
    res.setHeader('Content-Disposition', disposition(reportFileName(ctx.report.registrationNumber, ctx.patient?.name)));
    return res.send(cached.buffer);
  } catch (error) {
    next(error);
  }
}

async function reportQr(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await Report.findById(req.params.id);
    if (!report) return errorResponse(res, 'Report not found', 404);
    const token = await reportService.ensureQrToken(report);
    const dataUrl = await qrDataURL(reportVerifyUrl(token));
    return successResponse(res, 'Report QR generated', { qrToken: token, verifyUrl: reportVerifyUrl(token), qrDataUrl: dataUrl });
  } catch (error) {
    next(error);
  }
}

// ---- Result entry workflow ----

// GET /reports/pending-cases - Get lab bills pending result entry
async function getPendingLabCases(req, res, next) {
  try {
    const branchScope = getBranchFilter(req);
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const skip = (page - 1) * limit;
    const search = String(req.query.search || req.query.q || '').trim();
    const statusFilter = String(req.query.status || '').trim();
    const countOnly = req.query.countOnly === '1' || req.query.countOnly === 'true';

    // In-lab LAB + outsource (OUTSOURCE LAB / OutsourceLabCase) share this queue.
    const deptClause = {
      $or: [
        { department: { $in: ['LAB', 'OUTSOURCE LAB', 'ECG'] } },
        { caseType: 'OutsourceLabCase' }
      ]
    };
    const matchBill = {
      ...branchScope,
      isVoided: { $ne: true },
      $and: [deptClause]
    };

    if (search) {
      const Patient = require('../models/Patient');
      const matchedPatients = await Patient.find({
        $or: [
          { name: { $regex: escapeRegex(search), $options: 'i' } },
          { registrationNumber: { $regex: escapeRegex(search), $options: 'i' } },
          { phone: { $regex: escapeRegex(search), $options: 'i' } }
        ]
      }).select('_id').limit(100).lean();
      const patientIds = matchedPatients.map((p) => p._id);
      matchBill.$and.push({
        $or: [
          { billNumber: { $regex: escapeRegex(search), $options: 'i' } },
          ...(patientIds.length ? [{ patient: { $in: patientIds } }] : [])
        ]
      });
    }

    // Single pipeline: join reports, keep LAB/outsource bills with no report or draft/registered.
    // Avoids distinct() materializing every report bill id into Node.
    const pendingMatch = (() => {
      if (statusFilter === 'Pending') {
        return { reportCount: 0 };
      }
      if (statusFilter === 'Registered' || statusFilter === 'Draft') {
        return { entryReport: { $elemMatch: { status: statusFilter } } };
      }
      return {
        $or: [
          { reportCount: 0 },
          { 'entryReport.0': { $exists: true } }
        ]
      };
    })();

    const basePipeline = [
      { $match: matchBill },
      {
        $lookup: {
          from: 'reports',
          localField: '_id',
          foreignField: 'bill',
          as: 'reportDocs'
        }
      },
      {
        $lookup: {
          from: 'billitems',
          localField: '_id',
          foreignField: 'billId',
          as: 'itemDocs',
          pipeline: [{ $sort: { _id: 1 } }, { $project: { name: 1, itemType: 1, price: 1, itemId: 1, reportDepartment: 1 } }]
        }
      },
      // Imaging-only bills belong to their own queues. Exclude them before
      // pagination/counting so they cannot crowd out pending laboratory work.
      { $match: { $or: [
        { 'itemDocs.0': { $exists: false } },
        { itemDocs: { $elemMatch: { $or: [
          { name: require('../utils/imagingDepartment').ECG_PATTERN },
          { $nor: [
            { reportDepartment: { $in: ['USG', 'XRAY'] } },
            { name: /\bUSG\b|ultrasound|ultrasonogra|sonography|\bx[\s-]?ray\b|radiograph/i }
          ] }
        ] } } }
      ] } },
      {
        $project: {
          billNumber: 1,
          date: 1,
          patient: 1,
          createdAt: 1,
          department: 1,
          caseType: 1,
          items: '$itemDocs',
          reportDocs: {
            $map: {
              input: '$reportDocs',
              as: 'r',
              in: {
                _id: '$$r._id',
                status: '$$r.status',
                registrationNumber: '$$r.registrationNumber',
                entryMode: { $ifNull: ['$$r.entryMode', 'all'] },
                hasFile: { $gt: [{ $strLenCP: { $ifNull: ['$$r.fileUrl', ''] } }, 0] },
                fileUrl: '$$r.fileUrl',
                files: { $map: { input: { $ifNull: ['$$r.files', []] }, as: 'f', in: { _id: '$$f._id', url: '$$f.url', originalName: '$$f.originalName', mimeType: '$$f.mimeType', tests: '$$f.tests', uploadedAt: '$$f.uploadedAt', published: '$$f.published' } } }
              }
            }
          }
        }
      },
      {
        $addFields: {
          reportCount: { $size: '$reportDocs' },
          entryReport: {
            $filter: {
              input: '$reportDocs',
              as: 'r',
              cond: {
                $in: ['$$r.status', ['Pending', 'Registered', 'Draft', 'Collected', 'Received', 'Reported']]
              }
            }
          }
        }
      },
      { $match: pendingMatch }
    ];

    if (countOnly) {
      const countRows = await Bill.aggregate([
        ...basePipeline,
        { $count: 'total' }
      ]);
      const total = countRows[0]?.total || 0;
      return successResponse(res, 'Pending lab cases loaded', {
        cases: [],
        pagination: { total, page: 1, limit: 1, pages: total > 0 ? 1 : 0 }
      });
    }

    const rows = await Bill.aggregate([
      ...basePipeline,
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          data: [
            { $skip: skip },
            { $limit: limit },
            {
              $lookup: {
                from: 'patients',
                localField: 'patient',
                foreignField: '_id',
                as: 'patientDoc',
                pipeline: [
                  { $project: { name: 1, registrationNumber: 1, age: 1, gender: 1, phone: 1 } }
                ]
              }
            },
            {
              $addFields: {
                patient: { $arrayElemAt: ['$patientDoc', 0] }
              }
            },
            {
              $project: {
                billNumber: 1,
                date: 1,
                patient: 1,
                department: 1,
                caseType: 1,
                items: 1,
                reportDocs: 1,
                entryReport: 1
              }
            }
          ],
          meta: [{ $count: 'total' }]
        }
      }
    ]);

    const facet = rows[0] || { data: [], meta: [] };
    const total = facet.meta[0]?.total || 0;
    const { reportModesForItems, reportTestNames } = require('../utils/billItemModality');

    // One worklist row per open report shell (mixed bills → separate inhouse / outsource actions).
    const data = [];
    for (const bill of facet.data || []) {
      const baseBill = {
        _id: bill._id,
        billNumber: bill.billNumber,
        date: bill.date,
        patient: bill.patient,
        department: bill.department || 'LAB',
        caseType: bill.caseType || 'LabCase',
        items: Array.isArray(bill.items) ? bill.items : []
      };
      const openReports = Array.isArray(bill.entryReport) ? bill.entryReport : [];
      const expectedModes = reportModesForItems(baseBill.items, baseBill);
      if (!expectedModes.length) continue;
      if (openReports.length) {
        // A mode is covered by its own report, by a single legacy "all"
        // report, or (outsource) by any report that already has an uploaded file.
        const covered = mode => (bill.reportDocs || []).some(report => report.entryMode === mode
          || (report.entryMode === 'all' && expectedModes.length === 1)
          || (mode === 'outsource' && report.hasFile));
        for (const missingMode of expectedModes.filter(mode => !covered(mode))) {
          data.push({ bill: baseBill, report: { status: 'Pending', entryMode: missingMode, testNames: reportTestNames(missingMode, baseBill.items) } });
        }
        for (const r of openReports) {
          data.push({
            bill: baseBill,
            report: {
              _id: r._id,
              status: r.status || 'Registered',
              registrationNumber: r.registrationNumber,
              entryMode: r.entryMode || 'all',
              hasFile: !!r.hasFile,
              testNames: reportTestNames(r.entryMode || 'all', baseBill.items),
              ...describeReportFiles({ entryMode: r.entryMode || 'all', fileUrl: r.fileUrl, files: r.files }, baseBill.items)
            }
          });
        }
      } else {
        const modes = reportModesForItems(baseBill.items, baseBill);
        for (const mode of modes) {
          data.push({
            bill: baseBill,
            report: { status: 'Pending', entryMode: mode, testNames: reportTestNames(mode, baseBill.items) }
          });
        }
      }
    }

    return successResponse(res, 'Pending lab cases loaded', {
      cases: data,
      pagination: { total, page, limit, pages: Math.ceil(total / limit) || 0 }
    });
  } catch (error) {
    next(error);
  }
}

// GET /reports/:id/entry - Get report with full test details for result entry
async function getReportForEntry(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await Report.findById(req.params.id)
      .populate('patient', 'name registrationNumber age ageUnit gender phone address referringDoctor')
      .populate({
        path: 'bill',
        populate: {
          path: 'items',
          model: 'BillItem'
        }
      });

    if (!report) {
      return errorResponse(res, 'Report not found', 404);
    }

    // Resolve tests from bill items — batch package/panel lookups (no N+1).
    const TestPackage = require('../models/TestPackage');
    const TestPanel = require('../models/TestPanel');
    const BillItem = require('../models/BillItem');

    let billItems = (report.bill && Array.isArray(report.bill.items)) ? report.bill.items : [];
    // Fallback when bill.items refs are empty but BillItem rows exist by billId
    if ((!billItems.length || billItems.every((i) => !i || !i.name)) && report.bill?._id) {
      billItems = await BillItem.find({ billId: report.bill._id }).lean();
    }

    // Mixed bill: only lines for this shell's entryMode
    const { isInhouseItem, isOutsourceItem } = require('../utils/billItemModality');
    const mode = report.entryMode || 'all';
    if (mode === 'inhouse') {
      billItems = billItems.filter(isInhouseItem);
    } else if (mode === 'outsource') {
      billItems = billItems.filter(isOutsourceItem);
    }

    let allTests = [];
    const packageIds = [];
    const panelIds = [];
    for (const item of billItems) {
      if (!item) continue;
      if (item.itemType === 'Test' && item.itemId) {
        allTests.push({ type: 'Test', itemId: item.itemId, name: item.name });
      } else if (item.itemType === 'TestPackage' && item.itemId) {
        packageIds.push(item.itemId);
      } else if (item.itemType === 'TestPanel' && item.itemId) {
        panelIds.push(item.itemId);
      } else if (item.itemType === 'Custom' || (!item.itemId && item.name)) {
        // Outsource / typed lines — name only (no catalog test id)
        allTests.push({ type: 'Custom', itemId: null, name: item.name });
      }
    }

    // Follow the bill: value-less rows of tests no longer billed for this
    // report are dropped from an open report; ones with an entered value are
    // kept and flagged below (see reportBillSync for the full rule).
    const catalog = await Test.find().populate('category', 'name createdAt').lean();
    const reportBillSync = require('../services/reportBillSync');
    const { scope: billScope } = await reportBillSync.syncReportWithBill(report, { catalog });
    const staleTests = reportBillSync.flaggedStaleTests(report, billScope);

    // Also surface tests already saved on the report (edit path)
    for (const r of (report.results || [])) {
      const tid = r.test?._id || r.test;
      const tname = r.testName || r.test?.name;
      if (tid && !allTests.some((t) => String(t.itemId) === String(tid))) {
        allTests.push({ type: 'Test', itemId: tid, name: tname || 'Test' });
      } else if (!tid && !r.derived && tname && !allTests.some((t) => t.name === tname && !t.itemId)) {
        allTests.push({ type: 'Custom', itemId: null, name: tname });
      }
    }

    const [packages, panels] = await Promise.all([
      packageIds.length
        ? TestPackage.find({ _id: { $in: packageIds } }).populate('includedTests', 'name').lean()
        : Promise.resolve([]),
      panelIds.length
        ? TestPanel.find({ _id: { $in: panelIds } }).populate('tests', 'name').populate('category', 'name createdAt').lean()
        : Promise.resolve([])
    ]);
    // Package tests: the panels a package fully contains are entered (and
    // printed) as those panels; the rest as if billed one by one.
    const printSections = require('../services/reportPrintSections');
    const viaPackage = await printSections
      .packagePanels(packages.flatMap((pkg) => (pkg.includedTests || []).map((t) => String(t._id || t))));
    // "Panel + extras" packages (LFT + GGT): the extras join the panel.
    const extras = await printSections.packageExtras(packages, viaPackage);
    const extraNames = new Map(packages.flatMap((pkg) => (pkg.includedTests || []).map((t) => [String(t._id || t), t.name])));
    // Tests of a panel billed directly come from that panel below.
    const directPanelTests = new Set(panels.flatMap((panel) => (panel.tests || []).map((t) => String(t._id || t))));
    const packagePanelDone = new Set();
    packages.forEach((pkg) => {
      const names = new Map((pkg.includedTests || []).map((t) => [String(t._id), t.name]));
      (pkg.includedTests || []).forEach((t) => {
        const id = String(t._id);
        if (directPanelTests.has(id)) return;
        const panel = viaPackage.get(id);
        if (!panel && extras.has(id)) return; // added right after its panel below
        if (!panel) {
          allTests.push({ type: 'Test', itemId: t._id, name: t.name, packageName: pkg.name, sectionKey: `test:${t._id}` });
          return;
        }
        // The whole panel once, in the panel's own row order.
        if (packagePanelDone.has(String(panel._id))) return;
        packagePanelDone.add(String(panel._id));
        [...new Set((panel.tests || []).map(String))].forEach((memberId) => {
          allTests.push({ type: 'Test', itemId: memberId, name: names.get(memberId) || '', packageName: pkg.name, panelName: panel.name,
            sectionKey: `panel:${panel._id}`, sectionCategory: panel.category || null, sectionRank: panel.displayOrder ?? null });
        });
      });
    });
    panels.forEach((panel) => {
      [...new Map((panel.tests || []).map((t) => [String(t._id), t])).values()].forEach((t) => {
        allTests.push({ type: 'Test', itemId: t._id, name: t.name, panelName: panel.name, sectionKey: `panel:${panel._id}`, sectionCategory: panel.category || null, sectionRank: panel.displayOrder ?? null });
      });
    });
    // Extras of "panel + extras" packages, after their panel's rows.
    [...extras.entries()].sort((a, b) => a[1].order - b[1].order).forEach(([extraId, { panel }]) => {
      if (directPanelTests.has(extraId)) return;
      allTests.push({ type: 'Test', itemId: extraId, name: extraNames.get(extraId) || '', panelName: panel.name,
        sectionKey: `panel:${panel._id}`, sectionCategory: panel.category || null, sectionRank: panel.displayOrder ?? null });
    });

    // Get full test details
    const testIds = [...new Set(allTests.map(t => t.itemId).filter(Boolean))];
    const tests = includeFormulaDependencies(catalog.filter((t) => testIds.some((id) => String(id) === String(t._id))), catalog);
    for (const test of tests) {
      if (!allTests.some((t) => String(t.itemId) === String(test._id))) {
        allTests.push({ type: 'Test', itemId: test._id, name: test.name, formulaInput: true });
      }
    }
    const testMap = {};
    tests.forEach(t => { testMap[String(t._id)] = t; });

    // Merge with existing results
    const existingResults = report.results || [];
    const existingResultMap = {};
    existingResults.forEach(r => {
      if (r.test) existingResultMap[resultKey(r.test, r.parameterCode)] = r;
    });

    const testEntries = allTests.flatMap((t) => {
      const parent = t.itemId ? testMap[String(t.itemId)] : null;
      const definitions = parent ? expandTests([parent]) : [null];
      if (parent?.parameters?.length && existingResultMap[resultKey(parent._id)]) definitions.unshift({ ...parent, legacyScalar: true });
      return definitions.map((definition, definitionIndex) => {
      const test = definition ? resolveReferenceRange(definition, report.patient) : null;
      const key = resultKey(t.itemId, test?.parameterCode);
      const existing = t.itemId ? existingResultMap[key] : null;
      // Match name-only saved results for Custom lines
      const existingByName = !existing && t.name
        ? (report.results || []).find((r) => !r.test && r.testName === t.name)
        : null;
      const row = existing || existingByName;
      const interpretationKey = `result:${t.itemId ? key : `name:${t.name}`}`;
      const interpretationOverride = (report.interpretations || []).find(item => item.key === interpretationKey);
      const catalogInterpretation = definitionIndex === 0 ? test?.interpretation || '' : '';
      return {
        testId: t.itemId || null,
        resultKey: t.itemId ? key : `name:${t.name}`,
        parameterCode: test?.parameterCode || '',
        testName: test?.legacyScalar ? `${test.name} (previous entry)` : test?.name || t.name || 'Test',
        testCode: test?.code || '',
        sourceType: test?.sourceType || '',
        documentTemplate: test?.sourceType === 'Document' ? test?.documentTemplate || '' : '',
        displayOrder: test?.displayOrder ?? null,
        category: test?.category,
        categoryName: test?.category?.name || '',
        interpretation: interpretationOverride ? interpretationOverride.text : catalogInterpretation,
        catalogInterpretation,
        interpretationCustomized: !!interpretationOverride,
        unit: test?.unit || '',
        resultOptions: getResultOptions(test || {}),
        referenceRange: ['Reported', 'Signed', 'Verified', 'Completed'].includes(report.status)
          ? row?.referenceRange || test?.referenceRange || '' : test?.referenceRange || '',
        rangeMissing: test?.rangeMissing || false,
        lowInclusive: test?.lowInclusive,
        highInclusive: test?.highInclusive,
        maleReferenceRange: test?.maleReferenceRange || '',
        femaleReferenceRange: test?.femaleReferenceRange || '',
        normalLow: test?.normalLow,
        normalHigh: test?.normalHigh,
        criticalLow: test?.criticalLow,
        criticalHigh: test?.criticalHigh,
        ageMin: test?.ageMin,
        ageMax: test?.ageMax,
        sexApplicable: test?.sexApplicable,
        isDerived: test?.isDerived,
        legacyScalar: !!test?.legacyScalar,
        formula: test?.formula || '',
        packageName: t.packageName,
        panelName: t.panelName,
        // Same key the PDF groups by, so print options set here apply there.
        sectionKey: t.sectionKey || (t.itemId ? `test:${t.itemId}` : 'uncatalogued'),
        // Department and position the printed report uses for this row.
        sectionDepartment: t.sectionCategory?.name || test?.category?.name || '',
        sectionDepartmentRank: new Date((t.sectionCategory || test?.category)?.createdAt || NaN).getTime() || null,
        sectionRank: t.sectionKey?.startsWith('panel:') ? t.sectionRank ?? null : test?.displayOrder ?? null,
        parentName: test?.parentName || '',
        subheading: test?.subheading || '',
        formulaInput: !!t.formulaInput,
        existingValue: row?.value || '',
        existingUnit: row?.unit || '',
        existingFlag: row?.flag || '',
        existingRemark: row?.remark || '',
        // Saved on this report but no longer on its share of the bill.
        notOnBill: !!(t.itemId && staleTests.has(String(t.itemId))),
        notOnBillNote: t.itemId ? staleTests.get(String(t.itemId)) || '' : ''
      };
      });
    });

    return successResponse(res, 'Report loaded for entry', {
      report: {
        _id: report._id,
        sectionSettings: report.sectionSettings || [],
        departmentOrder: report.departmentOrder || [],
        printCategoriesFromNewPage: report.printCategoriesFromNewPage !== false,
        sectionNotes: report.sectionNotes || [],
        moreDetails: report.moreDetails || '',
        registrationNumber: report.registrationNumber,
        status: report.status,
        entryMode: report.entryMode || 'all',
        tat: report.tat
      },
      patient: report.patient,
      bill: report.bill,
      entryMode: report.entryMode || 'all',
      results: report.results || [],
      testEntries: [...new Map(testEntries.map((test) => [test.resultKey, test])).values()].sort((a,b)=>(a.displayOrder ?? Infinity)-(b.displayOrder ?? Infinity))
    });
  } catch (error) {
    next(error);
  }
}

// Preview uses the same calculation path as save, without changing report state.
async function previewResults(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await Report.findById(req.params.id).populate('patient');
    if (!report) return errorResponse(res, 'Report not found', 404);
    const entries = req.body?.results;
    if (!Array.isArray(entries) || entries.length > 500 || entries.some((e) => !e || typeof e !== 'object')) {
      return errorResponse(res, 'Results must be an array of at most 500 entries', 400);
    }
    const { calculateReportResults } = require('../services/reportCalculationService');
    return successResponse(res, 'Results calculated', await calculateReportResults(report, entries));
  } catch (error) { next(error); }
}

// PUT /reports/:id/results/draft - Save results as draft (status stays Registered)
// Activity line when an Admin changed a report after it was submitted.
async function logEditAfterSubmit(req, report) {
  const change = report?.$locals?.change;
  if (!change?.editedAfterSubmit) return;
  await Activity.create({
    user: req.user._id, action: 'Edit Submitted Report', module: 'Lab',
    description: change.reopened
      ? `Changed results of ${report.registrationNumber} after it was ${String(change.was).toLowerCase()}; sign-off removed - sign it again.`
      : `Changed results of ${report.registrationNumber} after it was submitted.`
  });
}

async function saveResultsDraft(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const { results } = req.body;
    if (!Array.isArray(results) || results.length === 0) {
      return errorResponse(res, 'At least one result is required', 400);
    }
    const report = await reportService.saveResultsDraft(req.params.id, results, req.user);
    await Activity.create({
      user: req.user._id, action: 'Save Results Draft', module: 'Lab',
      description: `Saved ${report.results.length} results as draft for ${report.registrationNumber}.`
    });
    await logEditAfterSubmit(req, report);
    return successResponse(res, 'Results saved as draft', report);
  } catch (error) {
    next(error);
  }
}

// PUT /reports/:id/results/submit - Submit results (status becomes Reported)
async function submitResults(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const { results } = req.body;
    if (!Array.isArray(results) || results.length === 0) {
      return errorResponse(res, 'At least one result is required', 400);
    }
    const report = await reportService.submitResults(req.params.id, results, req.user);
    await Activity.create({
      user: req.user._id, action: 'Submit Results', module: 'Lab',
      description: `Submitted ${report.results.length} results for ${report.registrationNumber}.`
    });
    await logEditAfterSubmit(req, report);
    return successResponse(res, 'Results submitted successfully', report);
  } catch (error) {
    next(error);
  }
}

// DELETE /reports/:id/results/stale/:testId - take a test that is no longer
// on the bill off this report (its entered values included). Submitted
// reports follow the usual rule: admin only, and signed ones must be signed again.
async function removeStaleTest(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await require('../services/reportBillSync').removeStaleTest(req.params.id, req.params.testId, req.user);
    await Activity.create({
      user: req.user._id, action: 'Remove Test From Report', module: 'Lab',
      description: `Removed ${report.$locals.removedName} from report ${report.registrationNumber} (no longer on the bill).`
    });
    await logEditAfterSubmit(req, report);
    return successResponse(res, `${report.$locals.removedName} removed from this report`, { _id: report._id, status: report.status });
  } catch (error) {
    next(error);
  }
}

// ---- Verification workflow + delivery-status ----
// Frontend shapes (ungate banners later):
//   verify/reject/resend/comment -> { report }
//   GET /:id/delivery-status -> { report, deliveryHistory } (newest-first)

async function verifyReport(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await reportService.verifyReport(req.params.id, req.user);
    await Activity.create({
      user: req.user._id, action: 'Verify Report', module: 'Lab',
      description: `Verified report ${report.registrationNumber}.`
    });
    return successResponse(res, 'Report verified', { report });
  } catch (error) {
    next(error);
  }
}

async function rejectReport(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await reportService.rejectReport(req.params.id, req.body && req.body.reason, req.user);
    await Activity.create({
      user: req.user._id, action: 'Reject Report', module: 'Lab',
      description: `Rejected report ${report.registrationNumber}: ${report.rejectReason}`
    });
    return successResponse(res, 'Report rejected', { report });
  } catch (error) {
    next(error);
  }
}

async function resendReport(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await reportService.resendReport(req.params.id, req.user);
    await Activity.create({
      user: req.user._id, action: 'Resend Report', module: 'Lab',
      description: `Re-queued rejected report ${report.registrationNumber} (resend #${report.resendCount}).`
    });
    return successResponse(res, 'Report re-queued for entry', { report });
  } catch (error) {
    next(error);
  }
}

async function addReportComment(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const report = await reportService.addComment(req.params.id, req.body && req.body.body, req.user);
    await Activity.create({
      user: req.user._id, action: 'Comment Report', module: 'Lab',
      description: `Commented on report ${report.registrationNumber}.`
    });
    return successResponse(res, 'Comment added', { report });
  } catch (error) {
    next(error);
  }
}

async function getDeliveryStatus(req, res, next) {
  try {
    await assertReportAccess(req, req.params.id);
    const { report, deliveryHistory } = await reportService.getDeliveryHistory(req.params.id);
    return successResponse(res, 'Delivery status loaded', { report, deliveryHistory });
  } catch (error) {
    next(error);
  }
}
