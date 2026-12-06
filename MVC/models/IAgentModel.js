const mongoose = require('mongoose');

// Collection 1: AI_Config
const iAgentConfigSchema = new mongoose.Schema(
  {
    id: { 
      type: Number, 
      unique: true 
    },
    sessionId: { 
      type: String, 
      required: true, 
      trim: true,
      index: true 
    },
    action: { 
      type: String, 
      required: true, 
      trim: true 
    },
    appName: { 
      type: String, 
      required: true, 
      trim: true 
    },
    modelName: { 
      type: String, 
      required: true, 
      trim: true,
      default: 'default' 
    },
    from: { 
      type: String, 
      trim: true,
      default: '' 
    },
    system_prompt: { 
      type: String, 
      default: '' 
    },
    prompt_wrapper: { 
      type: String, 
      default: '' 
    },
    enabled: { 
      type: Boolean, 
      default: true 
    },
    start_date: { 
      type: Date, 
      default: Date.now 
    },
    finish_date: { 
      type: Date, 
      default: null 
    }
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
    id: { 
      type: Number, 
      unique: true 
    },
    sessionId: { 
      type: String, 
      required: true, 
      trim: true,
      index: true 
    },
    action: { 
      type: String, 
      required: true, 
      trim: true,
    },
    data: { 
      type: String, 
      required: true 
    },
    role: { 
      type: String, 
      required: true, 
      trim: true,
    }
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