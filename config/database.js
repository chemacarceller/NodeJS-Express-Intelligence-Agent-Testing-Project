const mongoose = require('mongoose');
const fs = require('fs/promises');
const path = require('path');

const iAgentController = require('../MVC/controllers/iAgentController');

const connectDB = async () => {

    try {

        const conn = await mongoose.connect(process.env.MONGO_URI);
        console.log(`MongoDB connected : ${conn.connection.host}`);

        const query = { enabled: { $in: [true, 'true', 1] } };

        const activeConfigs = (await iAgentController.selectAllConfigEntry(
            'all', 
            Object.keys(query), 
            Object.values(query)
        )) || [];


        if (activeConfigs.length > 0) {

            try {

                let modifiedCount = 0;

                for (const entry of activeConfigs) {

                    const id = entry.sessionId;
            
                    const actions = Array.isArray(entry.action) ? [...entry.action, 'startServerNotify'] : ['startServerNotify'];
                    const updateDates = Array.isArray(entry.update_dates) ? [...entry.update_dates, new Date()] : [new Date()];

                    // Updating each of the records whose enabled field is true
                    await iAgentController.updateConfigEntry(
                        ['enabled', 'finish_date', 'action', 'update_dates'],
                        [false, new Date(), actions, updateDates], 
                        ['sessionId'], 
                        [id]
                    );

                    modifiedCount++;
                }

                console.log(`AI_Config initialized : ${modifiedCount} records deactivated.`);

            } catch (error) {
                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error saving in MongoDB:', realDetail);
            }
            
            // Extract the unique sessionIds (ignoring nulls or empty ones)
            const sessionIds = [...new Set(activeConfigs.map(doc => doc.sessionId).filter(Boolean))];

            // Define the folder where the files will be saved (e.g., 'logs' folder in the root)
            const outputDir = path.join(__dirname, '../logs');
            await fs.mkdir(outputDir, { recursive: true });

            // Query IAgentDataModel and generate a <sessionId>.txt file for each deactivated session
            for (const sessionId of sessionIds) {

                const sessionDocs = (await iAgentController.selectAllDataEntry(
                    'all', 
                    ['sessionId'], 
                    [sessionId], 
                    { createdAt: 1 }
                )) || [];

                const safeFileName = `${sessionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
                const filePath = path.join(outputDir, safeFileName);
                const fileContent = JSON.stringify(sessionDocs, null, 2);

                await fs.writeFile(filePath, fileContent, 'utf8');
                console.log(`File created : ${safeFileName} (${sessionDocs.length} documents).`);

                // Delete from MongoDB only the documents that have just been saved
                // Esto está pensado para cuando almacene la base de datos en un remositorio gratuito con limitación de almacenamiento
                // Además debería mandar los ficheros generados a mi dropbox o mega.nz u otro 
                // De momento queda comentado
                // if (sessionDocs.length > 0) {
                //     const docIds = sessionDocs.map(doc => doc._id);
                //     const deleteResult = await IAgentDataModel.deleteMany({ _id: { $in: docIds } });
                //     console.log(`Deleted ${deleteResult.deletedCount} documents from AI_Data for session ${id}.`);
                // }

            }
        } else {
            console.log('AI_Config initialized : 0 records desactivated.');
        }
    } catch (error) {
        console.error(`Connection or initialization error in MongoDB : ${error.message}`);
        process.exit(1);
    }
};

module.exports = connectDB;
