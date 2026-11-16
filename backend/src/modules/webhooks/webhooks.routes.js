const express = require('express');
const webhooksController = require('./webhooks.controller');

const router = express.Router();

// Razorpay webhook endpoint
router.post('/razorpay/:providerConfigurationId', webhooksController.handleRazorpayWebhook);

// Cashfree webhook endpoint
router.post('/cashfree/:providerConfigurationId', webhooksController.handleCashfreeWebhook);

// Easebuzz webhook endpoint
router.post('/easebuzz/:providerConfigurationId', webhooksController.handleEasebuzzWebhook);

module.exports = router;

