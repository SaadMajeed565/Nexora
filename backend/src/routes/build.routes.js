const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/build.controller');

const router = express.Router();

router.use(auth);
router.post('/agents/:agentId/builds', ctrl.startBuild);
router.get('/agents/:agentId/builds', ctrl.listBuilds);
router.get('/builds/:buildId', ctrl.getBuild);

module.exports = router;
