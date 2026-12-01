const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/knowledge.controller');

const router = express.Router();

router.use(auth);
router.post('/agents/:agentId/knowledge', ctrl.uploadDocument);
router.get('/agents/:agentId/knowledge', ctrl.listDocuments);
router.delete('/agents/:agentId/knowledge/:docId', ctrl.deleteDocument);

module.exports = router;
