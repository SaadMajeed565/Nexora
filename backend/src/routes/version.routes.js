const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/version.controller');

const router = express.Router();

router.use(auth);
router.get('/agents/:agentId/versions', ctrl.getVersions);
router.post('/agents/:agentId/rollback', ctrl.rollback);
router.get('/agents/:agentId/logs', ctrl.getLogs);

module.exports = router;
