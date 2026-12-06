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
    enabled: { 
      type: Boolean, 
      default: true 
    },
    action: { 
      type: [{ type: String, trim: true }], 
      required: true,
      validate: {
        validator: function (arr) {
          return Array.isArray(arr) && arr.length > 0;
        },
        message: 'The action field must contain at least one action.'
      },
      default : []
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
    parameters: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    start_date: { 
      type: Date, 
      default: Date.now 
    },
    finish_date: { 
      type: Date, 
      default: null 
    },
    update_dates: { 
      type: [Date], 
      default: [] 
    }
  },
  {
    collection: 'AI_Config',
    timestamps: true,
    versionKey: false,
    minimize: false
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
    prompt_wrapper: { 
      type: String, 
      default: '' 
    },
    message: { 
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
    versionKey: false,
    minimize: false
  }
);


module.exports = {
  IAgentConfigModel: mongoose.model('AgentConfig', iAgentConfigSchema),
  IAgentDataModel: mongoose.model('AgentData', iAgentDataSchema)
};