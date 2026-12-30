const PaymentTransaction = require('../database/models/payment-transaction.model');
const reconciliationService = require('../modules/reconciliation/reconciliation.service');
const { PAYMENT_STATUS } = require('../config/constants');
const env = require('../config/env');
const { logger } = require('../common/logger/logger');

let initialTimer = null;
let intervalTimer = null;
let isRunning = false;

/**
 * Periodically reconciles stuck CREATED/PENDING transactions with their payment provider.
 * When a payment succeeds on the provider side, updates status to SUCCEEDED and dispatches
 * the outbound payment.succeeded webhook to the calling application.
 */
async function runAutoReconciliation({
  minAgeMinutes = env.AUTO_RECONCILE_MIN_AGE_MINUTES,
  maxAgeHours = env.AUTO_RECONCILE_MAX_AGE_HOURS,
  limit = 50,
} = {}) {
  if (isRunning) {
    logger.info('Auto-reconciliation skipped: previous run still in progress');
    return { skipped: true };
  }

  isRunning = true;
  try {
    const now = Date.now();
    const minAgeDate = new Date(now - Math.max(1, minAgeMinutes) * 60 * 1000);
    const maxAgeDate = new Date(now - Math.max(1, maxAgeHours) * 60 * 60 * 1000);

    const candidates = await PaymentTransaction.find({
      status: { $in: [PAYMENT_STATUS.CREATED, PAYMENT_STATUS.PENDING] },
      createdAt: { $gte: maxAgeDate, $lte: minAgeDate },
      $or: [
        { providerOrderId: { $exists: true, $ne: null, $ne: '' } },
        { providerPaymentId: { $exists: true, $ne: null, $ne: '' } },
      ],
    })
      .select('_id')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    if (!candidates || candidates.length === 0) {
      return { checked: 0, succeeded: 0, failed: 0, errors: 0 };
    }

    let succeeded = 0;
    let failed = 0;
    let errors = 0;

    for (const tx of candidates) {
      try {
        const res = await reconciliationService.syncTransactionWithProvider(tx._id, {
          actorId: 'AUTO_RECONCILE',
        });
        if (res.oldStatus !== res.newStatus) {
          if (res.newStatus === PAYMENT_STATUS.SUCCEEDED) succeeded += 1;
          else if (res.newStatus === PAYMENT_STATUS.FAILED) failed += 1;
        }
      } catch (err) {
        errors += 1;
        logger.warn('Auto-reconciliation item failed', {
          paymentId: tx._id,
          error: err.message,
        });
      }
    }

    if (succeeded > 0 || failed > 0 || errors > 0) {
      logger.info('Auto-reconciliation cycle completed', {
        checked: candidates.length,
        succeeded,
        failed,
        errors,
      });
    }

    return { checked: candidates.length, succeeded, failed, errors };
  } finally {
    isRunning = false;
  }
}

function startReconciliationJob() {
  if (!env.AUTO_RECONCILE_ENABLED) {
    logger.info('Auto-reconciliation job is disabled via AUTO_RECONCILE_ENABLED=false');
    return null;
  }

  const intervalMinutes = Math.max(1, Number(env.AUTO_RECONCILE_INTERVAL_MINUTES) || 5);
  const intervalMs = Math.round(intervalMinutes * 60 * 1000);

  const executeSafely = async () => {
    try {
      await runAutoReconciliation();
    } catch (error) {
      logger.error('Auto-reconciliation job failed', { error: error.message });
    }
  };

  initialTimer = setTimeout(executeSafely, 90 * 1000);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();

  intervalTimer = setInterval(executeSafely, intervalMs);
  if (typeof intervalTimer.unref === 'function') intervalTimer.unref();

  logger.info('Scheduled auto-reconciliation job', {
    intervalMinutes,
    minAgeMinutes: env.AUTO_RECONCILE_MIN_AGE_MINUTES,
    maxAgeHours: env.AUTO_RECONCILE_MAX_AGE_HOURS,
  });

  return { initialTimer, intervalTimer };
}

function stopReconciliationJob() {
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (intervalTimer) {
    clearInterval(intervalTimer);
    intervalTimer = null;
  }
}

module.exports = {
  runAutoReconciliation,
  startReconciliationJob,
  stopReconciliationJob,
};
