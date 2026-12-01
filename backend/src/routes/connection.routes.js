const express = require('express');
const auth = require('../middleware/auth');
const ctrl = require('../controllers/connection.controller');

const router = express.Router();

router.use(auth);
router.get('/', ctrl.listConnections);
router.post('/:toolkit', ctrl.upsertConnection);
router.delete('/:toolkit', ctrl.deleteConnection);

module.exports = router;
