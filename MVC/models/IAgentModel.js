const mongoose = require('mongoose');

// Collection 1: AI_Config
const iAgentConfigSchema = new mongoose.Schema(
  {
    
  },
  {
    collection: 'AI_Config',
    timestamps: true,
    versionKey: false
  }
);

// Collection 2: AI_Data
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