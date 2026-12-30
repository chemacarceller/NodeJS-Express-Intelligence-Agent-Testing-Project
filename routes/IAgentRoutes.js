/**
 * @file iAgentRoutes.js
 * @description Express router module defining REST API endpoints under `/api` for
 * initializing AI agents, exchanging messages, managing custom models, querying
 * expired sessions, and handling session closure notifications.
 */

const express = require('express');
const iAgentController = require('../MVC/controllers/iAgentController');

const router = express.Router();

// Note: Each handler is wrapped in an arrow function so that `iAgentController`
// preserves its `this` instance context upon invocation.

/**
 * @route POST /api/init-agent
 * @description Initializes a new AI agent session with its model, system prompt, and parameters.
 */
router.post('/init-agent', (req, res) => iAgentController.initAgent(req, res));

/**
 * @route POST /api/send-message
 * @description Sends a user prompt/message to an active AI agent session and returns its response.
 */
router.post('/send-message', (req, res) => iAgentController.sendMessage(req, res));

/**
 * @route POST /api/create-custom-model
 * @description Creates a custom model configuration or Modelfile definition in Ollama.
 */
router.post('/create-custom-model', (req, res) => iAgentController.createCustomModel(req, res));

/**
 * @route POST /api/fix-model-system
 * @description Updates or repairs the system prompt/configuration of an existing model session.
 */
router.post('/fix-model-system', (req, res) => iAgentController.fixModelSystem(req, res));

/**
 * @route POST /api/expired-session-consult
 * @description Queries and retrieves stored history or metadata for an expired session.
 */
router.post('/expired-session-consult', (req, res) => iAgentController.expiredSessionConsult(req, res));

/**
 * @route POST /api/closure-notify
 * @description Notifies the agent controller to close and archive one or more active sessions.
 */
router.post('/closure-notify', (req, res) => iAgentController.closureNotify(req, res));

router.post('/export-history', (req, res) => iAgentController.exportHistory(req, res));

/**
 * Exported Express router for AI agent API endpoints.
 * @type {import('express').Router}
 */
module.exports = router;