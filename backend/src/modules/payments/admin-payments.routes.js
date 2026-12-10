const express = require('express');
const paymentsController = require('./payments.controller');
const validate = require('../../middleware/validate');
const { simulatePaymentSchema } = require('./payments.validator');
const { adminAuthMiddleware, requireRole } = require('../../middleware/admin-auth');
const { ADMIN_ROLE } = require('../../config/constants');

const router = express.Router();

router.use(adminAuthMiddleware);
router.use(requireRole([ADMIN_ROLE.SUPER_ADMIN, ADMIN_ROLE.ADMIN]));

router.post('/simulate', validate({ body: simulatePaymentSchema }), paymentsController.simulatePayment);

module.exports = router;
