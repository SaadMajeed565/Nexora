const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/governance.controller');

const router = express.Router();

router.use(auth);
router.get('/agents/:agentId/governance', ctrl.getGovernance);
router.put('/agents/:agentId/governance', ctrl.updateGovernance);

module.exports = router;
