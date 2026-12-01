const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/audit.controller');

const router = express.Router();

router.use(auth);
router.get('/audit-logs', ctrl.listAuditLogs);

module.exports = router;
