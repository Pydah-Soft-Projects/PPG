const crypto = require('crypto');
const axios = require('axios');
const EasebuzzProvider = require('../../src/modules/providers/easebuzz/easebuzz.provider');

jest.mock('axios');

describe('Easebuzz Provider Unit Tests', () => {
  let provider;
  const credentials = {
    keyId: '2P1XXXXX',
    keySecret: 'B9XXXXXX',
    environment: 'TEST',
  };

  beforeEach(() => {
    provider = new EasebuzzProvider();
    jest.clearAllMocks();
  });

  describe('Hash Calculations', () => {
    test('computes forward hash correctly according to Easebuzz specifications', () => {
      const key = 'TEST_KEY';
      const salt = 'TEST_SALT';
      const txnid = 'txn_12345';
      const amount = '100.00';
      const productinfo = 'Tuition Fee';
      const firstname = 'Ravi';
      const email = 'ravi@example.com';
      const udf1 = 'STU001';
      const udf2 = 'ENG';
      const udf3 = 'CSE';
      const udf4 = '';
      const udf5 = '';
      const udf6 = '';
      const udf7 = '';
      const udf8 = '';
      const udf9 = '';
      const udf10 = '';

      const expectedString = `${key}|${txnid}|${amount}|${productinfo}|${firstname}|${email}|${udf1}|${udf2}|${udf3}|${udf4}|${udf5}|${udf6}|${udf7}|${udf8}|${udf9}|${udf10}|${salt}`;
      const expectedHash = crypto.createHash('sha512').update(expectedString).digest('hex').toLowerCase();

      const computed = provider.generateHash(expectedString);
      expect(computed).toBe(expectedHash);
    });

    test('verifies reverse hash correctly for webhook and checkout verification', async () => {
      const key = credentials.keyId;
      const salt = credentials.keySecret;
      const payload = {
        status: 'success',
        udf10: '',
        udf9: '',
        udf8: '',
        udf7: '',
        udf6: '',
        udf5: '',
        udf4: '',
        udf3: 'CSE',
        udf2: 'ENG',
        udf1: 'STU001',
        email: 'ravi@example.com',
        firstname: 'Ravi',
        productinfo: 'Tuition Fee',
        amount: '100.00',
        txnid: 'txn_12345',
      };

      const reverseString = [
        salt,
        payload.status,
        payload.udf10,
        payload.udf9,
        payload.udf8,
        payload.udf7,
        payload.udf6,
        payload.udf5,
        payload.udf4,
        payload.udf3,
        payload.udf2,
        payload.udf1,
        payload.email,
        payload.firstname,
        payload.productinfo,
        payload.amount,
        payload.txnid,
        key,
      ].join('|');

      const validHash = crypto.createHash('sha512').update(reverseString).digest('hex').toLowerCase();

      // Should succeed with valid hash
      const isValid = await provider.verifyWebhookSignature({
        payload: { ...payload, hash: validHash },
        credentials,
      });
      expect(isValid).toBe(true);

      // Should fail if hash is tampered with
      const isInvalid = await provider.verifyWebhookSignature({
        payload: { ...payload, hash: 'invalid_tampered_hash' },
        credentials,
      });
      expect(isInvalid).toBe(false);
    });
  });

  describe('createOrder', () => {
    test('creates Easebuzz order and extracts access_key', async () => {
      axios.post.mockResolvedValueOnce({
        data: {
          status: 1,
          data: '70b9ba01ef8322c340...',
          message: 'The transaction token has been generated successfully.',
        },
      });

      const orderData = {
        receipt: 'txn_test_999',
        amount: 50000, // 500.00 INR in paise
        currency: 'INR',
        customer: {
          name: 'Student Name',
          email: 'student@pydah.edu.in',
          phone: '9876543210',
        },
        notes: {
          description: 'Semester 1 Tuition Fee',
          collegeCode: 'PYDAH_ENG',
          courseCode: 'BTECH_CSE',
        },
      };

      const result = await provider.createOrder({ orderData, credentials });

      expect(result).toBeDefined();
      expect(result.orderId).toBe('txn_test_999');
      expect(result.providerOrderId).toBe('70b9ba01ef8322c340...');
      expect(result.paymentSessionId).toBe('70b9ba01ef8322c340...');
      expect(result.status).toBe('CREATED');
      expect(axios.post).toHaveBeenCalledTimes(1);

      const [postUrl, postData, postConfig] = axios.post.mock.calls[0];
      expect(postUrl).toBe('https://testpay.easebuzz.in/payment/initiateLink');
      expect(postConfig.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
      expect(postData).toContain('amount=500.00');
      expect(postData).toContain('key=2P1XXXXX');
      expect(postData).toContain('hash=');
    });

    test('throws AppError when Easebuzz returns status 0 failure', async () => {
      axios.post.mockResolvedValueOnce({
        data: {
          status: 0,
          data: 'Hash calculation mismatch or invalid merchant key',
        },
      });

      const orderData = {
        receipt: 'txn_fail',
        amount: 10000,
        currency: 'INR',
      };

      await expect(
        provider.createOrder({ orderData, credentials })
      ).rejects.toThrow('Easebuzz error: Hash calculation mismatch');
    });
  });

  describe('getPaymentDetails', () => {
    test('retrieves and normalizes successful transaction details', async () => {
      axios.post.mockResolvedValueOnce({
        data: {
          status: true,
          msg: [
            {
              txnid: 'txn_test_999',
              firstname: 'Student Name',
              email: 'student@pydah.edu.in',
              amount: '500.00',
              status: 'success',
              easepayid: 'E261116ABCD',
              mode: 'UPI',
            },
          ],
        },
      });

      const details = await provider.getPaymentDetails({
        providerPaymentId: 'txn_test_999',
        credentials,
      });

      expect(details.status).toBe('SUCCEEDED');
      expect(details.amount).toBe(50000);
      expect(details.providerPaymentId).toBe('E261116ABCD');
      expect(details.method).toBe('UPI');
    });

    test('retrieves and normalizes failed transaction details', async () => {
      axios.post.mockResolvedValueOnce({
        data: {
          status: true,
          msg: [
            {
              txnid: 'txn_test_fail',
              amount: '200.00',
              status: 'failure',
              easepayid: 'E261116FAIL',
            },
          ],
        },
      });

      const details = await provider.getPaymentDetails({
        providerPaymentId: 'txn_test_fail',
        credentials,
      });

      expect(details.status).toBe('FAILED');
    });
  });

  describe('refundPayment', () => {
    test('initiates refund with proper SHA-512 parameters', async () => {
      axios.post.mockResolvedValueOnce({
        data: {
          status: true,
          data: {
            easebuzz_refund_id: 'ref_ebz_12345',
          },
        },
      });

      const refundData = {
        refundId: 'ref_local_01',
        paymentId: 'E261116ABCD',
        amount: 25000, // 250.00 INR
      };

      const result = await provider.refundPayment({ refundData, credentials });

      expect(result.status).toBe('PROCESSED');
      expect(result.refundId).toBe('ref_ebz_12345');
      expect(axios.post).toHaveBeenCalledTimes(1);

      const [postUrl, postData] = axios.post.mock.calls[0];
      expect(postUrl).toBe('https://testpay.easebuzz.in/transaction/v1/refund');
      expect(postData).toContain('refund_amount=250.00');
      expect(postData).toContain('easebuzz_id=E261116ABCD');
    });
  });

  describe('testConnection', () => {
    test('returns true when Easebuzz responds to retrieval probe', async () => {
      axios.post.mockResolvedValueOnce({
        data: {
          status: false,
          msg: 'Transaction not found',
        },
      });

      const res = await provider.testConnection({ credentials });
      expect(res.success).toBe(true);
      expect(res.message).toContain('Connected to Easebuzz API successfully');
    });
  });
});
