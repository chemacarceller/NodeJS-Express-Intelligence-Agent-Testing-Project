const DashBoardService = require('../services/dashboardService');

class DashBoardController {

    constructor() {
        this.dashboardService = new DashBoardService();
        this.start = this.start.bind(this);
    }

    async start(req, res, next) {

        try {
            res.render('dashboardView', { 
            title: 'IA - DashBoard'
        });

    } catch (error) {
        next(error); 
    }
  }
}

module.exports = DashBoardController;