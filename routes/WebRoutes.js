const express = require('express');
const router = express.Router();

// We only have one view at /dashboard
const dashboardRouter = require('./DashBoardRoutes');
router.use('/dashboard', dashboardRouter);

module.exports = router;