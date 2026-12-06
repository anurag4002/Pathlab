const express = require('express');
const router = express.Router();
const testController = require('../controllers/testController');
const { protect } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/roleMiddleware');
const { requireTestSetup } = require('../middleware/permissionMiddleware');

// Publicly read tests, categories, packages, panels
router.get('/', testController.getTests);
router.get('/formula-templates', testController.getFormulaTemplates);
router.get('/categories', testController.getCategories);
router.get('/panels', testController.getPanels);
router.get('/packages', testController.getPackages);
router.get('/interpretations', testController.getInterpretations);

// Test setup (tests, ranges, prices, categories, panels, packages): Admin,
// or an Employee whose testSetup permission is not switched off.
router.use(protect);
const testSetup = requireTestSetup;
const adminOnly = authorize('Admin');

// Tests CRUD
router.post('/', testSetup, testController.createTest);
// Bulk + single rate updates must precede '/:id' so they are not captured as ids
router.put('/bulk-rate-update', testSetup, testController.bulkUpdateTestRates);
router.put('/:id/rate', testSetup, testController.updateTestRate);
router.put('/:id', testSetup, testController.updateTest);
router.delete('/:id', testSetup, testController.deleteTest);

// Categories CRUD
router.post('/categories', testSetup, testController.createCategory);
router.put('/categories/:id', testSetup, testController.updateCategory);
router.delete('/categories/:id', testSetup, testController.deleteCategory);

// Panels CRUD
router.post('/panels', testSetup, testController.createPanel);
router.put('/panels/:id', testSetup, testController.updatePanel);
router.delete('/panels/:id', testSetup, testController.deletePanel);

// Packages CRUD
router.post('/packages', testSetup, testController.createPackage);
router.put('/packages/:id', testSetup, testController.updatePackage);
router.delete('/packages/:id', testSetup, testController.deletePackage);

// Interpretations CRUD
router.post('/interpretations', adminOnly, testController.createInterpretation);
router.put('/interpretations/:id', adminOnly, testController.updateInterpretation);
router.delete('/interpretations/:id', adminOnly, testController.deleteInterpretation);

module.exports = router;
