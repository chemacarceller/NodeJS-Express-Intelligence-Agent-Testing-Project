const DashBoardService = require('../services/dashboardService');
const iAgentController = require('./iAgentController');

class DashBoardController {

    constructor() {
        this.dashboardService = new DashBoardService();
        this.start = this.start.bind(this);
    }

    async start(req, res, next) {

        try {

            const initialData = {
                title: 'Ollama Session Monitor',
                stats: iAgentController.getDashboardStats()
            };

            const safeJson = JSON.stringify(initialData).replace(/</g, '\\u003c');

            res.render('dashboardView', { 
                title: 'IA - DashBoard',
                initialDataJson: safeJson
            });
        } catch (error) {
            next(error); 
        }
    }

    stream(req, res) {

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        res.write(`data: ${JSON.stringify(iAgentController.getDashboardStats())}\n\n`);

        const onStatsUpdated = (newStats) => {
            res.write(`data: ${JSON.stringify(newStats)}\n\n`);
        };

        iAgentController.on('statsUpdated', onStatsUpdated);

        req.on('close', () => {
            iAgentController.off('statsUpdated', onStatsUpdated);
            res.end();
        });
    }

    async getExpiredSessionInfo(req, res) {

        const { sessionId } = req.params;
        const info = await iAgentController.getExpiredSessionInfo(sessionId);
        return res.json(info);
    }

}

module.exports = DashBoardController;