// Imports the EventEmitter class, the core of event-driven programming in Node.js
const EventEmitter = require('events');

// Native Node.js utility for comparing primitive values ​​and objects deeply
const { isDeepStrictEqual } = require('node:util');

// Imports the native Node.js `crypto` module, which provides built-in cryptographic 
// functions without the need to install external packages
const crypto = require('crypto');

// Access to the file system
const fs = require('fs/promises');
const path = require('path');

// We create the service object
const iAgentService = require('../services/iAgentService');

// Obtaining the IP and port data where Ollama is running
const host = process.env.HOST_OLLAMA || '127.0.0.1';
const port = process.env.PORT_OLLAMA || '11434';

// OLLAMA_URL and VRAM_GB may change each time a graphics card is selected from the pull
let OLLAMA_URL = `http://${host}:${port}`;
let VRAM_GB = Number(process.env.OLLAMA_VRAM_GB) || 4;

// Determining the default model assigned to this intelligence agent
const default_model = process.env.DEFAULT_MODEL || 'llama3.2:latest';

// TimeOut after which the session will be closed if it has not already been closed
const TIMEOUT = Number(process.env.TIMEOUT) || 999999;

// Obtenemos las variables del entorno de variables para la gestion de los modos
const BASIC_SIZE = Number(process.env.BASIC_SIZE) || 32;
const NORMAL2MEDIUM = Number(process.env.NORMAL2MEDIUM) || 48
const MEDIUM_SIZE = Number(process.env.MEDIUM_SIZE) || 24
const MEDIUM2ADVANCED = Number(process.env.MEDIUM2ADVANCED) || 128
const ADVANCED_SIZE = Number(process.env.ADVANCED_SIZE) || 24

// Determine whether to manage a pool of GPU instances or send requests to a single Ollama instance
const GRAPHICS_POOL = process.env.GRAPHICS_POOL?.toLowerCase().trim() === 'true';

// Size of the array that internally stores expired sessions
const EXPIREDSESSIONARRAYLENGTH = Number(process.env.EXPIRED_SESSION_ARRAY_LENGTH) || 999;


// Extending EventEmitter in Node.js gives this controller the ability to emit and listen for its own events using .emit() and .on()
class IAgentController extends EventEmitter {

    // Working modes...
    // ContextLess -> Without using conversation history used, for example, for translation applications or rubrics
    // Normal -> Using all message conversation history (default one)
    //           Option to switch to Medium mode if the conversation grows too large
    // Basic -> Using conversation with basic algorithm difficulty ( Only the last user/assintant messages)
    //           Suitable for short conversations with quick interaction
    // Medium -> Using conversation with medium algorithm difficulty 
    //           (Only up to the most recent messages, with each one providing a summary of the preceding ones)
    //           Eligible for long conversations where a summary is applied to the older messages
    // Advanced -> Using conversation with advanced algorithm difficulty 
    //           (Based on the Medium schema, but adding an extra request when generating each summary to return additional summary information 
    //            that is then incorporated into the system prompt)
    //
    // The specified operating mode is now used only for the sendMessage method in chat mode


    constructor() {

        // Executes the parent class (EventEmitter) constructor to initialize 
        // all of its internal event machinery before using `this`.
        super(); 

        // Object of the IAgentService class through which access to the database is managed
        this.iAgentService = iAgentService;

        // Object that stores an instance of the Ollama client
        this.ollama = null;

        // Instance of an HTTP client for connecting to a LiteLLM proxy server
        this.litellm = null;
        
        // The default model is defined in .env and passed to the constructor
        this.initialModel=default_model;

        // Model to be used for that session, Each session has a default model assigned to it
        // being able to change it in a specific call to the AI
        this.model = {}

        // Model to be used for that session
        // The model type can be 'default' or 'custom'; 'default' means there is no system prompt
        // "Custom" means that the model comes personalized
        this.modelType = {}

        // Model to be used for that session,
        // If it's 'custom', the system prompt would go here
        this.modelSystem ={}

        // Parameters to be used for that session,
        // Object containing the parameters of a model
        this.parameters={}

        // Access the message history of a conversation to pass it on to the AI
        this.history = {};

        // The mode is stored for each of the conversation IDs.
        this.mode = {};

        // The list of summaries for each of the conversations is stored
        this.resum = {};

        // Tracks whether a given conversation is currently active
        // A timer is triggered every timeOut msec that deactivates the activity status of a conversation
        this.activity = {};

        // Class property to store active timers
        this.timers = new Map();

        // Expired Sessions array, limited to EXPIRED_SESSION_ARRAY_LENGTH
        this.expiredSessions = []

        // Indicates whether GROQ should be used for a session; must be set to true or false
        this.GROQ = {};

        // Stores the date and time when each conversation was created
        this.creationDate = {}

        // Stores the date and time when each conversation was expired
        this.expirationDate = {}

        // Stores the application name for each conversation
        this.appName = {}


        // Ensure that the 'this' keyword retains its context (referring to the current class)
        // when those functions are executed as callbacks or event handlers.

        // Methods specific to the Intelligence agent accessible from endpoints from external applications
        this.sendMessage = this.sendMessage.bind(this);
        this.initAgent = this.initAgent.bind(this);
        this.createCustomModel = this.createCustomModel.bind(this);
        this.fixModelSystem = this.fixModelSystem.bind(this);
        this.expiredSessionConsult = this.expiredSessionConsult.bind(this);
        this.closureNotify = this.closureNotify.bind(this);


        // Methods specific to the Intelligence agent, accessible from other classes within the same Intelligence Agent REST API project
        this.getDashboardStats = this.getDashboardStats.bind(this);
        this.getExpiredSessionInfo = this.getExpiredSessionInfo.bind(this);


        // Methods related to accessing the MongoDB database, accessible from other classes within the same Intelligence Agent REST API project
        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
        this.updateConfigEntry = this.updateConfigEntry.bind(this);
        this.selectOneConfigEntry = this.selectOneConfigEntry.bind(this);
        this.selectAllConfigEntry = this.selectAllConfigEntry.bind(this);
        this.selectOneDataEntry = this.selectOneDataEntry.bind(this);
        this.selectAllDataEntry = this.selectAllDataEntry.bind(this);
    }





    // PRIVATE METHODS...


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


    // Code to execute when the timer expires
    // If enough time has passed, the session will expire
    async #executeAction(id, reason = 'The server session-timeout timer expired') {

        // If the session is active, we set it to false and create a new timer
        if (this.activity[id] === true) {
            this.activity[id] = false;
            this.timers.delete(id);
            this.#timeoutActivate(id, TIMEOUT);
            this.#notifyDashboard();
        } else {

            // If it was false, it means we should close the session
            clearTimeout(this.timers.get(id));
            this.timers.delete(id);

            // We remove all information about that conversation from memory
            delete this.model[id];
            delete this.modelType[id];
            delete this.modelSystem[id];
            delete this.parameters[id];
            delete this.history[id];
            delete this.mode[id];
            delete this.resum[id];
            delete this.activity[id];
            delete this.GROQ[id];

            // We store the session within the array of expired sessions
            if (this.expiredSessions.length >= EXPIREDSESSIONARRAYLENGTH) {

                const oldestId = this.expiredSessions.shift();
                delete this.creationDate[oldestId];
                delete this.expirationDate[oldestId];
                if (this.appName) delete this.appName[oldestId];
            }

            this.expirationDate[id] = new Date();
            this.expiredSessions.push(id);
            this.#notifyDashboard();

            // Modify the AI_Config entry for the session to indicate that it is unavailable
            // Store the task that closed the session
            // Store the date on which the session was closed
            try {

                
                let action = (await this.selectOneConfigEntry('action', ['sessionId'], [id])) || [];
                action.push('closureNotify');

                await this.updateConfigEntry(['enabled', 'finish_date' ,'action'],
                                              [false, new Date(),  action], ['sessionId'], [id]);
            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error modifying the AI_Config entry to close the session in MongoDB : ', realDetail);
            }

            // We save the data associated with this conversation in a text file that can be transferred to cloud storage
            try {

                const outputDir = path.join(__dirname, '../../logs');
                await fs.mkdir(outputDir, { recursive: true });

                // If it returns null or undefined, we force it to be an empty array []
                const sessionDocs = (await this.selectAllDataEntry(
                    'all', 
                    ['sessionId'], 
                    [id], 
                    { createdAt: 1 }
                )) || [];

                // Optional: If you do not want to create empty files when there are no records, stop execution here
                if (sessionDocs.length === 0) {
                    console.log(`No documents found for session: ${id}. Skipping file creation.`);
                    return; 
                }

                const safeFileName = `${String(id).replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
                const filePath = path.join(outputDir, safeFileName);
                const fileContent = JSON.stringify(sessionDocs, null, 2);

                await fs.writeFile(filePath, fileContent, 'utf8');
                console.log(`File created : ${safeFileName} (${sessionDocs.length} documents).`);

                // Delete from MongoDB only the documents that have just been saved
                // This is intended for cases where the database is stored in a free repository with storage limitations.
                // It should also send the generated files to my Dropbox, mega.nz, or another similar service.
                // For now, it remains commented out.
                // if (sessionDocs.length > 0) {
                //     const docIds = sessionDocs.map(doc => doc._id);
                //     const deleteResult = await IAgentDataModel.deleteMany({ _id: { $in: docIds } });
                //     console.log(`Deleted ${deleteResult.deletedCount} documents from AI_Data for session ${id}.`);
                // }

                const closingMessage = reason;
                console.log("Session closed : " + closingMessage + " ( " + id + " )")

            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error creating <sessionId>.txt file from MongoDB:', realDetail);
            }
        }
    }


    // Provides the variable num_ctx for fine-tuning the memory module (depends on the specified VRAM)
    #detectOllamaConfig() {
        if (VRAM_GB <= 4) {
            return { num_ctx: 2048 };
        }
        if (VRAM_GB <= 8) {
            return { num_ctx: 4096 };
        }
        return { num_ctx: 16384 };
    }


    // This function activates a timeout for a session
    #timeoutActivate(id, timeMs) {

        // If they already have it, we do nothing
        if (this.timers.has(id)) return;

        // We start the timer
        this.timers.set(id, setTimeout(() => {
            this.#executeAction(id);
        }, timeMs));

        this.#notifyDashboard();

        // Prevents this timer from blocking the Node.js server from shutting down cleanly
        this.timers.get(id).unref(); 
    }


    // Function to manually cancel the timer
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
    * @param {string} sessionId - Unique identifier for the conversation session.
    * @param {Function} summarizeFn - Async callback `(messages, previousSummary) => Promise<string>`.
    * @returns {Promise<Array<{role: string, content: string}>>} Formatted message array ready for the LLM.
    */
    async #buildMediumContext(sessionId, summarizeFn) {

        // Separate the initial system prompt (if any) from the conversation messages
        const history = this.history[sessionId] || [];
        const hasSystem = history[0]?.role === 'system';

        const systemMsg = hasSystem ? [history[0]] : [];
        const conversation = hasSystem ? history.slice(1) : [...history];

        // Slice out messages that have already been condensed into a previous summary
        const alreadySummarizedCount = this.resum[sessionId]?.count || 0;
        const activeMessages = conversation.slice(alreadySummarizedCount);

        // Trigger incremental summarization once active messages hit the MEDIUM_SIZE threshold
        if (activeMessages.length >= MEDIUM_SIZE) {

            const keepCount = Math.floor(MEDIUM_SIZE / 2);

            // Split active window: older messages to summarize vs. recent messages to keep raw
            const messagesToSummarize = activeMessages.slice(0, -keepCount);
            const recentMessages = activeMessages.slice(-keepCount);

            const previousSummary = this.resum[sessionId]?.text || '';
            const summaryText = await summarizeFn(messagesToSummarize, previousSummary);

            // Persist updated summary and increment the summarized message counter
            this.resum[sessionId] = {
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
        if (this.resum[sessionId]?.text) {

            const summaryMessage = {
                role: 'system',
                content: `<conversation_summary>\n${this.resum[sessionId].text}\n</conversation_summary>`
            };

            return [...systemMsg, summaryMessage, ...activeMessages];
        }

        // Early conversation state: no prior summary and below threshold
        return [...systemMsg, ...conversation];
    }











    // PUBLIC API METHODS...

    // Method that initializes the AI ​​Agent for a conversation
    async initAgent (req, res) {
        
        try {

            // Defines the AI's operating mode for that specific conversation.
            // Receive the conversation identifier and mode
            const { mode, appName, GROQ = false, model = this.initialModel } = req.body;

            // the mode parameter is mandatory
            if (!mode) throw new Error("The mode parameter is required");

            // the appName parameter is mandatory
            if (!appName) throw new Error("The appName parameter is required");

            // Secure UUID generation using the native Node.js module
            const timestamp = Date.now().toString(36); 
            const uuidSecure = crypto.randomUUID();
            
            const serverSessionId = crypto.randomUUID ? `${timestamp}-${uuidSecure}` 
                : `${timestamp}`;

            const sessionId = serverSessionId;

            // If the sessionId is in the list of expired sessions, we do not allow it to continue
            if (this.expiredSessions.includes(sessionId)) throw new Error("Session has expired");

            // We set the creation date and the application associated with that sessionId
            this.creationDate[sessionId] = Date.now();
            this.appName[sessionId] = appName;

            // We indicate that there is activity in that conversation
            this.activity[sessionId] = true;

            // We set a timeout for that conversation to check where the session is over
            this.#timeoutActivate(sessionId, TIMEOUT);

            // The mode is added to the array of modes for the class corresponding to the conversation ID.
            this.mode[sessionId] = mode;

            // A summary object is created for that sessionId
            // text is the generated summary text
            // count is the number of conversation entries that the summary replaces
            this.resum[sessionId] = {
                text : '',
                count : 0
            }

            // The model is added to the array of models for the class corresponding to the conversation ID.
            this.model[sessionId] = model;

            // Initial value for the model type
            this.modelType[sessionId] = 'default';

            // Initial value for the model system text
            this.modelSystem[sessionId] = '';

            // Initial value for the model parameters
            this.parameters[sessionId] = {}

            // By default, GROQ is not used
            this.GROQ[sessionId] = GROQ;

            this.#notifyDashboard();

            // If we are not going to use GROQ, we will rely on LiteLLM (pool) or Ollama
            // Obtaining the objects so that we can work with them
            if (GROQ === false) {

                // Relying on LiteLLM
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

                    // Relying on Ollama
                    if (!this.ollama) {

                        // Initialize and connect an Ollama client
                        // Dynamically import the Ollama class from the official Node.js library.
                        const { Ollama } = await import('ollama');

                        // Creates a new instance of the Ollama client and stores it in a property of the current class (this.ollama)
                        this.ollama = new Ollama({ host: `${OLLAMA_URL}` });

                        this.#notifyDashboard();
                    }
                }
            }

            // Ensure the active non-Groq inference provider has a valid client instance
            if (!GRAPHICS_POOL && this.ollama == null && !GROQ) throw new Error('An object pointing to Ollama is required');
            else if (GRAPHICS_POOL && this.litellm == null && !GROQ) throw new Error('An object pointing to LiteLLM is required');
            else {
                // Log the conversation initialization event in AI_Config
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
            }

        } catch (error) {

            // If a message is generated, we send the data along with a 500 error code, including the error and details.
            // We also set success to false. Since it is a 500 error, response.ok will be false.
            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in the Intelligence Agent Module Failed to initialize the agent',
                details: `${realDetail}`
            });
        }
    }


    // Function that creates or updates a custom model
    async createCustomModel(req, res) {

        try {

            // We block the dynamic creation of models if we are using the LiteLLM pool
            if (GRAPHICS_POOL === true) throw new Error('Custom model creation is not supported when running in GRAPHICS_POOL (LiteLLM) mode.');

            const { sessionId, modelName, from='', system='', parameters='' } = req.body;

            // sessionId and modelName are mandatory
            // the modelName, because we want to create a custom model based on an existing one
            if (!sessionId) throw new Error('The sessionId is required');
            if (!modelName) throw new Error('The modelName is required');

            // We check if sessionId exist then indicate the session has activity otherwise we throw an error
            if (sessionId in this.activity) this.activity[sessionId] = true;
            else throw new Error("Session activity record not found. Please initialize the agent first.");

            // If the sessionId is in the list of expired sessions, we do not allow it to continue
            if (this.expiredSessions.includes(sessionId)) throw new Error("Session has expired");

            // If the model is not specified, the default model is used
            let fromModel = from === '' ? default_model : from;


            // If the session has not been set up to use GROQ
            if (this.GROQ[sessionId] == false) {

                // Ollama doesnt exits
                if (this.ollama == null) throw new Error('An object pointing to ollama is required');

                // We make the request to create the custom model
                const response = await this.ollama.create({
                    model: modelName,
                    from: fromModel,
                    system: system,
                    parameters: parameters,
                    stream: false
                });

            } else {








                // This is where GROQ would come in; I’m not sure what can be done to create a new model based on a GROQ model.
                // I don’t think anything can be done.







            }

            // Updates or reassigns the model to the session
            this.model[sessionId] = modelName;
            this.#notifyDashboard();

            // The conversation configuration in the database is updated to incorporate the new model
            try {

                let action = (await this.selectOneConfigEntry('action', ['sessionId'], [sessionId])) || [];
                action.push('createCustomModel');
                let update_dates = (await this.selectOneConfigEntry('update_dates', ['sessionId'], [sessionId])) || [];
                update_dates.push(new Date())

                await this.updateConfigEntry(['modelName','from' , 'system_prompt', 'parameters', 'action', 'update_dates'],
                                              [modelName, from, system, parameters,  action, update_dates], ['sessionId'], [sessionId]);
            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error modifying the AI_Config registry to add the new model in MongoDB : ', realDetail);
            }

            // Respond to the HTTP client to close the request
            return res.status(200).json({ 
                success: true, 
                message: `Model created successfully.`
            });

        } catch (error) {
        
            // If a message is generated, we send the data along with a 500 error code, including the error and details.
            // We also set success to false. Since it is a 500 error, response.ok will be false.
            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module Failed to create the custom model',
                details: `${realDetail}` 
            });
        }
    }

    
    // Function that sets the system propmpt and parameters of the model
    // Interacts only with the class itself, not with Ollama
    async fixModelSystem(req, res) {

        try {

            const { sessionId, system='', parameters={} } = req.body;

            // sessionId is mandatory
            if (!sessionId) throw new Error('The sessionId is required');

            // We check if sessionId exist then indicate the session has activity otherwise we throw an error
            if (sessionId in this.activity) this.activity[sessionId] = true;
            else throw new Error("Session activity record not found. Please initialize the agent first.");

            // If the sessionId is in the list of expired sessions, we do not allow it to continue
            if (this.expiredSessions.includes(sessionId)) throw new Error("Session has expired");

            // Set the model type to custom
            this.modelType[sessionId]='custom';
            this.#notifyDashboard();

            
            // We only record the change if there has been a modification to the system_prompt or the parameters.
            let fixModelChanged = false;

            // Adding the model system prompt
            if (this.modelSystem[sessionId] !== system) {
                this.modelSystem[sessionId] = system;
                fixModelChanged = true;
                this.#notifyDashboard();
            } 

            // Set the model parameters
            if (JSON.stringify(this.parameters[sessionId]) !== JSON.stringify(parameters)) {
                this.parameters[sessionId] = parameters;
                fixModelChanged = true;
                this.#notifyDashboard();
            }

            // The conversation configuration in the database is updated to incorporate the new model changes
            try {

                // We only record the change if there has been a modification to the system_prompt or the parameters.
                if (fixModelChanged === true) {

                    let action = (await this.selectOneConfigEntry('action', ['sessionId'], [sessionId])) || [];
                    action.push('fixModelSystem');
                    let update_dates = (await this.selectOneConfigEntry('update_dates', ['sessionId'], [sessionId])) || [];
                    update_dates.push(new Date())

                    await this.updateConfigEntry(['modelName', 'system_prompt', 'parameters', 'action', 'update_dates'],
                                                  ['custom', system, parameters,  action, update_dates], ['sessionId'], [sessionId]);
                }
            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error modifying the AI_Config registry to add the new model changes in MongoDB : ', realDetail);
            }

            // Respond to the HTTP client to close the request
            return res.status(200).json({ 
                success: true, 
                message: `Model fixed successfully.`
            });

        } catch (error) {
                
            // If a message is generated, we send the data along with a 500 error code, including the error and details.
            // We also set success to false. Since it is a 500 error, response.ok will be false.
            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module Failed to fix the model',
                details: `${realDetail}`
            });

        }
    }    


    // Method that sends a message to the AI
    async sendMessage(req, res) {

        try {

            // We retrieve the conversation to which the message belongs
            const { sessionId, message, type, promptWrapper, model = '' } = req.body;

            // sessionId, message, type (chat or generate) are mandatory
            // promptWrapper is mandatory if the type is generate
            if (!sessionId) throw new Error('The sessionId is required');
            if (!message || message.trim() === '') throw new Error('The message cannot be empty');
            if (!type) throw new Error('The type is required');
            if ((type === 'generate') && (!promptWrapper)) throw new Error('The promptWrapper is required');

            // We check if sessionId exist then indicate the session has activity otherwise we throw an error
            if (sessionId in this.activity) this.activity[sessionId] = true;
            else throw new Error('Session activity record not found. Please initialize the agent first.');

            // If the sessionId is in the list of expired sessions, we do not allow it to continue
            if (this.expiredSessions.includes(sessionId)) throw new Error('Session has expired');

            // Ensure history array is always initialized before any array operations (unshift/push)
            if (!this.history[sessionId]) { 
                this.history[sessionId] = [];
                this.#notifyDashboard();
            }

            // Obtain Ollama config early so it is available across all context modes (including 'Medium')
            const config = this.#detectOllamaConfig();

            // Storing the model to be used for sending this message, by default the model assigned to the conversation
            let theModel = this.model[sessionId];

            // If the function has been called with a model specified, that model will be used but only for sending this message
            if (model.trim() !== '') theModel = model;

            // If the operating mode is 'custom', the system prompt is injected.
            const systemPrompt = {
                role: 'system',
                content: this.modelSystem[sessionId]
            };

            // We add the systemPrompt as the first message if the model type is custom and we are chatting
            if (type === 'chat' && this.modelType[sessionId] === 'custom' && !isDeepStrictEqual(this.history[sessionId][0], systemPrompt)) {

                // If a system already existed at position 0, we overwrite it; otherwise, we insert it at the beginning
                if (this.history[sessionId][0]?.role === 'system') this.history[sessionId][0] = systemPrompt;
                else this.history[sessionId].unshift(systemPrompt);
                this.#notifyDashboard();

                const dataEntry = {
                    sessionId,
                    action: type,
                    message: systemPrompt,
                    role: 'system'
                };

                try {
                    await this.insertDataEntry(dataEntry);
                } catch (error) {
                    const realDetail = error.cause ? error.cause.message : error.message;
                    console.error('Error modifying the AI_Data registry to add the system_prompt as first entry in MongoDB : ', realDetail);
                }
            }

            // Append user message to in-memory history
            this.history[sessionId].push({ role: 'user', content: message });
            this.#notifyDashboard();

            let message2Ollama = [];

            // Builds the prompt context depending on the working mode
            switch (this.mode[sessionId]) {

                case 'ContextLess':
                    message2Ollama = this.history[sessionId].slice(-1);
                    break;

                case 'Basic': {
                    // Check if the first message in history is a system prompt
                    const hasSystem = this.history[sessionId][0]?.role === 'system';

                    // If system exists, keep it first and append up to the last BASIC_SIZE messages (or all if fewer)
                    message2Ollama = hasSystem
                        ? [this.history[sessionId][0], ...this.history[sessionId].slice(1).slice(-BASIC_SIZE)]
                        : this.history[sessionId].slice(-BASIC_SIZE);
                    break;
                }

                case 'Medium':
                    message2Ollama = await this.#buildMediumContext(
                        sessionId,
                        async (messagesToSummarize, previousSummary) => {

                            const formatted = messagesToSummarize
                                .map(m => `${m.role.toUpperCase()}: ${m.content}`)
                                .join('\n');

                            const summaryPrompt = previousSummary
                                ? `Resumen previo:\n${previousSummary}\n\nActualiza el resumen incorporando estos nuevos mensajes de forma breve y objetiva:\n${formatted}`
                                : `Resume de forma breve y objetiva los siguientes mensajes manteniendo los datos importantes:\n${formatted}`;

                            const res = await this.#runGenerate({
                                model: theModel,
                                system: 'Eres un asistente especializado en resumir conversaciones de forma precisa y concisa.',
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







                    // Here, message2Ollama should be obtained from the process that will be designed
                    break;







                default:
                case 'Normal':
                    message2Ollama = [...this.history[sessionId]];

                    // If we exceed the maximum length for Normal mode, we switch to Medium mode
                    if (this.history[sessionId].length >= NORMAL2MEDIUM) this.mode[sessionId] = 'Medium';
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
                console.error(`Error modifying the AI_Data registry to add the user entry in MongoDB (mode: ${this.mode[sessionId]}) : `, realDetail);
            }

            // Saving the response from the request to Ollama, whether via the chat method or the generate method
            let responseOllama = null;
            let textResponse = '';

           // Validate active local/proxy client when this session is not using Groq
           // Handle inference via Ollama or LiteLLM when Groq is disabled for this session
            if (!this.GROQ[sessionId]) {

                // Ensure the active client instance is properly initialized
                if (!GRAPHICS_POOL && !this.ollama) throw new Error('Ollama client is not initialized.');
                if (GRAPHICS_POOL && !this.litellm) throw new Error('LiteLLM client is not initialized.');

                // Route execution based on the requested completion mode ('chat' vs. 'generate')
                if (type === 'chat') {

                    responseOllama = await this.#runChat({
                        model: theModel,
                        ...this.parameters[sessionId],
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
                        ...this.parameters[sessionId],
                        system: this.modelSystem[sessionId],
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


            // this.history maintains the entire history, regardless of the mode used to send messages to the AI
            this.history[sessionId].push({ role: 'assistant', content: textResponse });
            this.#notifyDashboard();

            // Store assistant response in DB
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
                console.error('Error modifying the AI_Data registry to add the AI entry in MongoDB : ', realDetail);
            }

            // Respond to the HTTP client to close the request
            return res.status(200).json({
                success: true,
                message: 'Message sent successfully',
                history: this.history[sessionId],
                answer: textResponse
            });

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module Failed to send the message',
                details: `${realDetail}`
            });
        }
    }


    // Function that consults the expired session
    async expiredSessionConsult(req, res) {

        try {

            const { sessionId } = req.body;

            // sessionId is mandatory
            if (!sessionId) throw new Error('The sessionId is required')

            // If the sessionId is in the list of expired sessions, we return the message to show, it is not an error message 
            // it is a info message with status 'expired'
            if (this.expiredSessions.includes(sessionId)) {
                return res.status(200).json({ 
                    success: true,
                    status: 'expired', 
                    msg: "A lack of activity has been detected or the administrator has decided to close the session; you must start over." 
                });
            }

            // If it is not expired we return the status active
            return res.status(200).json({ 
                success: true,
                msg : '',
                status: 'active' 
            });

        } catch (error) {

            // If a message is generated, we send the data along with a 500 error code, including the error and details.
            // We also set success to false. Since it is a 500 error, response.ok will be false.
            const realDetail = error.cause ? error.cause.message : error.message;

            return res.status(500).json({
                success: false,
                error: 'Error in Intelligence Agent Module during expired session consultation',
                details: `${realDetail}`
            });
        }
    }


    // This method implements a sequential execution queue (Mutex) to process session closures 
    // in an orderly manner and without race conditions.

    // Private property that acts as a pointer to the last job in the queue.
    #queue = Promise.resolve();

    async closureNotify(req, res) {

        console.log('🚨 closureNotify recibido con IDs:', req.body.activeSessionIds);

        // If requests arrive simultaneously, they are not executed in parallel; each one waits for the previous one to finish.
        const task = this.#queue.then(async () => {

            const { activeSessionIds } = req.body;

            if (!Array.isArray(activeSessionIds)) {
                throw new Error('The Array activeSessionIds is required');
            }

            const failedSessions = [];
            for (const sessionId of activeSessionIds) {
                try {
                    this.activity[sessionId] = false;
                    this.#notifyDashboard();
                    await this.#executeAction(sessionId, 'Closed by the user');
                } catch (err) {
                    const detail = err.cause ? err.cause.message : err.message;
                    failedSessions.push(`${sessionId} (${detail})`);
                }
            }

            // If any failure occurred, we throw the error now that attempts have been made to close everything
            if (failedSessions.length > 0) {
                throw new Error(`Failed to close sessions: ${failedSessions.join(', ')}`);
            }
        });

        // Update the queue to point to this new task, but include an empty .catch(() => {}). 
        // This is vital: if this request fails, the global queue will not end up in a "rejected" state, 
        // allowing subsequent requests in the queue to continue executing normally.
        this.#queue = task.catch(() => {});

        try {
            
            // Wait for its specific task in the queue to finish.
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

        // Get all active session IDs and reverse the order so the newest ones appear first
        const sessionIds = Object.keys(this.model).reverse(); 

        // Transform each session ID into a unified session object with all its metadata
        const sessions = sessionIds.map(id => {

            // Safely retrieve the message array for this session, defaulting to empty if none exists
            const rawHistory = this.history[id] || [];

            // FIRST RETURN (Inner): Returns a single formatted session object for the `sessions` array
            return {
                id,
                isActive: Boolean(this.activity[id]),               // Convert truthy/falsy activity state to a strict boolean
                model: this.model[id] || this.initialModel,         // Use session-specific model or fallback to the default one
                modelType: this.modelType[id] || 'default',         // Model category (e.g., 'chat', 'vision') or 'default'
                systemPrompt: this.modelSystem[id] || null,         // Custom system instructions, if configured
                mode: this.mode[id] || 'standard',                  // Execution mode or 'standard'
                history: rawHistory,                                // Full conversation array
                messageCount: rawHistory.length,                    // Total number of messages in this session
                creationDate: this.creationDate?.[id] || '',        // Creation timestamp (optional chaining avoids errors if undefined)
                expirationDate: this.expirationDate?.[id] || '',    // Expiration timestamp
                appName: this.appName?.[id] || 'unknown',           // Name of the client app using this session
                summary: this.resum?.[id] || null,                  // Conversation summary, if generated
                parameters: this.parameters?.[id] || {}             // Custom model parameters (e.g., temperature, max tokens)
            };
        });

        // SECOND RETURN (Outer): Returns the final payload for the entire getDashboardStats() method
        return {
            defaultModel: this.initialModel,
            totalActive: sessions.length,
            totalSessionsInMemory: sessions.length,
            sessions,
            expiredSessions: [...this.expiredSessions].reverse().map(id => ({
                id,
                appName: this.appName?.[id] || 'unknown',
                creationDate: this.creationDate?.[id] || '',
                expirationDate: this.expirationDate?.[id] || ''
            }))
        };
    }


    /**
    * Retrieves and formats the message history of an expired session from a log file.
    *
    * Sanitizes the session identifier to prevent Path Traversal attacks, reads the 
    * corresponding `.txt` file from the logs directory, and parses its JSON content.
    * Returns an empty history if the file does not exist (`ENOENT`) or if an error occurs.
    *
    * @async
    * @param {string|number} sessionId - The unique identifier of the expired session.
    * @returns {Promise<{ history: Array<{ role: string, content: string }> }>} An object containing the formatted message history array.
    */
    async getExpiredSessionInfo(sessionId) {

        try {

            // Resolve the target log file path safely to prevent path traversal
            const sessionsDir = path.join(__dirname, '../../logs');
            const safeId = path.basename(String(sessionId));
            const filePath = path.join(sessionsDir, `${safeId}.txt`);

            // Read and parse the JSON content from the session log file
            const rawContent = await fs.readFile(filePath, 'utf-8');
            const messagesArray = JSON.parse(rawContent);

            // Normalize the message structure if the parsed data is a valid array
            const history = Array.isArray(messagesArray)
                ? messagesArray.map(item => ({
                    role: item.role,
                    content: item.message
                }))
                : [];

            return { history };

        } catch (error) {

            // Ignore "file not found" errors (ENOENT) and log unexpected failures
            if (error.code !== 'ENOENT') console.error('Error reading expired session:', error);
            return { history: [] };
        }
    }


























    // =========================================================================
    // Database Interaction Methods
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