const PaymentTransaction = require('../../database/models/payment-transaction.model');
const ProviderConfiguration = require('../../database/models/provider-configuration.model');
const Application = require('../../database/models/application.model');
const Refund = require('../../database/models/refund.model');
const { PAYMENT_STATUS } = require('../../config/constants');

class ReportsService {
  async getOverviewStats() {
    const [statusCounts, totalRefunded, recentTransactions] = await Promise.all([
      PaymentTransaction.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalAmount: { $sum: '$amount' },
          },
        },
      ]),
      Refund.aggregate([
        { $match: { status: 'SUCCEEDED' } },
        {
          $group: {
            _id: null,
            totalAmount: { $sum: '$amount' },
            count: { $sum: 1 },
          },
        },
      ]),
      PaymentTransaction.find().sort({ createdAt: -1 }).limit(10),
    ]);

    let totalVolumePaise = 0;
    let succeededVolumePaise = 0;
    let succeededCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    let createdCount = 0;

    statusCounts.forEach((sc) => {
      totalVolumePaise += sc.totalAmount;
      if (sc._id === PAYMENT_STATUS.SUCCEEDED) {
        succeededVolumePaise = sc.totalAmount;
        succeededCount = sc.count;
      } else if (sc._id === PAYMENT_STATUS.PENDING) {
        pendingCount = sc.count;
      } else if (sc._id === PAYMENT_STATUS.FAILED) {
        failedCount = sc.count;
      } else if (sc._id === PAYMENT_STATUS.CREATED) {
        createdCount = sc.count;
      }
    });

    const refundedPaise = totalRefunded[0]?.totalAmount || 0;
    const refundedCount = totalRefunded[0]?.count || 0;
    const netVolumePaise = succeededVolumePaise - refundedPaise;

    return {
      totals: {
        totalVolumePaise,
        succeededVolumePaise,
        refundedPaise,
        netVolumePaise,
      },
      counts: {
        succeeded: succeededCount,
        pending: pendingCount,
        failed: failedCount,
        created: createdCount,
        refunded: refundedCount,
      },
      recentTransactions,
    };
  }

  async getTransactionsList({
    applicationId,
    status,
    providerConfigurationId,
    businessReference,
    collegeCode,
    courseCode,
    search,
    page = 1,
    limit = 20,
  }) {
    const filter = {};
    if (applicationId) filter.applicationId = applicationId;
    if (status) filter.status = status;
    if (providerConfigurationId) filter.providerConfigurationId = providerConfigurationId;
    if (collegeCode) filter['college.code'] = collegeCode;
    if (courseCode) filter['course.code'] = courseCode;
    if (businessReference) filter.businessReference = new RegExp(businessReference, 'i');
    if (search) {
      filter.$or = [
        { _id: search },
        { businessReference: new RegExp(search, 'i') },
        { providerOrderId: search },
        { providerPaymentId: search },
        { 'customer.email': new RegExp(search, 'i') },
        { 'customer.name': new RegExp(search, 'i') },
        { 'college.code': new RegExp(search, 'i') },
        { 'college.name': new RegExp(search, 'i') },
        { 'course.code': new RegExp(search, 'i') },
        { 'course.name': new RegExp(search, 'i') },
      ];
    }

    const skip = (Math.max(1, page) - 1) * limit;

    const [transactions, total] = await Promise.all([
      PaymentTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      PaymentTransaction.countDocuments(filter),
    ]);

    return {
      transactions,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Aggregates succeeded payments & refunds per ProviderConfiguration (Account / Sub-Merchant ID)
   */
  async getSettlementReport({
    applicationId,
    applicationCode,
    startDate,
    endDate,
    providerConfigurationId,
    subMerchantId,
    collegeCode,
    provider,
  } = {}) {
    const parseDateBound = (dateStr, isEnd) => {
      if (!dateStr) return null;
      const str = String(dateStr).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        return new Date(`${str}T${isEnd ? '23:59:59.999' : '00:00:00.000'}+05:30`);
      }
      const d = new Date(str);
      return Number.isNaN(d.getTime()) ? null : d;
    };

    const startBound = parseDateBound(startDate, false);
    const endBound = parseDateBound(endDate, true);

    const allApps = await Application.find({}).select('_id name code').lean();
    const appMap = new Map(allApps.map((a) => [String(a._id), a]));

    const txFilter = {
      status: PAYMENT_STATUS.SUCCEEDED,
    };
    if (applicationCode && String(applicationCode).toUpperCase() !== 'ALL') {
      const codes = String(applicationCode)
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean);
      const matchingAppIds = allApps
        .filter((a) => codes.includes(String(a.code || '').toLowerCase()))
        .map((a) => String(a._id));
      txFilter.applicationId = { $in: matchingAppIds };
    } else if (applicationId && String(applicationId).toUpperCase() !== 'ALL') {
      txFilter.applicationId = applicationId;
    }
    if (providerConfigurationId) txFilter.providerConfigurationId = providerConfigurationId;
    if (provider) txFilter.provider = provider;
    if (collegeCode) txFilter['college.code'] = new RegExp(`^${String(collegeCode).trim()}$`, 'i');

    if (startBound || endBound) {
      const range = {};
      if (startBound) range.$gte = startBound;
      if (endBound) range.$lte = endBound;
      // Filter by createdAt (actual checkout/payment date used by gateways for settlement cutoffs,
      // rather than paidAt which may reflect delayed reconciliation timestamps).
      txFilter.createdAt = range;
    }

    const [transactions, allConfigs] = await Promise.all([
      PaymentTransaction.find(txFilter).sort({ createdAt: -1 }).lean(),
      ProviderConfiguration.find(
        providerConfigurationId ? { _id: providerConfigurationId } : {}
      ).lean(),
    ]);

    const configMap = new Map();
    allConfigs.forEach((cfg) => {
      configMap.set(String(cfg._id), cfg);
    });

    const groups = new Map();

    const ensureGroup = (cfgId) => {
      const key = String(cfgId || 'UNKNOWN');
      if (groups.has(key)) return groups.get(key);
      const cfg = configMap.get(key);
      const group = {
        providerConfigurationId: key,
        accountName: cfg?.name || 'Unknown Account',
        accountNumber: cfg?.accountNumber || '',
        subMerchantId: cfg?.subMerchantId || '',
        provider: cfg?.provider || 'UNKNOWN',
        environment: cfg?.environment || 'TEST',
        keyId: cfg?.keyId || '',
        status: cfg?.status || 'ACTIVE',
        transactionCount: 0,
        grossAmountPaise: 0,
        refundedAmountPaise: 0,
        netSettlementAmountPaise: 0,
        grossAmountRupees: 0,
        refundedAmountRupees: 0,
        netSettlementAmountRupees: 0,
        transactions: [],
      };
      groups.set(key, group);
      return group;
    };

    // Pre-seed active configs allowed for this application (unless filtered to specific config with no match)
    if (!collegeCode) {
      allConfigs.forEach((cfg) => {
        if (cfg.status !== 'ACTIVE') return;
        if (provider && cfg.provider !== provider) return;
        if (
          applicationId &&
          Array.isArray(cfg.allowedApplicationIds) &&
          cfg.allowedApplicationIds.length > 0 &&
          !cfg.allowedApplicationIds.includes(String(applicationId))
        ) {
          return;
        }
        ensureGroup(cfg._id);
      });
    }

    transactions.forEach((tx) => {
      const group = ensureGroup(tx.providerConfigurationId);
      const grossPaise = Number(tx.amount) || 0;
      const refundedPaise = Number(tx.refundedAmount) || 0;
      const netPaise = Math.max(0, grossPaise - refundedPaise);

      group.transactionCount += 1;
      group.grossAmountPaise += grossPaise;
      group.refundedAmountPaise += refundedPaise;
      group.netSettlementAmountPaise += netPaise;

      const notesObj = tx.notes instanceof Map ? Object.fromEntries(tx.notes) : tx.notes || {};
      const sourceApp = appMap.get(String(tx.applicationId));
      group.transactions.push({
        paymentId: tx._id,
        applicationId: tx.applicationId,
        applicationCode: sourceApp?.code || '',
        applicationName: sourceApp?.name || '',
        businessReference: tx.businessReference,
        providerOrderId: tx.providerOrderId || '',
        providerPaymentId: tx.providerPaymentId || '',
        amountPaise: grossPaise,
        amountRupees: Number((grossPaise / 100).toFixed(2)),
        refundedAmountPaise: refundedPaise,
        refundedAmountRupees: Number((refundedPaise / 100).toFixed(2)),
        netAmountRupees: Number((netPaise / 100).toFixed(2)),
        college: tx.college || null,
        course: tx.course || null,
        customer: tx.customer || null,
        notes: notesObj,
        paidAt: tx.paidAt || tx.createdAt,
        createdAt: tx.createdAt,
      });
    });

    let accounts = Array.from(groups.values());

    if (subMerchantId) {
      const needle = String(subMerchantId).trim().toLowerCase();
      accounts = accounts.filter((a) =>
        String(a.subMerchantId || '').toLowerCase().includes(needle)
      );
    }

    accounts.forEach((acc) => {
      acc.grossAmountRupees = Number((acc.grossAmountPaise / 100).toFixed(2));
      acc.refundedAmountRupees = Number((acc.refundedAmountPaise / 100).toFixed(2));
      acc.netSettlementAmountRupees = Number((acc.netSettlementAmountPaise / 100).toFixed(2));
    });

    accounts.sort((a, b) => b.netSettlementAmountPaise - a.netSettlementAmountPaise);

    const totals = accounts.reduce(
      (acc, item) => {
        acc.transactionCount += item.transactionCount;
        acc.grossAmountPaise += item.grossAmountPaise;
        acc.refundedAmountPaise += item.refundedAmountPaise;
        acc.netSettlementAmountPaise += item.netSettlementAmountPaise;
        return acc;
      },
      {
        accountCount: accounts.length,
        transactionCount: 0,
        grossAmountPaise: 0,
        refundedAmountPaise: 0,
        netSettlementAmountPaise: 0,
      }
    );

    totals.grossAmountRupees = Number((totals.grossAmountPaise / 100).toFixed(2));
    totals.refundedAmountRupees = Number((totals.refundedAmountPaise / 100).toFixed(2));
    totals.netSettlementAmountRupees = Number((totals.netSettlementAmountPaise / 100).toFixed(2));

    return {
      accounts,
      totals,
    };
  }
}

module.exports = new ReportsService();

