const express = require('express');
const router = express.Router();
const { sendSuccess } = require('../utils/response');
const { PAYMENT_METHODS, REPORT_STATUS, INVOICE_STATUS } = require('../constants/status');
const { ALL_ROLES } = require('../constants/roles');

const SAMPLE_TYPES = [
  'Blood',
  'Body Fluid',
  'Bone Marrow',
  'Cytology',
  'Other Specimens',
  'Pus / Discharge',
  'Semen',
  'Skin / Hair / Nail',
  'Sputum',
  'Stool',
  'Swab',
  'Tissue / Biopsy',
  'Urine',
];

const AGE_UNITS = ['Years', 'Months', 'Days'];
const GENDERS = ['Male', 'Female', 'Other'];
const TITLES = [
  'Mr.', 'Mrs.', 'Smt.', 'Kumari', 'Shri.', 'Miss.', 'Master', 'Mohd.',
  'Baby', 'Baby of', 'Wife of', 'Mother of', 'Son of', 'Daughter of',
  'Ms.', 'Miss./Mrs.', 'Selvi', 'Sk.', 'PROF', 'Dr.', 'Child', 'Md.', 'Mx.',
];
const TEST_TYPES = [
  { value: 'single_parameter', label: 'Single Parameter' },
  { value: 'multi_parameter', label: 'Multi-Parameter' },
  { value: 'panel', label: 'Panel / Profile' },
  { value: 'document', label: 'Document / Descriptive' },
];

router.get('/', (req, res) => {
  return sendSuccess(res, 200, 'Laboratory metadata retrieved successfully', {
    sampleTypes: SAMPLE_TYPES,
    paymentMethods: Object.values(PAYMENT_METHODS),
    reportStatuses: Object.values(REPORT_STATUS),
    invoiceStatuses: Object.values(INVOICE_STATUS),
    ageUnits: AGE_UNITS,
    genders: GENDERS,
    titles: TITLES,
    testTypes: TEST_TYPES,
    roles: ALL_ROLES,
  });
});

module.exports = router;
