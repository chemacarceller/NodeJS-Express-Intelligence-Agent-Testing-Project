const DashBoardController = require('../MVC/controllers/dashboardController');

const express = require('express');
const router = express.Router();

const dashboardController = new DashBoardController();

router.get('/', dashboardController.start); 

module.exports = router;