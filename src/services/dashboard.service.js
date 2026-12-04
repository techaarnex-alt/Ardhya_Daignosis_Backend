const mongoose = require('mongoose');
const Patient = require('../models/Patient');
const Report = require('../models/Report');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Doctor = require('../models/Doctor');
const TestGroup = require('../models/TestGroup');
const Test = require('../models/Test');
const { REPORT_STATUS } = require('../constants/status');
const { buildCatalogueLabFilter } = require('../utils/catalogueLabScope');

const getIstStartOfToday = () => {
  const istDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  return new Date(`${istDateStr}T00:00:00.000+05:30`);
};

const getReportReadyNotifications = (laboratoryId) =>
  Report.aggregate([
    {
      $match: {
        laboratoryId: new mongoose.Types.ObjectId(String(laboratoryId)),
        status: REPORT_STATUS.FINAL,
        finalisedAt: { $type: 'date' },
        'items.0': { $exists: true },
        items: { $not: { $elemMatch: { value: { $not: /\S/ } } } },
      },
    },
    { $sort: { finalisedAt: -1, _id: -1 } },
    {
      $lookup: {
        from: Patient.collection.name,
        localField: 'patientId',
        foreignField: '_id',
        pipeline: [{
          $match: {
            laboratoryId: new mongoose.Types.ObjectId(String(laboratoryId)),
            onlineReportRequested: true,
            isActive: true,
          },
        }, { $project: { title: 1, name: 1 } }],
        as: 'patient',
      },
    },
    { $unwind: '$patient' },
    { $limit: 50 },
    {
      $project: {
        reportNumber: 1,
        finalisedAt: 1,
        patientName: { $trim: { input: { $concat: [{ $ifNull: ['$patient.title', ''] }, ' ', '$patient.name'] } } },
      },
    },
  ]);

const getDashboardStats = async (laboratoryId) => {
  const labObjectId = new mongoose.Types.ObjectId(String(laboratoryId));
  const startOfToday = getIstStartOfToday();

  const [
    patientCount,
    todayPatients,
    todayBookings,
    todayRelease,
    doctorCount,
    todayPaymentAgg,
    reportStats,
    billingStats,
    testGroups,
    standaloneTestCount,
    recentReports,
  ] = await Promise.all([
    Patient.countDocuments({ laboratoryId, isActive: true }),
    Patient.countDocuments({ laboratoryId, isActive: true, createdAt: { $gte: startOfToday } }),
    Report.countDocuments({ laboratoryId, createdAt: { $gte: startOfToday } }),
    Report.countDocuments({ laboratoryId, status: REPORT_STATUS.FINAL, finalisedAt: { $gte: startOfToday } }),
    Doctor.countDocuments({ laboratoryId, isActive: true }),
    Payment.aggregate([
      { $match: { laboratoryId: labObjectId, paidAt: { $gte: startOfToday } } },
      { $group: { _id: null, todayRevenue: { $sum: '$amount' } } },
    ]),
    Report.aggregate([
      { $match: { laboratoryId: labObjectId } },
      {
        $group: {
          _id: null,
          totalReports: { $sum: 1 },
          draftReports: {
            $sum: { $cond: [{ $eq: ['$status', REPORT_STATUS.DRAFT] }, 1, 0] },
          },
          readyReports: {
            $sum: { $cond: [{ $eq: ['$status', REPORT_STATUS.FINAL] }, 1, 0] },
          },
        },
      },
    ]),
    Invoice.aggregate([
      { $match: { laboratoryId: labObjectId } },
      {
        $group: {
          _id: null,
          totalBilled: { $sum: '$total' },
          totalCollected: { $sum: '$paid' },
          totalOutstanding: { $sum: '$balance' },
        },
      },
    ]),
    TestGroup.find(buildCatalogueLabFilter(laboratoryId)).select('name tests').lean(),
    Test.countDocuments(buildCatalogueLabFilter(laboratoryId, { isActive: { $ne: false } })),
    Report.find({ laboratoryId })
      .populate('patientId', 'patientNumber title name')
      .sort({ createdAt: -1 })
      .limit(6)
      .select('reportNumber patientId patientSnapshot doctorSnapshot fee discount paid status testGroupNames bookedServices createdAt reportedOn finalisedAt')
      .lean(),
  ]);

  let activeCatalogueTests = 0;
  let nestedParametersCount = 0;
  for (const group of testGroups) {
    for (const t of group.tests || []) {
      if (t.status !== 'inactive' && t.orderable !== false) {
        activeCatalogueTests += 1;
      }
      if (Array.isArray(t.parameters)) {
        nestedParametersCount += t.parameters.length;
      }
    }
  }

  const reportAgg = reportStats[0] || { totalReports: 0, draftReports: 0, readyReports: 0 };
  const billingAgg = billingStats[0] || { totalBilled: 0, totalCollected: 0, totalOutstanding: 0 };
  const todayRevenue = todayPaymentAgg[0]?.todayRevenue || 0;

  return {
    metrics: {
      registeredPatients: patientCount,
      todayPatients,
      todayBookings,
      todayRelease,
      todayRevenue,
      totalDoctors: doctorCount,
      totalCategories: testGroups.length,
      activeCatalogueTests: activeCatalogueTests || standaloneTestCount,
      nestedParametersCount,
      draftReports: reportAgg.draftReports,
      readyReports: reportAgg.readyReports,
      totalReports: reportAgg.totalReports,
      totalBilled: billingAgg.totalBilled,
      totalCollected: billingAgg.totalCollected,
      totalOutstanding: billingAgg.totalOutstanding,
    },
    recentReports,
  };
};

module.exports = {
  getDashboardStats,
  getReportReadyNotifications,
};
