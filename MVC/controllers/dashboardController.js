const DashBoardService = require('../services/dashboardService');
const iAgentController = require('./iAgentController');

/**
 * Controller responsible for managing dashboard views, real-time Server-Sent Events (SSE)
 * streams, and session lifecycle notifications for the Ollama Session Monitor.
 */
class DashBoardController {

    /**
     * Creates an instance of DashBoardController, initializes the dashboard service,
     * and binds method contexts.
     */
    constructor() {
        // Instantiate the service layer for dashboard operations
        this.dashboardService = new DashBoardService();

        // Bind `start` to preserve `this` context when passed as an Express route callback
        this.start = this.start.bind(this);

        // Bind all route handler methods to preserve `this` context in Express callbacks
        this.start = this.start.bind(this);
        this.stream = this.stream.bind(this);
        this.getExpiredSessionInfo = this.getExpiredSessionInfo.bind(this);
        this.closureNotify = this.closureNotify.bind(this);
        this.closureNotifyAll = this.closureNotifyAll.bind(this);
    }

    /**
     * Renders the main dashboard view with initial, XSS-sanitized session statistics.
     *
     * @async
     * @param {import('express').Request} req - Express request object.
     * @param {import('express').Response} res - Express response object.
     * @param {import('express').NextFunction} next - Express next middleware function for error forwarding.
     * @returns {Promise<void>}
     */
    async start(req, res, next) {
        try {
            // Build the initial payload with monitor title and current agent statistics
            const initialData = {
                title: 'Ollama Session Monitor',
                stats: iAgentController.getDashboardStats()
            };

            // Serialize to JSON and escape '<' characters to prevent XSS attacks in HTML templates
            const safeJson = JSON.stringify(initialData).replace(/</g, '\\u003c');

            // Render the dashboard view passing the sanitized initial data
            res.render('dashboardView', { 
                title: 'IA - DashBoard',
                initialDataJson: safeJson
            });
        } catch (error) {
            // Pass any unexpected rendering or data-fetching errors to Express error middleware
            next(error); 
        }
    }


    /**
     * Establishes a Server-Sent Events (SSE) connection to push real-time dashboard statistics
     * to the client whenever updates occur.
     *
     * @param {import('express').Request} req - Express request object.
     * @param {import('express').Response} res - Express response object.
     * @returns {void}
     */
    stream(req, res) {
        // Configure HTTP headers required for keeping an SSE stream open
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        // Push an initial snapshot of the dashboard stats immediately upon connection
        res.write(`data: ${JSON.stringify(iAgentController.getDashboardStats())}\n\n`);

        // Define the event listener callback to stream updated stats to the client
        const onStatsUpdated = (newStats) => {
            res.write(`data: ${JSON.stringify(newStats)}\n\n`);
        };

        // Subscribe to real-time statistics updates from the agent controller
        iAgentController.on('statsUpdated', onStatsUpdated);

        // Remove the event listener and close the response stream when the client disconnects
        req.on('close', () => {
            iAgentController.off('statsUpdated', onStatsUpdated);
            res.end();
        });
    }


    /**
     * Fetches and returns the archived message history for a specific expired session.
     *
     * @async
     * @param {import('express').Request} req - Express request object containing `sessionId` in route parameters.
     * @param {import('express').Response} res - Express response object.
     * @returns {Promise<import('express').Response>} JSON response containing the expired session info.
     */
    async getExpiredSessionInfo(req, res) {
        // Extract the target session ID from the URL parameters
        const { sessionId } = req.params;

        // Retrieve the parsed message history from the agent controller
        const info = await iAgentController.getExpiredSessionInfo(sessionId);

        // Return the session history as a JSON payload
        return res.json(info);
    }


    /**
     * Marks a single session as inactive and delegates its closure notification to the agent controller.
     *
     * @async
     * @param {import('express').Request} req - Express request object containing `sessionId` in route parameters.
     * @param {import('express').Response} res - Express response object.
     * @returns {Promise<any>} Result returned by the agent controller's closure notification handler.
     */
    async closureNotify(req, res) {
        // Extract the session ID to close from the route parameters
        const { sessionId } = req.params;
    
        // Mark the session as inactive inside the centralized sessions Map if it exists
        const session = iAgentController.sessions?.get(sessionId);
        if (session) session.activity = false;

        // Normalize the request body so it matches the batch closure payload format
        req.body = {
            ...req.body,
            activeSessionIds: [sessionId]
        };

        // Delegate the closure notification process to the agent controller
        return await iAgentController.closureNotify(req, res);
    }


    /**
     * Validates the request payload and processes batch closure notifications for multiple sessions.
     *
     * @async
     * @param {import('express').Request} req - Express request object containing `activeSessionIds` in the body.
     * @param {import('express').Response} res - Express response object.
     * @returns {Promise<any>} HTTP 400 error response or the result from the agent controller.
     */
    async closureNotifyAll(req, res) {
        // Validate that the request body contains a non-null array of session IDs
        if (!req.body || !Array.isArray(req.body.activeSessionIds)) {
            return res.status(400).json({ error: 'activeSessionIds array is required' });
        }

        // Delegate the batch closure notification to the agent controller
        return await iAgentController.closureNotify(req, res);
    }
}

module.exports = DashBoardController;