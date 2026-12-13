const express = require('express');
const router = express.Router();
const dashboardRouter = require('./DashBoard');
router.use('/dashboard', dashboardRouter);

module.exports = router;