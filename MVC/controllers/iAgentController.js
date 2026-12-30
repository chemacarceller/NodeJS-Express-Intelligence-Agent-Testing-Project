// Imports the EventEmitter class, the core of event-driven programming in Node.js
const EventEmitter = require('events');

// Native Node.js utility for comparing primitive values and objects deeply
const { isDeepStrictEqual } = require('node:util');

// Imports the native Node.js `crypto` module, which provides built-in cryptographic 
// functions without the need to install external packages
const crypto = require('crypto');

// Access to the file system
const fs = require('fs/promises');
const path = require('path');

// Create the service object for database interactions
const iAgentService = require('../services/iAgentService');

// Obtain the IP and port data where Ollama is running
const host = process.env.HOST_OLLAMA || '127.0.0.1';
const port = process.env.PORT_OLLAMA || '11434';

// OLLAMA_URL and VRAM_GB may change each time a graphics card is selected from the pool
let OLLAMA_URL = `http://${host}:${port}`;
let VRAM_GB = Number(process.env.OLLAMA_VRAM_GB) || 4;

// Determine the default model assigned to this intelligence agent
const default_model = process.env.DEFAULT_MODEL || 'llama3.2:latest';

// Timeout (in ms) after which an inactive session will be closed
const TIMEOUT = Number(process.env.TIMEOUT) || 999999;

// Retrieve environment variables for context window mode management
const BASIC_SIZE = Number(process.env.BASIC_SIZE) || 32;
const NORMAL2MEDIUM = Number(process.env.NORMAL2MEDIUM) || 48;
const MEDIUM_SIZE = Number(process.env.MEDIUM_SIZE) || 24;
const MEDIUM2ADVANCED = Number(process.env.MEDIUM2ADVANCED) || 128;
const ADVANCED_SIZE = Number(process.env.ADVANCED_SIZE) || 24;

// Determine whether to manage a pool of GPU instances (via LiteLLM) or send requests to a single Ollama instance
const GRAPHICS_POOL = process.env.GRAPHICS_POOL?.toLowerCase().trim() === 'true';

// Maximum number of expired session metadata records kept in memory
const EXPIREDSESSIONARRAYLENGTH = Number(process.env.EXPIRED_SESSION_ARRAY_LENGTH) || 999;


// Extending EventEmitter in Node.js gives this controller the ability to emit and listen for its own events using .emit() and .on()
class IAgentController extends EventEmitter {

    // Working modes:
    // ContextLess -> Without using conversation history; used, for example, for translation applications or rubrics.
    // Normal      -> Using all message conversation history (default mode).
    //                Automatically switches to Medium mode if the conversation grows too large.
    // Basic       -> Using conversation with basic sliding window (only the last user/assistant messages).
    //                Suitable for short conversations with quick interaction.
    // Medium      -> Using conversation with medium algorithm difficulty 
    //                (keeps the most recent messages, prepending a rolling summary of preceding ones).
    //                Eligible for long conversations where older messages are condensed.
    // Advanced    -> Using conversation with advanced algorithm difficulty 
    //                (based on the Medium schema, adding an extra request when generating each summary to extract 
    //                 additional context incorporated into the system prompt).
    //
    // Note: Operating modes are currently used only for the sendMessage method in 'chat' type.


    constructor() {

        // Execute the parent class (EventEmitter) constructor to initialize 
        // all internal event machinery before using `this`.
        super(); 

        // Instance of IAgentService through which MongoDB access is managed
        this.iAgentService = iAgentService;

        // Instance of the Ollama client
        this.ollama = null;

        // Instance of an OpenAI-compatible HTTP client for connecting to a LiteLLM proxy server
        this.litellm = null;
        
        // Default model defined in .env
        this.initialModel = default_model;

        // Centralized Map storing all active session states:
        // sessionId -> {
        //   id, appName, mode, model, modelType, modelSystem,
        //   parameters, history, resum, activity, GROQ, creationDate
        // }
        this.sessions = new Map();

        // Map storing active inactivity timers: sessionId -> Timeout
        this.timers = new Map();

        // Map storing lightweight metadata of expired/closed sessions (capped at EXPIREDSESSIONARRAYLENGTH):
        // sessionId -> { id, appName, creationDate, expirationDate }
        this.expiredSessions = new Map();


        // Bind public methods so `this` retains the class context when passed as route callbacks or event handlers

        // Intelligence Agent methods accessible from external API endpoints
        this.sendMessage = this.sendMessage.bind(this);
        this.initAgent = this.initAgent.bind(this);
        this.createCustomModel = this.createCustomModel.bind(this);
        this.fixModelSystem = this.fixModelSystem.bind(this);
        this.expiredSessionConsult = this.expiredSessionConsult.bind(this);
        this.closureNotify = this.closureNotify.bind(this);
        this.exportHistory = this.exportHistory.bind(this);

        // Intelligence Agent methods accessible from other internal classes
        this.getDashboardStats = this.getDashboardStats.bind(this);
        this.getExpiredSessionInfo = this.getExpiredSessionInfo.bind(this);

        // MongoDB persistence methods accessible from other internal classes
        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
        this.updateConfigEntry = this.updateConfigEntry.bind(this);
        this.selectOneConfigEntry = this.selectOneConfigEntry.bind(this);
        this.selectAllConfigEntry = this.selectAllConfigEntry.bind(this);
        this.selectOneDataEntry = this.selectOneDataEntry.bind(this);
        this.selectAllDataEntry = this.selectAllDataEntry.bind(this);
    }





    // =========================================================================
    // PRIVATE METHODS
    // =========================================================================


    /**
     * Emits the current dashboard statistics to notify subscribed listeners.
     *
     * @private
     * @fires IAgentController#statsUpdated
     * @returns {void}
     */
    #notifyDashboard() {
        this.emit('statsUpdated', this.getDashboardStats());
    }


    /**
     * Sends chat messages via LiteLLM (when GRAPHICS_POOL is enabled) or falls back to Ollama,
     * normalizing the response to the standard `{ message: { role, content } }` format.
     *
     * @private
     * @param {Object} params - Chat configuration (model, messages, options, stream).
     * @returns {Promise<{message: {role: string, content: string}}>}
     */
    async #runChat(params) {

        // Route request through the external LiteLLM proxy when graphics pool is active
        if (GRAPHICS_POOL === true) {

            // Extract Ollama-specific fields ('options') and ignore 'stream' to adapt the payload
            const { model, messages, options = {}, stream, ...parameters } = params;
        
            // Call LiteLLM using the OpenAI-compatible schema (non-streaming)
            const res = await this.litellm.chat.completions.create({
                model,
                messages,
                ...parameters,
                stream: false,
                extra_body: { options } // Pass model options via OpenAI's extra_body
            });

            // Normalize LiteLLM/OpenAI response to match Ollama's output structure
            return {
                message: {
                    role: 'assistant',
                    content: res.choices[0].message.content
                }
            };
        }

        // Fallback: execute directly on the local Ollama instance
        return await this.ollama.chat(params);
    }


    /**
     * Generates text completion via LiteLLM (when GRAPHICS_POOL is enabled) or falls back to Ollama,
     * normalizing the response to the standard `{ response }` format.
     *
     * @private
     * @param {Object} params - Generation configuration (model, system, prompt, options, stream).
     * @returns {Promise<{response: string}>}
     */
    async #runGenerate(params) {

        // Route request through the external LiteLLM proxy when graphics pool is active
        if (GRAPHICS_POOL === true) {

            // Extract Ollama-specific fields and ignore 'stream' to adapt the payload
            const { model, system, prompt, options = {}, stream, ...parameters } = params;
        
            // Convert single prompt/system fields into OpenAI's chat messages array
            const messages = [];
            if (system) messages.push({ role: 'system', content: system });
            messages.push({ role: 'user', content: prompt });

            // Call LiteLLM using the OpenAI-compatible chat schema (non-streaming)
            const res = await this.litellm.chat.completions.create({
                model,
                messages,
                ...parameters,
                stream: false,
                extra_body: { options } // Pass model options via OpenAI's extra_body
            });

            // Normalize LiteLLM/OpenAI response to match Ollama's generate output structure
            return {
                response: res.choices[0].message.content
            };
        }

        // Fallback: execute directly on the local Ollama instance
        return await this.ollama.generate(params);
    }


    /**
     * Clears a session's active timer, removes its full state from memory,
     * and optionally archives lightweight metadata into `this.expiredSessions`.
     *
     * @private
     * @param {string} id - Session identifier.
     * @param {boolean} [markAsExpired=true] - Whether to record the session in expiredSessions.
     * @returns {void}
     */
    #cleanupMemory(id, markAsExpired = true) {

        // Cancel and remove the timer if it exists
        if (this.timers.has(id)) {
            clearTimeout(this.timers.get(id));
            this.timers.delete(id);
        }

        // Retrieve session snapshot before deleting from active Map
        const session = this.sessions.get(id);
        this.sessions.delete(id);

        if (markAsExpired && session && !this.expiredSessions.has(id)) {

            // Evict the oldest expired session record if capacity limit is reached (O(1) via Map iterator)
            if (this.expiredSessions.size >= EXPIREDSESSIONARRAYLENGTH) {
                const oldestId = this.expiredSessions.keys().next().value;
                this.expiredSessions.delete(oldestId);
            }

            this.expiredSessions.set(id, {
                id,
                appName: session.appName || 'unknown',
                creationDate: session.creationDate || '',
                expirationDate: new Date()
            });
        }

        // Synchronize the dashboard state
        this.#notifyDashboard();
    }


    /**
     * Persists a session's conversation log to a local `.txt` file as an audit/fallback backup.
     *
     * @private
     * @param {string} id - Session identifier.
     * @param {boolean} [forceRamFallback=false] - Skip MongoDB read and export directly from RAM.
     * @param {string} [closingReason=''] - Reason why the session was closed.
     * @param {string|null} [dbErrorReason=null] - Database error details if MongoDB failed.
     * @returns {Promise<void>}
     */
    async #saveToTxt(id, forceRamFallback = false, closingReason = '', dbErrorReason = null) {

        try {

            const outputDir = path.join(__dirname, '../../logs');
            await fs.mkdir(outputDir, { recursive: true });

            let sessionDocs = [];

            // Try fetching from MongoDB unless forced to use RAM fallback
            if (!forceRamFallback) {

                try {

                    sessionDocs = (await this.selectAllDataEntry(
                        'all',
                        ['sessionId'],
                        [id],
                        { createdAt: 1 }
                    )) || [];

                } catch (dbError) {

                    dbErrorReason = dbErrorReason || (dbError.cause ? dbError.cause.message : dbError.message);
                    console.warn(`MongoDB read failed for ${id}, falling back to RAM history.`);
                }
            }

            // Use RAM history from the session object if MongoDB returned empty or failed
            const session = this.sessions.get(id);
            const ramBackup = session?.history ? structuredClone(session.history) : [];
            const records = sessionDocs.length > 0 ? sessionDocs : ramBackup;

            // Do not create empty files if there are no records in DB or RAM
            // No crear el fichero solo si NO hay registros, NO hay motivo de cierre Y NO hay error de BD
            if (records.length === 0 && !closingReason?.trim() && !dbErrorReason) return;

            // Wrap records with closure metadata and DB error details if applicable
            const payloadToSave = {
                sessionId: id,
                closedAt: new Date().toISOString(),
                closureReason : closingReason || null,
                source: sessionDocs.length > 0 ? 'mongodb' : 'ram_fallback',
                ...(dbErrorReason && { dbFailureReason: dbErrorReason }),
                messages: records
            };

            const safeFileName = `${String(id).replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
            const filePath = path.join(outputDir, safeFileName);
            const fileContent = JSON.stringify(payloadToSave, null, 2);

            await fs.writeFile(filePath, fileContent, 'utf8');

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            console.error('Error creating <sessionId>.txt file:', realDetail);
        }
    }


    /**
     * Handles session timeout evaluation and graceful closure in MongoDB and RAM.
     *
     * @private
     * @param {string} id - Session identifier.
     * @param {string} [reason='The server session-timeout timer expired'] - Closure reason.
     * @param {number} [attempt=1] - Current retry attempt for MongoDB persistence.
     * @returns {Promise<void>}
     */
    async #executeAction(id, reason = 'The server session-timeout timer expired', attempt = 1) {

        const MAX_RETRIES = 3;
        const session = this.sessions.get(id);

        // If the session no longer exists in memory, nothing to close
        if (!session) return;

        // If the session had recent activity, reset flag to false and schedule a new timeout cycle
        if (session.activity === true) {
            session.activity = false;
            this.timers.delete(id);
            this.#timeoutActivate(id, TIMEOUT);
            this.#notifyDashboard();
            return;
        }

        // Stop the active timer immediately to prevent overlapping triggers
        if (this.timers.has(id)) {
            clearTimeout(this.timers.get(id));
            this.timers.delete(id);
        }

        try {

            // Update the AI_Config entry for the session to mark it as closed/unavailable
            let action = (await this.selectOneConfigEntry('action', ['sessionId'], [id])) || [];
            action.push('closureNotify');

            await this.updateConfigEntry(
                ['enabled', 'finish_date', 'action'],
                [false, new Date(), action],
                ['sessionId'],
                [id]
            );

            // If MongoDB succeeded, export to .txt with closure metadata and clean up RAM
            await this.#saveToTxt(id, false, reason, null);
            this.#cleanupMemory(id);

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            console.error(`[Attempt ${attempt}/${MAX_RETRIES}] Error closing session ${id} in MongoDB:`, realDetail);

            if (attempt < MAX_RETRIES) {

                // Retry after 5 seconds while keeping session data in RAM
                setTimeout(() => {
                    this.#executeAction(id, reason, attempt + 1);
                }, 5000);

            } else {

                // Max retries reached: dump RAM backup + DB error reason to local .txt file and free memory
                console.error(`Max retries reached for ${id}. Saving RAM backup to disk and cleaning memory.`);
                await this.#saveToTxt(id, true, reason, realDetail);
                this.#cleanupMemory(id);
            }
        }
    }


    /**
     * Determines the context window size (`num_ctx`) based on configured GPU VRAM.
     *
     * @private
     * @returns {{ num_ctx: number }}
     */
    #detectOllamaConfig() {
        if (VRAM_GB <= 4) {
            return { num_ctx: 2048 };
        }
        if (VRAM_GB <= 8) {
            return { num_ctx: 4096 };
        }
        return { num_ctx: 16384 };
    }


    /**
     * Activates an inactivity timeout timer for a given session.
     *
     * @private
     * @param {string} id - Session identifier.
     * @param {number} timeMs - Timeout duration in milliseconds.
     * @returns {void}
     */
    #timeoutActivate(id, timeMs) {

        // If a timer already exists for this session, do nothing
        if (this.timers.has(id)) return;

        // Start the session timeout timer
        const timer = setTimeout(() => {
            this.#executeAction(id).catch((err) => {
                console.error(`Unexpected error during timeout execution for session ${id}:`, err);
            });
        }, timeMs);

        // Prevent this timer from blocking Node.js from shutting down cleanly
        timer.unref();

        this.timers.set(id, timer);
        this.#notifyDashboard();
    }


    /**
     * Manually cancels and removes an active session timer.
     *
     * @private
     * @param {string} id - Session identifier.
     * @returns {void}
     */
    #timeoutCancel(id) {
        if (this.timers.has(id)) {
            clearTimeout(this.timers.get(id));
            this.timers.delete(id);
            this.#notifyDashboard();
        }
    }


    /**
     * Builds a sliding-window context with incremental summarization for a chat session.
     * Summarizes older active messages once `MEDIUM_SIZE` is reached, preserving the system prompt
     * and recent messages.
     *
     * @private
     * @param {Object} session - Active session object from `this.sessions`.
     * @param {Function} summarizeFn - Async callback `(messages, previousSummary) => Promise<string>`.
     * @returns {Promise<Array<{role: string, content: string}>>} Formatted message array ready for the LLM.
     */
    async #buildMediumContext(session, summarizeFn) {

        // Separate the initial system prompt (if any) from the conversation messages
        const history = session.history || [];
        const hasSystem = history[0]?.role === 'system';

        const systemMsg = hasSystem ? [history[0]] : [];
        const conversation = hasSystem ? history.slice(1) : [...history];

        // Slice out messages that have already been condensed into a previous summary
        const alreadySummarizedCount = session.resum?.count || 0;
        const activeMessages = conversation.slice(alreadySummarizedCount);

        // Trigger incremental summarization once active messages hit the MEDIUM_SIZE threshold
        if (activeMessages.length >= MEDIUM_SIZE) {

            const keepCount = Math.floor(MEDIUM_SIZE / 2);

            // Split active window: older messages to summarize vs. recent messages to keep raw
            const messagesToSummarize = activeMessages.slice(0, -keepCount);
            const recentMessages = activeMessages.slice(-keepCount);

            const previousSummary = session.resum?.text || '';
            const summaryText = await summarizeFn(messagesToSummarize, previousSummary);

            // Persist updated summary and increment the summarized message counter
            session.resum = {
                text: summaryText,
                count: alreadySummarizedCount + messagesToSummarize.length
            };
            this.#notifyDashboard();

            const summaryMessage = {
                role: 'system',
                content: `<conversation_summary>\n${summaryText}\n</conversation_summary>`
            };

            return [...systemMsg, summaryMessage, ...recentMessages];
        }

        // Below threshold, but a prior summary exists: prepend it to the current active window
        if (session.resum?.text) {

            const summaryMessage = {
                role: 'system',
                content: `<conversation_summary>\n${session.resum.text}\n</conversation_summary>`
            };

            return [...systemMsg, summaryMessage, ...activeMessages];
        }

        // Early conversation state: no prior summary and below threshold
        return [...systemMsg, ...conversation];
    }





    // =========================================================================
    // PUBLIC API METHODS
    // =========================================================================


    /**
     * Initializes a new AI Agent conversation session and stores its state in `this.sessions`.
     */
    async initAgent(req, res) {

        let sessionId = null;
        
        try {

            // Receive the operating mode, application name, provider flag, and optional model
            const { mode, appName, GROQ = false, model = this.initialModel } = req.body;

            // Validate mandatory parameters
            if (!mode) throw new Error('The mode parameter is required');
            if (!appName) throw new Error('The appName parameter is required');

            // Secure UUID generation using the native Node.js crypto module
            const timestamp = Date.now().toString(36); 
            const uuidSecure = crypto.randomUUID();
            sessionId = crypto.randomUUID ? `${timestamp}-${uuidSecure}` : `${timestamp}`;

            // Reject if sessionId somehow collides with an expired session
            if (this.expiredSessions.has(sessionId)) throw new Error('Session has expired');

            // Store the complete initial session state in a single Map entry
            this.sessions.set(sessionId, {
                id: sessionId,
                appName,
                mode,
                model,
                modelType: 'default',
                modelSystem: '',
                parameters: {},
                history: [],
                resum: {
                    text: '',
                    count: 0
                },
                activity: true,
                GROQ,
                creationDate: Date.now()
            });

            // Activate the session inactivity timeout
            this.#timeoutActivate(sessionId, TIMEOUT);
            this.#notifyDashboard();

            // Initialize the non-Groq inference client (LiteLLM pool or local Ollama) if not already created
            if (GROQ === false) {

                if (GRAPHICS_POOL === true) {

                    if (!this.litellm) {

                        const { default: OpenAI } = await import('openai');

                        this.litellm = new OpenAI({
                            baseURL: process.env.LITELLM_URL || 'http://localhost:4000/v1',
                            apiKey: process.env.LITELLM_MASTER_KEY || ''
                        });

                        this.#notifyDashboard();
                    }

                } else {

                    if (!this.ollama) {

                        // Dynamically import the Ollama class from the official Node.js library
                        const { Ollama } = await import('ollama');
                        this.ollama = new Ollama({ host: `${OLLAMA_URL}` });

                        this.#notifyDashboard();
                    }
                }
            }

            // Ensure the active non-Groq inference provider has a valid client instance
            if (!GRAPHICS_POOL && this.ollama == null && !GROQ) {
                throw new Error('An object pointing to Ollama is required');
            } else if (GRAPHICS_POOL && this.litellm == null && !GROQ) {
                throw new Error('An object pointing to LiteLLM is required');
            }

            // Log the conversation initialization event in MongoDB (AI_Config)
            const configEntry = {
                sessionId,
                action: ['initAgent'],
                appName
            };

            try {

                await this.insertConfigEntry(configEntry);

            } catch (error) {

                // Extract underlying cause if available and log without blocking the response
                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error saving the record to AI_Config while creating the conversation in MongoDB:', realDetail);
            }

            // Return the active session ID to the client
            return res.status(200).json({
                success: true,
                sessionId,
                message: 'Agent initialized successfully'
            });

        } catch (error) {

            // Completely wipe any partial session state from memory without marking it as expired
            if (sessionId) this.#cleanupMemory(sessionId, false);

            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in the Intelligence Agent Module: Failed to initialize the agent',
                details: `${realDetail}`
            });
        }
    }


    /**
     * Creates or updates a custom Ollama model and binds it to the active session.
     */
    async createCustomModel(req, res) {

        try {

            // Block dynamic model creation when using the LiteLLM pool
            if (GRAPHICS_POOL === true) {
                throw new Error('Custom model creation is not supported when running in GRAPHICS_POOL (LiteLLM) mode.');
            }

            const { sessionId, modelName, from = '', system = '', parameters = '' } = req.body;

            // Validate mandatory parameters
            if (!sessionId) throw new Error('The sessionId is required');
            if (!modelName) throw new Error('The modelName is required');

            // Check expired sessions first
            if (this.expiredSessions.has(sessionId)) throw new Error('Session has expired');

            // Retrieve active session from Map
            const session = this.sessions.get(sessionId);
            if (!session) {
                throw new Error('Session record not found. Please initialize the agent first.');
            }

            session.activity = true;

            // Fallback to default model if base model (`from`) is not specified
            const fromModel = from === '' ? default_model : from;

            // Create the custom model via Ollama when not using Groq
            if (session.GROQ == false) {

                if (this.ollama == null) throw new Error('An object pointing to ollama is required');

                await this.ollama.create({
                    model: modelName,
                    from: fromModel,
                    system: system,
                    parameters: parameters,
                    stream: false
                });

            } else {
                // TODO: Groq does not support creating custom server-side models
            }

            // Reassign the custom model to the session
            session.model = modelName;
            this.#notifyDashboard();

            // Update conversation configuration in MongoDB
            try {

                let action = (await this.selectOneConfigEntry('action', ['sessionId'], [sessionId])) || [];
                action.push('createCustomModel');
                let update_dates = (await this.selectOneConfigEntry('update_dates', ['sessionId'], [sessionId])) || [];
                update_dates.push(new Date());

                await this.updateConfigEntry(
                    ['modelName', 'from', 'system_prompt', 'parameters', 'action', 'update_dates'],
                    [modelName, from, system, parameters, action, update_dates],
                    ['sessionId'],
                    [sessionId]
                );

            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error modifying the AI_Config registry to add the new model in MongoDB:', realDetail);
            }

            // Respond to the HTTP client
            return res.status(200).json({ 
                success: true, 
                message: 'Model created successfully.'
            });

        } catch (error) {
        
            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module Failed to create the custom model',
                details: `${realDetail}` 
            });
        }
    }


    /**
     * Sets the system prompt and inference parameters for an active session in memory.
     * Interacts only with the controller state, not directly with Ollama.
     */
    async fixModelSystem(req, res) {

        try {

            const { sessionId, system = '', parameters = {} } = req.body;

            // Validate mandatory parameter
            if (!sessionId) throw new Error('The sessionId is required');

            // Check expired sessions first
            if (this.expiredSessions.has(sessionId)) throw new Error('Session has expired');

            // Retrieve active session from Map
            const session = this.sessions.get(sessionId);
            if (!session) {
                throw new Error('Session record not found. Please initialize the agent first.');
            }

            session.activity = true;

            // Set the model type to custom
            session.modelType = 'custom';
            this.#notifyDashboard();

            // Track whether system_prompt or parameters actually changed
            let fixModelChanged = false;

            if (session.modelSystem !== system) {
                session.modelSystem = system;
                fixModelChanged = true;
                this.#notifyDashboard();
            } 

            if (JSON.stringify(session.parameters) !== JSON.stringify(parameters)) {
                session.parameters = parameters;
                fixModelChanged = true;
                this.#notifyDashboard();
            }

            // Persist configuration changes to MongoDB if modifications occurred
            try {

                if (fixModelChanged === true) {

                    let action = (await this.selectOneConfigEntry('action', ['sessionId'], [sessionId])) || [];
                    action.push('fixModelSystem');
                    let update_dates = (await this.selectOneConfigEntry('update_dates', ['sessionId'], [sessionId])) || [];
                    update_dates.push(new Date());

                    await this.updateConfigEntry(
                        ['modelName', 'system_prompt', 'parameters', 'action', 'update_dates'],
                        ['custom', system, parameters, action, update_dates],
                        ['sessionId'],
                        [sessionId]
                    );
                }

            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error modifying the AI_Config registry to add the new model changes in MongoDB:', realDetail);
            }

            // Respond to the HTTP client
            return res.status(200).json({ 
                success: true, 
                message: 'Model fixed successfully.'
            });

        } catch (error) {
                
            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module Failed to fix the model',
                details: `${realDetail}`
            });
        }
    }    


    /**
     * Sends a user message to the AI provider (Ollama, LiteLLM, or Groq),
     * manages context windows according to the session mode, and persists history.
     */
    async sendMessage(req, res) {

        // Track session state to safely resume the inactivity timer in the finally block
        let sessionId = null;
        let isSessionValid = false;

        try {

            const { sessionId: reqSessionId, message, type, promptWrapper, model = '' } = req.body;
            sessionId = reqSessionId;

            // Validate mandatory request fields
            if (!sessionId) throw new Error('The sessionId is required');
            if (!message || message.trim() === '') throw new Error('The message cannot be empty');
            if (!type) throw new Error('The type is required');
            if ((type === 'generate') && (!promptWrapper)) throw new Error('The promptWrapper is required');

            // Reject if session is already expired
            if (this.expiredSessions.has(sessionId)) throw new Error('Session has expired');

            // Retrieve active session from Map
            const session = this.sessions.get(sessionId);
            if (!session) {
                throw new Error('Session record not found. Please initialize the agent first.');
            }

            // Mark session as active and pause the timeout timer while the AI is processing
            session.activity = true;
            isSessionValid = true;

            if (this.timers.has(sessionId)) {
                clearTimeout(this.timers.get(sessionId));
                this.timers.delete(sessionId);
            }

            // Obtain Ollama config early so it is available across all context modes
            const config = this.#detectOllamaConfig();

            // Use the session's assigned model unless overridden for this specific request
            const theModel = model.trim() !== '' ? model : session.model;

            // Inject or update the system prompt as the first history item when using a custom model in chat mode
            const systemPrompt = {
                role: 'system',
                content: session.modelSystem
            };

            if (type === 'chat' && session.modelType === 'custom' && !isDeepStrictEqual(session.history[0], systemPrompt)) {

                if (session.history[0]?.role === 'system') {
                    session.history[0] = systemPrompt;
                } else {
                    session.history.unshift(systemPrompt);
                }
                this.#notifyDashboard();

                const dataEntry = {
                    sessionId,
                    action: type,
                    message: session.modelSystem,
                    role: 'system'
                };

                try {

                    await this.insertDataEntry(dataEntry);
            
                } catch (error) {

                    const realDetail = error.cause ? error.cause.message : error.message;
                    console.error('Error modifying the AI_Data registry to add the system_prompt as first entry in MongoDB:', realDetail);
                }
            }

            // Append user message to in-memory session history
            session.history.push({ role: 'user', content: message });
            this.#notifyDashboard();

            let message2Ollama = [];

            // Build the prompt context depending on the session's working mode
            switch (session.mode) {

                case 'ContextLess':
                    message2Ollama = session.history.slice(-1);
                    break;

                case 'Basic': {

                    const hasSystem = session.history[0]?.role === 'system';

                    // Preserve system prompt if present and keep only the last BASIC_SIZE messages
                    message2Ollama = hasSystem
                        ? [session.history[0], ...session.history.slice(1).slice(-BASIC_SIZE)]
                        : session.history.slice(-BASIC_SIZE);
                    break;
                }

                case 'Medium':

                    message2Ollama = await this.#buildMediumContext(
                        session,
                        async (messagesToSummarize, previousSummary) => {

                            const formatted = messagesToSummarize
                                .map(m => `${m.role.toUpperCase()}: ${m.content}`)
                                .join('\n');

                            const summaryPrompt = previousSummary
                                ? `Previous summary:\n${previousSummary}\n\nUpdate the summary by incorporating these new messages concisely and objectively:\n${formatted}`
                                : `Summarize the following messages concisely and objectively while preserving key facts:\n${formatted}`;

                            const res = await this.#runGenerate({
                                model: theModel,
                                system: 'You are an assistant specialized in summarizing conversations accurately and concisely.',
                                prompt: summaryPrompt,
                                stream: false,
                                options: {
                                    num_ctx: config.num_ctx,
                                    temperature: 0.2
                                }
                            });

                            return res.response;
                        }
                    );
                    break;

                case 'Advanced':
                    // TODO: Obtain message2Ollama from the Advanced summarization + system prompt pipeline
                    break;

                default:
                case 'Normal':

                    message2Ollama = [...session.history];

                    // Automatically upgrade to Medium mode when conversation length exceeds NORMAL2MEDIUM
                    if (session.history.length >= NORMAL2MEDIUM) {
                        session.mode = 'Medium';
                    }
                    break;
            }

            // Persist user message to MongoDB
            const dataEntry = {
                sessionId,
                action: type,
                prompt_wrapper: promptWrapper,
                message,
                role: 'user'
            };

            try {

                await this.insertDataEntry(dataEntry);

            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error(`Error modifying the AI_Data registry to add the user entry in MongoDB (mode: ${session.mode}):`, realDetail);
            }

            let responseOllama = null;
            let textResponse = '';

            // Handle inference via Ollama or LiteLLM when Groq is disabled for this session
            if (!session.GROQ) {

                // Ensure the active client instance is properly initialized
                if (!GRAPHICS_POOL && !this.ollama) throw new Error('Ollama client is not initialized.');
                if (GRAPHICS_POOL && !this.litellm) throw new Error('LiteLLM client is not initialized.');

                // Route execution based on the requested completion type ('chat' vs. 'generate')
                if (type === 'chat') {

                    responseOllama = await this.#runChat({
                        model: theModel,
                        ...session.parameters,
                        messages: message2Ollama,
                        stream: false,
                        options: {
                            num_ctx: config.num_ctx
                        }
                    });

                    textResponse = responseOllama.message.content;

                } else if (type === 'generate') {

                    // Wrap the user message if a prompt template is provided
                    const finalPrompt = promptWrapper?.trim()
                        ? promptWrapper.replace('{{message}}', message)
                        : message;

                    responseOllama = await this.#runGenerate({
                        model: theModel,
                        ...session.parameters,
                        system: session.modelSystem,
                        prompt: finalPrompt,
                        stream: false,
                        options: {
                            num_ctx: config.num_ctx
                        }
                    });

                    textResponse = responseOllama.response.trim();

                } else {
                    throw new Error(`Invalid request type: "${type}". Expected "chat" or "generate".`);
                }
            } else {
                // TODO: Implement Groq inference request for the selected model
            }

            // Guard against external manual closure while inference was running
            if (!this.sessions.has(sessionId)) {
                throw new Error('Session was closed while generating the response.');
            }

            // Append assistant response to full in-memory history
            session.history.push({ role: 'assistant', content: textResponse });
            this.#notifyDashboard();

            // Persist assistant response to MongoDB
            const dataEntryAssistant = {
                sessionId,
                action: type,
                message: textResponse,
                role: 'assistant'
            };

            try {

                await this.insertDataEntry(dataEntryAssistant);

            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error modifying the AI_Data registry to add the AI entry in MongoDB:', realDetail);
            }

            // Respond to the HTTP client
            return res.status(200).json({
                success: true,
                message: 'Message sent successfully',
                history: session.history,
                answer: textResponse
            });

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module Failed to send the message',
                details: `${realDetail}`
            });

        } finally {

            // Resume the inactivity timer once message processing finishes (if session is still active)
            if (isSessionValid && sessionId && this.sessions.has(sessionId)) {
                this.#timeoutActivate(sessionId, TIMEOUT);
            }
        }
    }


    /**
     * Checks whether a given sessionId has expired or is still active.
     */
    async expiredSessionConsult(req, res) {

        try {

            const { sessionId } = req.body;

            // Validate mandatory parameter
            if (!sessionId) throw new Error('The sessionId is required');

            // Return expired status info if found in expiredSessions
            if (this.expiredSessions.has(sessionId)) {
                return res.status(200).json({ 
                    success: true,
                    status: 'expired', 
                    msg: 'A lack of activity has been detected or the administrator has decided to close the session; you must start over.' 
                });
            }

            // Otherwise return active status
            return res.status(200).json({ 
                success: true,
                msg: '',
                status: 'active' 
            });

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module during expired session consultation',
                details: `${realDetail}`
            });
        }
    }


    // Sequential execution queue (Mutex) to process session closures without race conditions
    #queue = Promise.resolve();

    /**
     * Closes one or more active sessions sequentially upon client/user notification.
     */
    async closureNotify(req, res) {

        // Enqueue the closure task so concurrent requests execute sequentially
        const task = this.#queue.then(async () => {

            const { activeSessionIds } = req.body;
            if (!Array.isArray(activeSessionIds)) throw new Error('The Array activeSessionIds is required');

            const failedSessions = [];
            for (const sessionId of activeSessionIds) {

                try {

                    const session = this.sessions.get(sessionId);

                    if (!session) {
                        console.warn(`[closureNotify] Ignoring untracked/unknown session: ${sessionId}`);
                        continue;
                    }

                    session.activity = false;
                    await this.#executeAction(sessionId, 'Closed by the user');

                } catch (err) {

                    this.#cleanupMemory(sessionId);

                    const detail = err.cause ? err.cause.message : err.message;
                    failedSessions.push(`${sessionId} (${detail})`);
                }
            }

            // Throw aggregated error after attempting all closures
            if (failedSessions.length > 0) {
                throw new Error(`Failed to close sessions: ${failedSessions.join(', ')}`);
            }
        });

        // Prevent a failed task from rejecting the shared queue chain
        this.#queue = task.catch(() => {});

        try {
            await task;
            return res.sendStatus(204);

        } catch (error) {
            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module during closure notification process',
                details: `${realDetail}`
            });
        }
    }


    /**
     * Collects and formats current statistics for all active and expired sessions
     * to feed the dashboard view.
     *
     * @returns {Object} Dashboard summary containing general counts, active sessions, and expired sessions.
     */
    getDashboardStats() {

        // Convert active sessions Map values to an array, filtering out any expired IDs, newest first
        const activeSessions = Array.from(this.sessions.values())
            .filter(session => !this.expiredSessions.has(session.id))
            .reverse();

        // Format each active session into a unified dashboard object
        const sessions = activeSessions.map(session => {

            const rawHistory = session.history || [];

            return {
                id: session.id,
                isActive: Boolean(session.activity),
                model: session.model || this.initialModel,
                modelType: session.modelType || 'default',
                systemPrompt: session.modelSystem || null,
                mode: session.mode || 'standard',
                history: rawHistory,
                messageCount: rawHistory.length,
                creationDate: session.creationDate || '',
                expirationDate: '',
                appName: session.appName || 'unknown',
                summary: session.resum || null,
                parameters: session.parameters || {}
            };
        });

        // Format expired sessions metadata, newest first
        const expiredSessions = Array.from(this.expiredSessions.values())
            .reverse()
            .map(exp => ({
                id: exp.id,
                appName: exp.appName || 'unknown',
                creationDate: exp.creationDate || '',
                expirationDate: exp.expirationDate || ''
            }));

        return {
            defaultModel: this.initialModel,
            totalActive: sessions.length,
            totalSessionsInMemory: sessions.length,
            sessions,
            expiredSessions
        };
    }


    /**
     * Retrieves and formats the message history of an expired session from its log file.
     *
     * Sanitizes the session identifier to prevent path traversal attacks, reads the 
     * corresponding `.txt` file from the logs directory, and parses its JSON content.
     * Returns an empty history if the file does not exist (`ENOENT`) or if an error occurs.
     *
     * @async
     * @param {string|number} sessionId - The unique identifier of the expired session.
     * @returns {Promise<{ history: Array<{ role: string, content: string }>, closureReason: string|null, dbErrorReason: string|null }>}
     */
    async getExpiredSessionInfo(sessionId) {

        try {

            // Resolve the target log file path safely to prevent path traversal
            const sessionsDir = path.join(__dirname, '../../logs');
            const safeFileName = `${String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
            const filePath = path.join(sessionsDir, safeFileName);

            // Read and parse the JSON content from the session log file
            const rawContent = await fs.readFile(filePath, 'utf-8');
            const parsedData = JSON.parse(rawContent);

            // Support current format ({ messages: [...] }), alternative ({ records: [...] }), and legacy array ([...])
            const messagesArray = Array.isArray(parsedData)
                ? parsedData
                : (Array.isArray(parsedData?.messages)
                    ? parsedData.messages
                    : (Array.isArray(parsedData?.records) ? parsedData.records : []));

            // Normalize message structure (handles 'message' from MongoDB and 'content' from RAM history)
            const history = messagesArray.map(item => ({
                role: item.role,
                content: item.message ?? item.content ?? ''
            }));

            return {
                history,
                closureReason: parsedData?.closureReason ?? null,
                dbErrorReason: parsedData?.dbFailureReason ?? parsedData?.dbErrorReason ?? null
            };

        } catch (error) {

            // Ignore "file not found" errors (ENOENT) and log unexpected failures
            if (error.code !== 'ENOENT') console.error('Error reading expired session:', error);
            return { history: [], closureReason: null, dbErrorReason: null };
        }
    }


    /**
     * Exports the current conversation history for a given session ID so the client
     * can download it as a `<sessionId>.txt` file.
     */
    async exportHistory(req, res) {

        try {

            const { sessionId } = req.body;

            if (!sessionId) {

                return res.status(400).json({
                    success: false,
                    error: 'Missing parameter',
                    details: 'sessionId is required to export the conversation.'
                });
            }

            // Retrieve history from active session Map
            const session = this.sessions.get(sessionId);
            const history = session?.history || [];

            if (history.length === 0) {

                return res.status(404).json({
                    success: false,
                    error: 'Empty conversation',
                    details: 'There are no messages in this session yet.'
                });
            }

            // Format messages into clean, human-readable text
            const formattedLines = history.map((entry, index) => {

                const role = (entry.role || 'unknown').toUpperCase();
                const content = entry.content || entry.message || '';
                return `[${index + 1}] ${role}:\n${content}\n`;
            });

            const header = `Session ID: ${sessionId}\nExported on: ${new Date().toISOString()}\n${'='.repeat(50)}\n\n`;
            const textContent = header + formattedLines.join('\n');

            return res.json({
                success: true,
                fileName: `${sessionId}.txt`,
                content: textContent
            });

        } catch (error) {
            const realDetail = error.cause ? error.cause.message : error.message;
            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module exporting conversation',
                details: realDetail
            });
        }
    }





    // =========================================================================
    // DATABASE INTERACTION METHODS
    // =========================================================================

    /**
     * Inserts a new conversation data record into the database.
     *
     * @param {Object} dataEntry - Data payload to persist.
     * @returns {Promise<Object>} The newly created data entry.
     * @throws {Error} If the database insertion fails.
     */
    insertDataEntry = async (dataEntry) => {

        try {

            return await this.iAgentService.insertDataEntry(dataEntry);

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during insertDataEntry process: ${realDetail}`);
        }
    };


    /**
     * Inserts a new agent configuration record into the database.
     *
     * @param {Object} configEntry - Configuration payload to persist.
     * @returns {Promise<Object>} The newly created configuration entry.
     * @throws {Error} If the database insertion fails.
     */
    insertConfigEntry = async (configEntry) => {
    
        try {
    
            return await this.iAgentService.insertConfigEntry(configEntry);
    
        } catch (error) {
    
            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during insertConfigEntry process: ${realDetail}`);
        }
    };


    /**
     * Updates existing configuration records matching the specified conditions.
     *
     * @param {Array<string>} [fields=[]] - Field names to update.
     * @param {Array<any>} [values=[]] - New values corresponding to `fields`.
     * @param {Array<string>} [conditionsFields=[]] - Field names for the filter query.
     * @param {Array<any>} [conditionsValues=[]] - Filter values corresponding to `conditionsFields`.
     * @returns {Promise<Object>} Result of the update operation.
     * @throws {Error} If the database update fails.
     */
    updateConfigEntry = async (fields = [], values = [], conditionsFields = [], conditionsValues = []) => {
        
        try {
        
            return await this.iAgentService.updateConfigEntry(fields, values, conditionsFields, conditionsValues);
        
        } catch (error) {
        
            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during updateConfigEntry process: ${realDetail}`);
        }
    };


    /**
     * Retrieves a single configuration record matching the specified conditions.
     *
     * @param {string|Array<string>} field - Projection field(s) to retrieve.
     * @param {Array<string>} [conditionsFields=[]] - Field names for the filter query.
     * @param {Array<any>} [conditionsValues=[]] - Filter values corresponding to `conditionsFields`.
     * @returns {Promise<Object|null>} The matching configuration entry, or null if not found.
     * @throws {Error} If the database query fails.
     */
    selectOneConfigEntry = async (field, conditionsFields = [], conditionsValues = []) => {

        try {

            return await this.iAgentService.selectOneConfigEntry(field, conditionsFields, conditionsValues);

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectOneConfigEntry process: ${realDetail}`);
        }
    };


    /**
     * Retrieves all configuration records matching the specified conditions.
     *
     * @param {string|Array<string>} field - Projection field(s) to retrieve.
     * @param {Array<string>} [conditionsFields=[]] - Field names for the filter query.
     * @param {Array<any>} [conditionsValues=[]] - Filter values corresponding to `conditionsFields`.
     * @param {Object} [sort={}] - MongoDB-style sort criteria.
     * @returns {Promise<Array<Object>>} List of matching configuration entries.
     * @throws {Error} If the database query fails.
     */
    selectAllConfigEntry = async (field, conditionsFields = [], conditionsValues = [], sort = {}) => {

        try {

            return await this.iAgentService.selectAllConfigEntry(field, conditionsFields, conditionsValues, sort);

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectAllConfigEntry process: ${realDetail}`);
        }
    };


    /**
     * Retrieves a single conversation data record matching the specified conditions.
     *
     * @param {string|Array<string>} field - Projection field(s) to retrieve.
     * @param {Array<string>} [conditionsFields=[]] - Field names for the filter query.
     * @param {Array<any>} [conditionsValues=[]] - Filter values corresponding to `conditionsFields`.
     * @returns {Promise<Object|null>} The matching data entry, or null if not found.
     * @throws {Error} If the database query fails.
     */
    selectOneDataEntry = async (field, conditionsFields = [], conditionsValues = []) => {

        try {

            return await this.iAgentService.selectOneDataEntry(field, conditionsFields, conditionsValues);

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectOneDataEntry process: ${realDetail}`);
        }
    };


    /**
     * Retrieves all conversation data records matching the specified conditions.
     *
     * @param {string|Array<string>} field - Projection field(s) to retrieve.
     * @param {Array<string>} [conditionsFields=[]] - Field names for the filter query.
     * @param {Array<any>} [conditionsValues=[]] - Filter values corresponding to `conditionsFields`.
     * @param {Object} [sort={}] - MongoDB-style sort criteria.
     * @returns {Promise<Array<Object>>} List of matching data entries.
     * @throws {Error} If the database query fails.
     */
    selectAllDataEntry = async (field, conditionsFields = [], conditionsValues = [], sort = {}) => {

        try {

            return await this.iAgentService.selectAllDataEntry(field, conditionsFields, conditionsValues, sort);

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectAllDataEntry process: ${realDetail}`);
        }
    };
}

module.exports = new IAgentController();