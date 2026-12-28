const PaymentTransaction = require('../../src/database/models/payment-transaction.model');
const PaymentAttempt = require('../../src/database/models/payment-attempt.model');
const {
  PROTECTED_STATUSES,
  runTransactionCleanup,
} = require('../../src/jobs/transaction-cleanup.job');

jest.mock('../../src/database/models/payment-transaction.model');
jest.mock('../../src/database/models/payment-attempt.model');

describe('Transaction Cleanup Job Unit Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('skips deletion when no stale non-succeeded transactions exist', async () => {
    const leanMock = jest.fn().mockResolvedValue([]);
    const selectMock = jest.fn().mockReturnValue({ lean: leanMock });
    PaymentTransaction.find.mockReturnValue({ select: selectMock });

    const result = await runTransactionCleanup({ retentionDays: 3 });

    expect(result.deletedTransactions).toBe(0);
    expect(result.deletedAttempts).toBe(0);
    expect(PaymentTransaction.find).toHaveBeenCalledTimes(1);

    const queryArg = PaymentTransaction.find.mock.calls[0][0];
    expect(queryArg.status).toEqual({ $nin: PROTECTED_STATUSES });
    expect(queryArg.createdAt.$lt).toBeInstanceOf(Date);
    expect(PaymentAttempt.deleteMany).not.toHaveBeenCalled();
    expect(PaymentTransaction.deleteMany).not.toHaveBeenCalled();
  });

  test('deletes stale non-succeeded transactions and their attempts while preserving protected statuses', async () => {
    const staleDocs = [{ _id: 'pay_old_1' }, { _id: 'pay_old_2' }];
    const leanMock = jest.fn().mockResolvedValue(staleDocs);
    const selectMock = jest.fn().mockReturnValue({ lean: leanMock });
    PaymentTransaction.find.mockReturnValue({ select: selectMock });

    PaymentAttempt.deleteMany.mockResolvedValue({ deletedCount: 3 });
    PaymentTransaction.deleteMany.mockResolvedValue({ deletedCount: 2 });

    const result = await runTransactionCleanup({ retentionDays: 3 });

    expect(result.deletedTransactions).toBe(2);
    expect(result.deletedAttempts).toBe(3);

    expect(PaymentAttempt.deleteMany).toHaveBeenCalledWith({
      paymentId: { $in: ['pay_old_1', 'pay_old_2'] },
    });
    expect(PaymentTransaction.deleteMany).toHaveBeenCalledWith({
      _id: { $in: ['pay_old_1', 'pay_old_2'] },
    });
    expect(PROTECTED_STATUSES).toEqual(
      expect.arrayContaining(['SUCCEEDED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'])
    );
  });
});
