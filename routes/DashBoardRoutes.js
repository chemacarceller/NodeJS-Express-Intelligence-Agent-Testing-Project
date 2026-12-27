const DashBoardController = require('../MVC/controllers/dashboardController');

const express = require('express');
const router = express.Router();

// We call the start method of the dashboardController as the starting point for the Dashboard
const dashboardController = new DashBoardController();
router.get('/', dashboardController.start); 
router.get('/stream', dashboardController.stream);
router.get('/expired/:sessionId', dashboardController.getExpiredSessionInfo);

module.exports = router;