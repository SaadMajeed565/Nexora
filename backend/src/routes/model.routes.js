const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/model.controller');

const router = express.Router();

router.use(auth);
router.get('/agents/:agentId/model', ctrl.getAgentModel);
router.put('/agents/:agentId/model', ctrl.updateAgentModel);

module.exports = router;
