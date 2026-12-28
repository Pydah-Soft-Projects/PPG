const PaymentTransaction = require('../database/models/payment-transaction.model');
const PaymentAttempt = require('../database/models/payment-attempt.model');
const { PAYMENT_STATUS } = require('../config/constants');
const env = require('../config/env');
const { logger } = require('../common/logger/logger');

const PROTECTED_STATUSES = [
  PAYMENT_STATUS.SUCCEEDED,
  PAYMENT_STATUS.REFUND_PENDING,
  PAYMENT_STATUS.PARTIALLY_REFUNDED,
  PAYMENT_STATUS.REFUNDED,
];

let initialTimer = null;
let intervalTimer = null;

/**
 * Deletes non-succeeded payment transactions (and their attempts) older than retentionDays.
 * Preserves SUCCEEDED and refund-related transactions.
 */
async function runTransactionCleanup({ retentionDays = env.TX_CLEANUP_RETENTION_DAYS } = {}) {
  const days = Math.max(1, Number(retentionDays) || 3);
  const cutoffDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const staleTransactions = await PaymentTransaction.find({
    createdAt: { $lt: cutoffDate },
    status: { $nin: PROTECTED_STATUSES },
  })
    .select('_id')
    .lean();

  if (!staleTransactions || staleTransactions.length === 0) {
    logger.info('Transaction cleanup ran: no stale non-succeeded transactions found', {
      retentionDays: days,
      cutoffDate: cutoffDate.toISOString(),
    });
    return {
      deletedTransactions: 0,
      deletedAttempts: 0,
      cutoffDate,
    };
  }

  const paymentIds = staleTransactions.map((t) => t._id);

  const attemptsResult = await PaymentAttempt.deleteMany({
    paymentId: { $in: paymentIds },
  });

  const txResult = await PaymentTransaction.deleteMany({
    _id: { $in: paymentIds },
  });

  const deletedTransactions = txResult?.deletedCount || 0;
  const deletedAttempts = attemptsResult?.deletedCount || 0;

  logger.info('Transaction cleanup completed', {
    retentionDays: days,
    cutoffDate: cutoffDate.toISOString(),
    deletedTransactions,
    deletedAttempts,
  });

  return {
    deletedTransactions,
    deletedAttempts,
    cutoffDate,
  };
}

/**
 * Starts the periodic stale transaction cleanup job.
 */
function startTransactionCleanupJob() {
  if (!env.TX_CLEANUP_ENABLED) {
    logger.info('Transaction cleanup job is disabled via TX_CLEANUP_ENABLED=false');
    return null;
  }

  const intervalHours = Math.max(0.1, Number(env.TX_CLEANUP_INTERVAL_HOURS) || 24);
  const intervalMs = Math.round(intervalHours * 60 * 60 * 1000);

  const executeSafely = async () => {
    try {
      await runTransactionCleanup();
    } catch (error) {
      logger.error('Transaction cleanup job failed', { error: error.message });
    }
  };

  // Run first check 60 seconds after boot, then on the configured interval
  initialTimer = setTimeout(executeSafely, 60 * 1000);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();

  intervalTimer = setInterval(executeSafely, intervalMs);
  if (typeof intervalTimer.unref === 'function') intervalTimer.unref();

  logger.info('Scheduled transaction cleanup job', {
    retentionDays: env.TX_CLEANUP_RETENTION_DAYS,
    intervalHours,
    protectedStatuses: PROTECTED_STATUSES,
  });

  return { initialTimer, intervalTimer };
}

/**
 * Stops the scheduled cleanup timers during graceful shutdown.
 */
function stopTransactionCleanupJob() {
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
  PROTECTED_STATUSES,
  runTransactionCleanup,
  startTransactionCleanupJob,
  stopTransactionCleanupJob,
};
