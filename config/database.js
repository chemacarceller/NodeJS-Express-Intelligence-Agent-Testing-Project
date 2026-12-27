/**
 * @file connectDB.js
 * @description Establishes the MongoDB connection and performs startup cleanup of orphaned
 * active AI sessions by deactivating their configuration records and archiving their
 * conversation histories to local log files.
 */

const mongoose = require('mongoose');
const fs = require('fs/promises');
const path = require('path');

const iAgentController = require('../MVC/controllers/iAgentController');

/**
 * Connects to MongoDB using the `MONGO_URI` environment variable and cleans up any
 * active sessions left open from a previous server run.
 *
 * Startup workflow:
 * 1. Connects to the MongoDB instance.
 * 2. Queries `AI_Config` for records marked as `enabled`.
 * 3. Deactivates those records (`enabled: false`), sets `finish_date`, and logs `'initServerCloseNotify'`.
 * 4. Exports the associated session messages from `AI_Data` into `<sessionId>.txt` files under `../logs`.
 * 5. Exits the process with code `1` if the initial database connection fails.
 *
 * @async
 * @function connectDB
 * @returns {Promise<void>} Resolves once the database connection and session cleanup are complete.
 */
const connectDB = async () => {
    try {
        // Establish connection to MongoDB using environment configuration
        const conn = await mongoose.connect(process.env.MONGO_URI);
        console.log(`MongoDB connected : ${conn.connection.host}`);

        // Query all configuration records currently flagged as enabled
        const query = { enabled: { $in: [true, 'true', 1] } };
        const activeConfigs = (await iAgentController.selectAllConfigEntry(
            'all', 
            Object.keys(query), 
            Object.values(query)
        )) || [];

        if (activeConfigs.length > 0) {
            let currentSessionId = null;

            try {
                let modifiedCount = 0;

                // Deactivate each active configuration record and append the server-init closure action
                for (const entry of activeConfigs) {
                    currentSessionId = entry.sessionId;
                    const id = entry.sessionId;
            
                    const actions = Array.isArray(entry.action)
                        ? [...entry.action, 'initServerCloseNotify']
                        : ['initServerCloseNotify'];

                    await iAgentController.updateConfigEntry(
                        ['enabled', 'finish_date', 'action'],
                        [false, new Date(), actions], 
                        ['sessionId'], 
                        [id]
                    );

                    modifiedCount++;
                }

                console.log(`AI_Config initialized : ${modifiedCount} records deactivated.`);

            } catch (error) {
                // Log detailed error context including the specific session ID being processed
                const realDetail = error.cause ? error.cause.message : error.message;
                console.error(`[connectDB] Error deactivating AI_Config (sessionId: ${currentSessionId}): ${realDetail}`, error);
            }
            
            // Extract unique, non-empty session IDs from the deactivated configurations
            const sessionIds = [...new Set(activeConfigs.map(doc => doc.sessionId).filter(Boolean))];

            // Ensure the target logs directory exists before writing session archives
            const outputDir = path.join(__dirname, '../logs');
            await fs.mkdir(outputDir, { recursive: true });

            // Export conversation documents into a <sessionId>.txt file for each deactivated session
            for (const sessionId of sessionIds) {
                const sessionDocs = (await iAgentController.selectAllDataEntry(
                    'all', 
                    ['sessionId'], 
                    [sessionId], 
                    { createdAt: 1 }
                )) || [];

                // Skip file generation if no conversation documents exist for the session
                if (sessionDocs.length === 0) {
                    console.log(`No documents found for session: ${sessionId}. Skipping file creation.`);
                    return; 
                }

                // Sanitize the session ID to build a safe filename and write formatted JSON logs
                const safeFileName = `${sessionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
                const filePath = path.join(outputDir, safeFileName);
                const fileContent = JSON.stringify(sessionDocs, null, 2);

                await fs.writeFile(filePath, fileContent, 'utf8');
                console.log(`File created : ${safeFileName} (${sessionDocs.length} documents).`);

                // Optional cleanup: Delete archived documents from MongoDB to save storage on free tiers.
                // Intended to be paired with remote backup uploads (e.g., Dropbox, mega.nz).
                // Currently disabled:
                // if (sessionDocs.length > 0) {
                //     const docIds = sessionDocs.map(doc => doc._id);
                //     const deleteResult = await IAgentDataModel.deleteMany({ _id: { $in: docIds } });
                //     console.log(`Deleted ${deleteResult.deletedCount} documents from AI_Data for session ${id}.`);
                // }
            }
        } else {
            console.log('AI_Config initialized : 0 records deactivated.');
        }
    } catch (error) {
        // Terminate the Node.js process on critical database connection or initialization failure
        console.error(`Connection or initialization error in MongoDB : ${error.message}`);
        process.exit(1);
    }
};

module.exports = connectDB;