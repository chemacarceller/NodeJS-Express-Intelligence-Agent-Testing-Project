const mongoose = require('mongoose');

const { IAgentConfigModel } = require('../MVC/models/IAgentModel'); 

const connectDB = async () => {

    try {

        const conn = await mongoose.connect(process.env.MONGO_URI);
        console.log(`MongoDB conected : ${conn.connection.host}`);

        const now = new Date();

        const result = await IAgentConfigModel.updateMany(
            { enabled: { $in: [true, 'true', 1] } },
            { 
                $set: { 
                    enabled: false, 
                    finish_date: now 
                }
            }
        );

        console.log(`AI_Config initialized : ${result.modifiedCount} records desactivated.`);

  } catch (error) {
    console.error(`Connection or initialization error in MongoDB : ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;