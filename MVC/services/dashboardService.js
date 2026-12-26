const DashBoardRepository = require('../repositories/dashboardRepository');

class DashBoardService {
    constructor() {
        this.dashboardRepository = new DashBoardRepository();
    }
}

module.exports = DashBoardService;