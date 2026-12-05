const mongoose = require('mongoose');

// Colección 1: AI_Config
const iAgentConfigSchema = new mongoose.Schema(
  {
    
  },
  {
    collection: 'AI_Config',
    timestamps: true,
    versionKey: false
  }
);

// Colección 2: AI_Data
const iAgentDataSchema = new mongoose.Schema(
  {
    
  },
  {
    collection: 'AI_Data',
    timestamps: true,
    versionKey: false
  }
);

module.exports = {
  IAgentConfigModel: mongoose.model('AgentConfig', iAgentConfigSchema),
  IAgentDataModel: mongoose.model('AgentData', iAgentDataSchema)
};