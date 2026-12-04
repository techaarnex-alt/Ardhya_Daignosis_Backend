const mongoose = require('mongoose');
const Laboratory = require('../models/Laboratory');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Test = require('../models/Test');
const TestGroup = require('../models/TestGroup');
const { ROLES } = require('../constants/roles');
const logger = require('./logger');

const DEFAULT_DOCTORS = [
  { doctorCode: 'DR-001', name: 'Dr. A. Sharma', specialty: 'General Physician', referralPercentage: 0, mobile: '', address: '' },
];

const CURATED_TESTS = [];
const CURATED_GROUPS = [];

const seedInitialData = async () => {
  try {
    // Only seed an initial default laboratory on an empty database so existing laboratories are never duplicated.
    const existingLabCount = await Laboratory.countDocuments();
    if (existingLabCount > 0) {
      const existingLab = await Laboratory.findOne({ isActive: true, code: { $ne: 'CCPL' } }).sort({ createdAt: 1 })
        || await Laboratory.findOne({ isActive: true }).sort({ createdAt: 1 });
      return existingLab;
    }

    const lab = await Laboratory.create({
      name: 'Aradhya Diagnosis',
      code: 'ADL',
      address: 'Aradhya Diagnosis Laboratory',
      phones: [],
      email: 'admin@aradhyadiagnosis.com',
      medicalCertificate: '',
      authorisedSignatory: 'Authorised Signatory',
    });
    logger.info('[Seeder] Default Laboratory ADL created.');

    // Default admin user
    await User.create({
      laboratoryId: lab._id,
      name: 'Administrator',
      username: 'admin',
      email: 'admin@aradhyadiagnosis.com',
      password: process.env.DEFAULT_ADMIN_PASSWORD || 'Aradhya@2026',
      role: ROLES.ADMINISTRATOR,
    });
    logger.info('[Seeder] Default admin user created.');

    // Default pathologist user
    await User.create({
      laboratoryId: lab._id,
      name: 'Pathologist',
      username: 'pathologist',
      email: 'pathologist@aradhyadiagnosis.com',
      password: process.env.DEFAULT_PATHOLOGIST_PASSWORD || 'Aradhya@2026',
      role: ROLES.PATHOLOGIST,
    });
    logger.info('[Seeder] Default pathologist user created.');

    // Default doctors
    for (const doc of DEFAULT_DOCTORS) {
      await Doctor.create({
        laboratoryId: lab._id,
        ...doc,
      });
    }
    logger.info('[Seeder] Default doctors seeded.');

    return lab;
  } catch (error) {
    logger.error('[Seeder] Error during seeding:', error);
  }
};

module.exports = {
  seedInitialData,
};
