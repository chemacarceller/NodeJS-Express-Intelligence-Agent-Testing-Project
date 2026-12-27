/**
 * @file dashboardRoutes.js
 * @description Express router module defining HTTP and Server-Sent Events (SSE)
 * endpoints for the Intelligence Agent Dashboard.
 */

const express = require('express');
const DashBoardController = require('../MVC/controllers/dashboardController');

const router = express.Router();

// Instantiate the dashboard controller to handle incoming route requests
const dashboardController = new DashBoardController();

/**
 * @route GET /
 * @description Renders the main dashboard view preloaded with initial session statistics.
 */
router.get('/', dashboardController.start);

/**
 * @route GET /stream
 * @description Opens a real-time Server-Sent Events (SSE) stream pushing live dashboard updates.
 */
router.get('/stream', dashboardController.stream);

/**
 * @route GET /expired/:sessionId
 * @description Retrieves archived conversation history for a specific expired session.
 */
router.get('/expired/:sessionId', dashboardController.getExpiredSessionInfo);

/**
 * @route GET /closureNotify/:sessionId
 * @description Marks a single active session as inactive and triggers its closure workflow.
 */
router.get('/closureNotify/:sessionId', dashboardController.closureNotify);

/**
 * @route POST /closureNotifyAll
 * @description Processes bulk session closure notifications for multiple active session IDs.
 */
router.post('/closureNotifyAll', dashboardController.closureNotifyAll);

/**
 * Exported Express router for dashboard endpoints.
 * @type {import('express').Router}
 */
module.exports = router;