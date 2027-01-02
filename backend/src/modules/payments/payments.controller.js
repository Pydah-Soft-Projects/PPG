const paymentsService = require('./payments.service');
const reportsService = require('../reports/reports.service');
const Application = require('../../database/models/application.model');
const AppError = require('../../common/errors/app-error');
const ERROR_CODES = require('../../common/errors/error-codes');

class PaymentsController {
  async createPayment(req, res, next) {
    try {
      const idempotencyKeyHeader = req.headers['x-idempotency-key'];
      const result = await paymentsService.createPayment({
        application: req.application,
        data: req.body,
        idempotencyKeyHeader,
      });

      const statusCode = result.isIdempotentReplay ? 200 : 201;
      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
      const host = req.get('host') || 'localhost:5005';
      const fullCheckoutUrl = `${protocol}://${host}${result.checkoutUrl}`;

      res.status(statusCode).json({
        success: true,
        message: result.isIdempotentReplay
          ? 'Payment retrieved via idempotent replay'
          : 'Payment created successfully',
        data: {
          paymentId: result.payment._id,
          checkoutUrl: fullCheckoutUrl,
          businessReference: result.payment.businessReference,
          status: result.payment.status,
          amount: result.payment.amount,
          currency: result.payment.currency,
          provider: result.payment.provider,
          providerOrderId: result.payment.providerOrderId,
          checkout: result.checkout,
          returnUrl: result.payment.returnUrl,
          createdAt: result.payment.createdAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  async verifyPayment(req, res, next) {
    try {
      const { paymentId } = req.params;
      const payment = await paymentsService.verifyPayment({
        application: req.application,
        paymentId,
        verificationData: req.body,
      });

      res.json({
        success: true,
        message: 'Payment verified successfully and marked as SUCCEEDED',
        data: {
          paymentId: payment._id,
          status: payment.status,
          amount: payment.amount,
          currency: payment.currency,
          providerPaymentId: payment.providerPaymentId,
          paidAt: payment.paidAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  async getPayment(req, res, next) {
    try {
      const { paymentId } = req.params;
      const payment = await paymentsService.getPaymentById({
        application: req.application,
        paymentId,
      });

      res.json({
        success: true,
        data: payment,
      });
    } catch (error) {
      next(error);
    }
  }

  async getSettlementReport(req, res, next) {
    try {
      const {
        startDate,
        endDate,
        providerConfigurationId,
        subMerchantId,
        collegeCode,
        provider,
        applicationCode,
        scope,
      } = req.query;

      const resolvedAppId =
        String(scope || '').toLowerCase() === 'all' ||
        String(applicationCode || '').toUpperCase() === 'ALL'
          ? 'ALL'
          : req.application._id;

      const report = await reportsService.getSettlementReport({
        applicationId: resolvedAppId,
        applicationCode,
        startDate,
        endDate,
        providerConfigurationId,
        subMerchantId,
        collegeCode,
        provider,
      });

      res.json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  }

  async simulatePayment(req, res, next) {
    try {
      const { applicationId, ...paymentData } = req.body;

      let application;
      if (applicationId) {
        application = await Application.findById(applicationId);
      } else {
        application = await Application.findOne({ status: 'ACTIVE' }).sort({ createdAt: 1 });
      }

      if (!application) {
        throw AppError.badRequest(
          'No active registered application found. Please create an Application first.',
          ERROR_CODES.NOT_FOUND
        );
      }

      const idempotencyKeyHeader = req.headers['x-idempotency-key'];
      const result = await paymentsService.createPayment({
        application,
        data: paymentData,
        idempotencyKeyHeader,
      });

      const statusCode = result.isIdempotentReplay ? 200 : 201;
      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
      const host = req.get('host') || 'localhost:5005';
      const fullCheckoutUrl = `${protocol}://${host}${result.checkoutUrl}`;

      res.status(statusCode).json({
        success: true,
        message: result.isIdempotentReplay
          ? 'Payment retrieved via idempotent replay'
          : 'Simulated payment order created successfully',
        data: {
          paymentId: result.payment._id,
          checkoutUrl: fullCheckoutUrl,
          relativeCheckoutUrl: result.checkoutUrl,
          businessReference: result.payment.businessReference,
          status: result.payment.status,
          amount: result.payment.amount,
          currency: result.payment.currency,
          provider: result.payment.provider,
          providerConfigurationId: result.payment.providerConfigurationId,
          providerOrderId: result.payment.providerOrderId,
          checkout: result.checkout,
          returnUrl: result.payment.returnUrl,
          createdAt: result.payment.createdAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new PaymentsController();

