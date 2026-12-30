const crypto = require('crypto');
const axios = require('axios');
const BaseProviderInterface = require('../provider.interface');
const { timingSafeCompare } = require('../../../common/utils/crypto');
const AppError = require('../../../common/errors/app-error');
const ERROR_CODES = require('../../../common/errors/error-codes');
const { logger } = require('../../../common/logger/logger');

class EasebuzzProvider extends BaseProviderInterface {
  getBaseUrl(credentials) {
    const env = (credentials?.environment || '').toUpperCase();
    const isSandbox =
      env === 'TEST' ||
      (!env && process.env.NODE_ENV !== 'production') ||
      (credentials?.keyId && credentials.keyId.toUpperCase().includes('TEST'));
    return isSandbox ? 'https://testpay.easebuzz.in' : 'https://pay.easebuzz.in';
  }

  getDashboardBaseUrl(credentials) {
    const env = (credentials?.environment || '').toUpperCase();
    const isSandbox =
      env === 'TEST' ||
      (!env && process.env.NODE_ENV !== 'production') ||
      (credentials?.keyId && credentials.keyId.toUpperCase().includes('TEST'));
    return isSandbox ? 'https://testdashboard.easebuzz.in' : 'https://dashboard.easebuzz.in';
  }

  generateHash(rawString) {
    return crypto.createHash('sha512').update(rawString, 'utf8').digest('hex').toLowerCase();
  }

  /**
   * Initiates payment order and retrieves access_key from Easebuzz
   */
  async createOrder({ orderData, credentials }) {
    try {
      if (!credentials?.keyId || !credentials?.keySecret) {
        throw new AppError('Missing Easebuzz Merchant Key or Salt', 400, ERROR_CODES.PROVIDER_ERROR);
      }

      const baseUrl = this.getBaseUrl(credentials);
      const key = credentials.keyId.trim();
      const salt = credentials.keySecret.trim();

      const txnid = orderData.receipt || `eb_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const amount = (orderData.amount / 100).toFixed(2);
      const productinfo = (orderData.notes?.description || orderData.notes?.courseCode || 'Pydah Education Fee').slice(0, 100);

      const customer = orderData.customer || {};
      const firstname = (customer.name || orderData.notes?.customerName || 'Student').trim().slice(0, 50);
      const email = (customer.email || orderData.notes?.customerEmail || 'student@pydah.edu.in').trim();
      const rawPhone = customer.phone || orderData.notes?.customerPhone || '9876543210';
      const phone = rawPhone.replace(/[^0-9]/g, '').slice(-10) || '9876543210';

      const surl = orderData.notes?.checkoutReturnUrl || orderData.notes?.returnUrl || `${baseUrl}/pay/`;
      const furl = surl;

      // Metadata mappings for UDFs
      const udf1 = (orderData.notes?.studentId || '').slice(0, 100);
      const udf2 = (orderData.notes?.collegeCode || '').slice(0, 100);
      const udf3 = (orderData.notes?.courseCode || '').slice(0, 100);
      const udf4 = (orderData.notes?.academicYear || '').slice(0, 100);
      const udf5 = (orderData.notes?.semester || '').slice(0, 100);
      const udf6 = (orderData.notes?.applicationId || '').slice(0, 100);
      const udf7 = (orderData.notes?.businessReference || '').slice(0, 100);
      const udf8 = '';
      const udf9 = '';
      const udf10 = '';

      // Sequence: key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5|udf6|udf7|udf8|udf9|udf10|salt
      const hashSequence = [
        key,
        txnid,
        amount,
        productinfo,
        firstname,
        email,
        udf1,
        udf2,
        udf3,
        udf4,
        udf5,
        udf6,
        udf7,
        udf8,
        udf9,
        udf10,
        salt,
      ].join('|');

      const hash = this.generateHash(hashSequence);

      const params = new URLSearchParams();
      params.append('key', key);
      params.append('txnid', txnid);
      params.append('amount', amount);
      params.append('productinfo', productinfo);
      params.append('firstname', firstname);
      params.append('email', email);
      params.append('phone', phone);
      params.append('surl', surl);
      params.append('furl', furl);
      params.append('hash', hash);
      if (udf1) params.append('udf1', udf1);
      if (udf2) params.append('udf2', udf2);
      if (udf3) params.append('udf3', udf3);
      if (udf4) params.append('udf4', udf4);
      if (udf5) params.append('udf5', udf5);
      if (udf6) params.append('udf6', udf6);
      if (udf7) params.append('udf7', udf7);

      const subMerchantId = (
        orderData.notes?.sub_merchant_id ||
        orderData.notes?.subMerchantId ||
        credentials.subMerchantId ||
        credentials.webhookSecret ||
        ''
      ).trim();
      if (subMerchantId) {
        params.append('sub_merchant_id', subMerchantId);
      }

      logger.info('Initiating Easebuzz payment link', {
        baseUrl,
        key: key.slice(0, 4) + '***',
        txnid,
        amount,
        hasSubMerchantId: Boolean(subMerchantId),
      });

      const response = await axios.post(`${baseUrl}/payment/initiateLink`, params.toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        timeout: 12000,
      });

      const body = response.data;
      if (body.status === 1 && body.data) {
        const accessKey = body.data;
        return {
          orderId: txnid,
          providerOrderId: accessKey,
          amount: orderData.amount,
          currency: orderData.currency || 'INR',
          status: 'CREATED',
          paymentSessionId: accessKey,
          rawResponse: body,
        };
      }

      const errorMessage =
        body.error_desc && body.data
          ? `${body.data} (${body.error_desc})`
          : body.error_desc || body.data || body.message || 'Easebuzz payment initiation failed';
      logger.error('Easebuzz payment initiation rejected', { body });
      throw new AppError(`Easebuzz error: ${errorMessage}`, 400, ERROR_CODES.PROVIDER_ERROR);
    } catch (error) {
      if (error instanceof AppError) throw error;
      const apiError = error.response?.data?.data || error.response?.data?.message || error.message;
      logger.error('Failed to create Easebuzz order', {
        error: apiError,
        status: error.response?.status,
      });
      throw new AppError(
        `Failed to create Easebuzz payment order: ${apiError}`,
        502,
        ERROR_CODES.PROVIDER_ERROR
      );
    }
  }

  /**
   * Verifies client checkout response or authoritative transaction status
   */
  async verifyPaymentSignature({ paymentData, credentials }) {
    try {
      const key = credentials.keyId.trim();
      const salt = credentials.keySecret.trim();

      logger.info('Verifying Easebuzz payment signature', {
        txnid: paymentData.txnid || paymentData.orderId,
        status: paymentData.status,
        hasHash: Boolean(paymentData.hash),
      });

      // If full payment response with reverse hash is provided
      if (paymentData.hash && paymentData.status) {
        const reverseSequence = [
          salt,
          paymentData.status || '',
          paymentData.udf10 || '',
          paymentData.udf9 || '',
          paymentData.udf8 || '',
          paymentData.udf7 || '',
          paymentData.udf6 || '',
          paymentData.udf5 || '',
          paymentData.udf4 || '',
          paymentData.udf3 || '',
          paymentData.udf2 || '',
          paymentData.udf1 || '',
          paymentData.email || '',
          paymentData.firstname || '',
          paymentData.productinfo || '',
          paymentData.amount || '',
          paymentData.txnid || '',
          key,
        ].join('|');

        const computed = this.generateHash(reverseSequence);
        const incoming = (paymentData.hash || '').toLowerCase();
        if (timingSafeCompare(computed, incoming)) {
          return (
            paymentData.status.toLowerCase() === 'success' ||
            paymentData.status.toLowerCase() === 'true'
          );
        }
      }

      // Authoritative fallback: verify against Easebuzz retrieve API
      const txnid = paymentData.txnid || paymentData.orderId;
      if (txnid) {
        const details = await this.getPaymentDetails({
          providerPaymentId: txnid,
          credentials,
        });
        return details.status === 'SUCCEEDED';
      }

      return false;
    } catch (error) {
      logger.error('Easebuzz signature verification failure', { error: error.message });
      return false;
    }
  }

  /**
   * Verifies incoming webhook using Reverse Hash formula
   */
  async verifyWebhookSignature({ rawBody, signature, credentials, payload }) {
    try {
      const key = credentials.keyId.trim();
      const salt = credentials.keySecret.trim();
      const data = payload || {};

      const incomingHash = (signature || data.hash || '').toLowerCase();
      if (!incomingHash) return false;

      const reverseSequence = [
        salt,
        data.status || '',
        data.udf10 || '',
        data.udf9 || '',
        data.udf8 || '',
        data.udf7 || '',
        data.udf6 || '',
        data.udf5 || '',
        data.udf4 || '',
        data.udf3 || '',
        data.udf2 || '',
        data.udf1 || '',
        data.email || '',
        data.firstname || '',
        data.productinfo || '',
        data.amount || '',
        data.txnid || '',
        key,
      ].join('|');

      const computed = this.generateHash(reverseSequence);
      return timingSafeCompare(computed, incomingHash);
    } catch (error) {
      logger.error('Easebuzz webhook verification error', { error: error.message });
      return false;
    }
  }

  /**
   * Queries authoritative transaction status via Easebuzz V2/V1 retrieve API
   */
  async getPaymentDetails({ providerPaymentId, credentials }) {
    try {
      const baseUrl = this.getDashboardBaseUrl(credentials);
      const key = credentials.keyId.trim();
      const salt = credentials.keySecret.trim();
      const txnid = providerPaymentId;

      // Request Hash: sha512(key|txnid|salt)
      const hash = this.generateHash(`${key}|${txnid}|${salt}`);

      const params = new URLSearchParams();
      params.append('key', key);
      params.append('txnid', txnid);
      params.append('hash', hash);

      const response = await axios.post(`${baseUrl}/transaction/v2/retrieve`, params.toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        timeout: 10000,
      });

      const body = response.data;
      const txRecord =
        body?.data?.data ||
        body?.data ||
        (Array.isArray(body?.msg) ? body.msg[0] : body?.msg) ||
        body ||
        {};

      const rawStatus = (
        txRecord?.status ||
        txRecord?.payment_status ||
        body?.data?.status ||
        body?.status ||
        ''
      ).toString().toLowerCase();

      let status = 'PENDING';
      if (rawStatus === 'success' || rawStatus === 'true' || rawStatus === '1') {
        status = 'SUCCEEDED';
      } else if (rawStatus === 'failure' || rawStatus === 'bounced' || rawStatus === 'failed') {
        status = 'FAILED';
      } else if (rawStatus === 'usercancelled') {
        status = 'CANCELLED';
      }

      const amountInPaise = txRecord?.amount ? Math.round(parseFloat(txRecord.amount) * 100) : 0;

      return {
        status,
        amount: amountInPaise,
        currency: 'INR',
        orderId: txnid,
        method: txRecord?.mode || txRecord?.payment_mode || 'UNKNOWN',
        providerPaymentId: String(txRecord?.easepayid || txRecord?.easebuzz_id || ''),
        rawResponse: body,
      };
    } catch (error) {
      logger.error('Failed to get Easebuzz payment details', { error: error.message });
      throw new AppError(
        `Failed to fetch Easebuzz payment: ${error.message}`,
        502,
        ERROR_CODES.PROVIDER_ERROR
      );
    }
  }

  /**
   * Issues refund via Easebuzz V1 Refund API
   */
  async refundPayment({ refundData, credentials }) {
    try {
      const baseUrl = this.getBaseUrl(credentials);
      const key = credentials.keyId.trim();
      const salt = credentials.keySecret.trim();

      const merchantRefundId = refundData.refundId || `ref_${Date.now()}`;
      const easebuzzId = refundData.paymentId; // easepayid
      const refundAmount = (refundData.amount / 100).toFixed(2);

      // Sequence: key|merchant_refund_id|easebuzz_id|refund_amount|salt
      const hash = this.generateHash(`${key}|${merchantRefundId}|${easebuzzId}|${refundAmount}|${salt}`);

      const params = new URLSearchParams();
      params.append('key', key);
      params.append('merchant_refund_id', merchantRefundId);
      params.append('easebuzz_id', easebuzzId);
      params.append('refund_amount', refundAmount);
      params.append('hash', hash);

      const response = await axios.post(`${baseUrl}/transaction/v1/refund`, params.toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        timeout: 10000,
      });

      const body = response.data;
      if (body.status === true || body.status === 1) {
        return {
          refundId: body.data?.easebuzz_refund_id || merchantRefundId,
          amount: refundData.amount,
          status: 'PROCESSED',
          rawResponse: body,
        };
      }

      throw new AppError(
        `Easebuzz refund error: ${body.msg || body.data || 'Refund request failed'}`,
        400,
        ERROR_CODES.REFUND_FAILED
      );
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger.error('Failed to process Easebuzz refund', { error: error.message });
      throw new AppError(
        `Easebuzz refund error: ${error.message}`,
        502,
        ERROR_CODES.REFUND_FAILED
      );
    }
  }

  /**
   * Tests connectivity and credential validity
   */
  async testConnection({ credentials }) {
    try {
      if (!credentials?.keyId || !credentials?.keySecret) {
        return { success: false, message: 'Merchant Key and Salt are required.' };
      }

      const baseUrl = this.getDashboardBaseUrl(credentials);
      const key = credentials.keyId.trim();
      const salt = credentials.keySecret.trim();
      const probeTxnId = `probe_${Date.now()}`;

      const hash = this.generateHash(`${key}|${probeTxnId}|${salt}`);
      const params = new URLSearchParams();
      params.append('key', key);
      params.append('txnid', probeTxnId);
      params.append('hash', hash);

      const response = await axios.post(`${baseUrl}/transaction/v2/retrieve`, params.toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        timeout: 8000,
      });

      const body = response.data;
      // If Easebuzz responds with JSON, the key and salt format reached Easebuzz successfully
      if (body && typeof body.status !== 'undefined') {
        return {
          success: true,
          message: 'Connected to Easebuzz API successfully.',
        };
      }

      return {
        success: false,
        message: body?.msg || 'Unexpected response received from Easebuzz.',
      };
    } catch (error) {
      const errData = error.response?.data;
      // An authentication error or invalid key response
      if (errData && (errData.status === false || errData.msg)) {
        return {
          success: false,
          message: `Easebuzz API response: ${errData.msg || 'Authentication failed'}`,
        };
      }
      return {
        success: false,
        message: `Network or server error reaching Easebuzz: ${error.message}`,
      };
    }
  }
}

module.exports = EasebuzzProvider;
