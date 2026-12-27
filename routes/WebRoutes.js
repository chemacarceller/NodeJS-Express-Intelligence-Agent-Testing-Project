/**
 * @file webRoutes.js
 * @description Main Express web router module responsible for mounting view-based
 * sub-routers (currently serving the dashboard interface under `/dashboard`).
 */

const express = require('express');
const router = express.Router();

// Import the dashboard sub-router handling views and SSE endpoints
const dashboardRouter = require('./DashBoardRoutes');

/**
 * Mounts the dashboard router at `/dashboard`.
 * @route /dashboard
 */
router.use('/dashboard', dashboardRouter);

/**
 * Exported Express router for web views.
 * @type {import('express').Router}
 */
module.exports = router;