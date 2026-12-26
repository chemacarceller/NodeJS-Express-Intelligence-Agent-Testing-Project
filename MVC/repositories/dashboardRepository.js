const DashBoardModel = require('../models/dashboardModel'); 

class DashBoardRepository {
    constructor() {
        this.dashboardModel = new DashBoardModel();
    }
}

module.exports = DashBoardRepository;