const express = require('express');
const router = express.Router();
const testCatalogueController = require('../controllers/testCatalogue.controller');
const { authenticate, authorize } = require('../middlewares/auth');
const { ROLES } = require('../constants/roles');
const catchAsync = require('../utils/catchAsync');
const { sendSuccess } = require('../utils/response');
const ApiError = require('../utils/ApiError');
const { master } = require('../services/interpretations');

const interpretationPath = '/tests/:testId/interpretations';
const interpretationRoles = authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST);
router.get(interpretationPath, authenticate, interpretationRoles, catchAsync(async (req, res) => {
  const defaults = await master(req.laboratoryId, req.params.testId);
  return sendSuccess(res, 200, 'Interpretation defaults retrieved', defaults);
}));
router.put(interpretationPath, authenticate, interpretationRoles, catchAsync(async (req, res) => {
  if (!req.body) throw ApiError.badRequest('Interpretation defaults are required.');
  const defaults = await master(req.laboratoryId, req.params.testId, req.body);
  return sendSuccess(res, 200, 'Interpretation defaults saved', defaults);
}));

// Categories overview & dynamic counts
router.get('/categories', authenticate, testCatalogueController.getCategories);

// 3-Level Reordering: Level 1 - Categories
router.put(
  '/categories/reorder',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.reorderCategories
);

// 3-Level Reordering: Level 2 - Tests within a category
router.put(
  '/categories/:category/reorder',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.reorderCategoryTests
);

// 3-Level Reordering: Level 3 - Parameters within a test
router.put(
  '/tests/:testId/parameters/reorder',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.reorderTestParameters
);

// Parameter CRUD
router.post(
  '/tests/:testId/parameters',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.addParameter
);

router.put(
  '/tests/:testId/parameters/:paramId',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.updateParameter
);

router.delete(
  '/tests/:testId/parameters/:paramId',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.removeParameter
);

// Test CRUD & Details
router.get('/tests/:testId', authenticate, testCatalogueController.getTestById);

router.put(
  '/tests/:testId',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.updateTest
);

router.delete(
  '/tests/:testId',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.deleteTest
);

// Create test in category
router.post(
  '/categories/:category/tests',
  authenticate,
  authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST),
  testCatalogueController.createTest
);

// Category tests listing (All or by category)
router.get('/categories/:category/tests', authenticate, testCatalogueController.getCategoryTests);

// Default fallback list for root or all
router.get('/tests', authenticate, testCatalogueController.getCategoryTests);

router.use('/tests/:testId/parameters/:paramId', require('./parameterConfiguration.routes'));

module.exports = router;
