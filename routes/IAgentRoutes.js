const iAgentController = require('../MVC/controllers/iAgentController');

const express = require('express');
const router = express.Router();

// Endpoints within /api ...
// Each call is wrapped in an arrow function so that iAgentController maintains its context this
router.post('/init-agent', (req, res) => iAgentController.initAgent(req, res));
router.post('/send-message', (req, res) => iAgentController.sendMessage(req, res));
router.post('/create-custom-model', (req, res) => iAgentController.createCustomModel(req, res));
router.post('/fix-model-system', (req, res) => iAgentController.fixModelSystem(req, res));
router.post('/expired-session-consult', (req, res) => iAgentController.expiredSessionConsult(req, res));
router.post('/closure-notify', (req, res) => iAgentController.closureNotify(req, res));

module.exports = router;