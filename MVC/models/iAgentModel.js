/**
 * @file iAgentModel.js
 * @description Defines Mongoose schemas and models for the `AI_Config` (session configurations)
 * and `AI_Data` (conversation messages and interaction logs) MongoDB collections.
 */

const mongoose = require('mongoose');

/**
 * Mongoose schema representing AI agent session configurations (`AI_Config` collection).
 *
 * @typedef {Object} IAgentConfig
 * @property {number} [id] - Auto-incremented unique numeric identifier.
 * @property {string} sessionId - Unique session identifier (indexed, required).
 * @property {boolean} [enabled=true] - Flag indicating whether the session is currently active.
 * @property {string[]} action - Non-empty array of lifecycle actions associated with the session.
 * @property {string} appName - Name of the client application initiating the session.
 * @property {string} [modelName='default'] - Name of the LLM model assigned to the session.
 * @property {string} [from=''] - Origin or sender identifier.
 * @property {string} [system_prompt=''] - System instructions applied to the AI model.
 * @property {Object} [parameters={}] - Custom model inference parameter overrides (e.g., temperature).
 * @property {Date} [start_date] - Timestamp when the session was initialized.
 * @property {Date|null} [finish_date=null] - Timestamp when the session was closed/deactivated.
 * @property {Date[]} [update_dates=[]] - History of timestamps when the session was updated.
 */
const iAgentConfigSchema = new mongoose.Schema(
  {
    // Numeric sequential identifier managed by mongoTool
    id: { 
      type: Number, 
      unique: true 
    },
    // Primary session lookup key
    sessionId: { 
      type: String, 
      required: true, 
      trim: true,
      index: true 
    },
    // Indicates if the session is active in memory or already closed
    enabled: { 
      type: Boolean, 
      default: true 
    },
    // Audit trail of actions triggered during the session lifecycle (must have at least one)
    action: { 
      type: [{ type: String, trim: true }], 
      required: true,
      validate: {
        validator: function (arr) {
          return Array.isArray(arr) && arr.length > 0;
        },
        message: 'The action field must contain at least one action.'
      },
      default: []
    },
    // Client application identifier
    appName: { 
      type: String, 
      required: true, 
      trim: true 
    },
    // Target LLM model identifier
    modelName: { 
      type: String, 
      required: true, 
      trim: true,
      default: 'default' 
    },
    // Source/origin metadata
    from: { 
      type: String, 
      trim: true,
      default: '' 
    },
    // System-level prompt instructions for the agent
    system_prompt: { 
      type: String, 
      default: '' 
    },
    // Flexible object for custom LLM hyperparameters
    parameters: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    // Session creation timestamp
    start_date: { 
      type: Date, 
      default: Date.now 
    },
    // Session termination timestamp (null while active)
    finish_date: { 
      type: Date, 
      default: null 
    },
    // Array of modification timestamps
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

/**
 * Mongoose schema representing individual conversation messages and events (`AI_Data` collection).
 *
 * @typedef {Object} IAgentData
 * @property {number} [id] - Auto-incremented unique numeric identifier.
 * @property {string} sessionId - Foreign key linking the message to an `AI_Config` session (indexed).
 * @property {string} action - Action type that generated this data record.
 * @property {string} [prompt_wrapper=''] - Optional prompt template wrapper applied to the message.
 * @property {string} message - Raw text content of the message.
 * @property {string} role - Participant role (e.g., `'user'`, `'assistant'`, `'system'`).
 */
const iAgentDataSchema = new mongoose.Schema(
  {
    // Numeric sequential identifier managed by mongoTool
    id: { 
      type: Number, 
      unique: true 
    },
    // Reference to the parent session ID
    sessionId: { 
      type: String, 
      required: true, 
      trim: true,
      index: true 
    },
    // Triggering action label
    action: { 
      type: String, 
      required: true, 
      trim: true,
    },
    // Optional wrapper formatting applied around the user prompt
    prompt_wrapper: { 
      type: String, 
      default: '' 
    },
    // Actual message payload
    message: { 
      type: String, 
      required: true 
    },
    // Conversation participant role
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
  /** @type {import('mongoose').Model<IAgentConfig>} */
  IAgentConfigModel: mongoose.model('AgentConfig', iAgentConfigSchema),

  /** @type {import('mongoose').Model<IAgentData>} */
  IAgentDataModel: mongoose.model('AgentData', iAgentDataSchema)
};