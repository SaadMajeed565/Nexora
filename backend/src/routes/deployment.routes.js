const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/deployment.controller');

const router = express.Router();

router.use(auth);
router.post('/agents/:agentId/deployment', ctrl.deploy);
router.get('/agents/:agentId/deployment', ctrl.getDeployment);
router.post('/agents/:agentId/deployment/start', ctrl.startDeployment);
router.post('/agents/:agentId/deployment/stop', ctrl.stopDeployment);
router.post('/agents/:agentId/deployment/restart', ctrl.restartDeployment);
router.delete('/agents/:agentId/deployment', ctrl.undeploy);
router.get('/agents/:agentId/deployment/logs', ctrl.getLogs);

module.exports = router;
