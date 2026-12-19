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
const TIMEOUT = process.env.TIMEOUT || 999999;

// Size of the array that internally stores expired sessions
const EXPIREDSESSIONARRAYLENGTH = process.env.EXPIRED_SESSION_ARRAY_LENGTH || 99999;

// Since there are two ways a session can be closed, we indicate here which one has occurred.
let closingMessage = '';


class IAgentController {

    // Working modes...
    // ContextLess -> Without using conversation history
    // Normal -> Using all message conversation history (defaull one)
    // Basic -> Using conversation with basic algorithm difficulty ( Only the las 16 user/assintant messages)
    // Medium -> Using conversation with medium algorithm difficulty 
    //    (Only up to the 8–16 most recent messages, with each one providing a summary of the preceding ones)
    // Advanced -> Using conversation with advanced algorithm difficulty 
    //    (Based on the Medium schema, but adding an extra request when generating each summary to return additional summary information 
    //     that is then incorporated into the system prompt)

    // The specified operating mode is now used only for the sendMessage method in chat mode


    // Variable en caché para no consultar /api/tags en cada petición
    configCache = null;

    constructor() {

        // Object of the IAgentService class through which access to the database is managed
        this.iAgentService = iAgentService;

        // Object that stores an instance of the Ollama client
        this.ollama = null;
        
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

        // Tracks whether a given conversation is currently active
        // A timer is triggered every timeOut msec that deactivates the activity status of a conversation
        this.activity = {};

        // Class property to store active timers
        this.timers = new Map();

        // Expired Sessions array, limited to EXPIRED_SESSION_ARRAY_LENGTH
        this.expiredSessions = []

        // Indicates whether GROQ should be used for a session; must be set to true or false
        this.GROQ = {};


        // Ensure that the 'this' keyword retains its context (referring to the current class)
        // when those functions are executed as callbacks or event handlers.

        // Methods specific to the Intelligence agent
        this.sendMessage = this.sendMessage.bind(this);
        this.initAgent = this.initAgent.bind(this);
        this.createCustomModel = this.createCustomModel.bind(this);
        this.fixModelSystem = this.fixModelSystem.bind(this);
        this.expiredSessionConsult = this.expiredSessionConsult.bind(this);
        this.closureNotify = this.closureNotify.bind(this);

        // Methods related to accessing the MongoDB database, specifically its two collections: AI_Config and AI_Data
        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
        this.updateConfigEntry = this.updateConfigEntry.bind(this);
        this.selectOneConfigEntry = this.selectOneConfigEntry.bind(this);
        this.selectAllConfigEntry = this.selectAllConfigEntry.bind(this);
        this.selectOneDataEntry = this.selectOneDataEntry.bind(this);
        this.selectAllDataEntry = this.selectAllDataEntry.bind(this);

    }

    // PRIVATE METHODS...

    // Code to execute when the timer expires
    // If enough time has passed, the session will expire
    async #executeAction(id) {

        // If the session is active, we set it to false and create a new timer
        if (this.activity[id] === true) {

            this.activity[id] = false;
            this.timers.delete(id);
            this.#timeoutActivate(id, TIMEOUT);

            closingMessage = 'The server session-timeout timer expired';

        } else {

            // If it was false, it means we should close the session
            this.timers.delete(id);

            // We remove all information about that conversation from memory
            delete this.model[id];
            delete this.modelType[id];
            delete this.modelSystem[id];
            delete this.parameters[id];
            delete this.history[id];
            delete this.mode[id];
            delete this.activity[id];

            // We store the session within the array of expired sessions
            if (this.expiredSessions.length >= EXPIREDSESSIONARRAYLENGTH) this.expiredSessions.shift()
            this.expiredSessions.push(id);

            // Modify the AI_Config entry for the session to indicate that it is unavailable
            // Store the task that closed the session
            // Store the date on which the session was closed
            try {

                let action = await this.selectOneConfigEntry('action', ['sessionId'], [id] );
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

            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error creating <sessionId>.txt file from MongoDB:', realDetail);
            }

            console.log("Session closed : " + closingMessage + " ( " + id + " )")
            closingMessage = '';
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
    }

    // Function to manually cancel the timer
    #timeoutCancel(id) {
        if (this.timers.has(id)) {
            clearTimeout(this.timers.get(id));
            this.timers.delete(id);
        }
    }

    async #buildMediumContext(sessionId, summarizeFn) {

        const hasSystem = this.history[sessionId][0]?.role === 'system';
  
        // Extract the system prompt (if any) and isolate the conversation messages
        const systemMsg = hasSystem ? [this.history[sessionId][0]] : [];
        let conversation = hasSystem ? this.history[sessionId].slice(1) : [...this.history[sessionId]];

        // Trigger summarization when conversation messages reach 16 (or more)
        if (conversation.length >= 16) {

            // Take the oldest 8 messages to summarize, and keep the newest 8 intact
            const messagesToSummarize = conversation.slice(0, 8);
            const recentMessages = conversation.slice(8);

            // Call your Ollama summarization helper with those 8 messages
            const summaryText = await summarizeFn(messagesToSummarize);

            // Create the summary message object
            const summaryMessage = {
                role: 'system', 
                content: `<conversation_summary>\n${summaryText}\n</conversation_summary>`
            };

            // Update conversation: [Summary] + [Last 8 messages] (Total = 9 messages)
            conversation = [summaryMessage, ...recentMessages];

            // Persist the compacted history so the next cycle counts from these 9 messages
            this.history = [...systemMsg, ...conversation];
        }

        // Return the system prompt (if present) plus up to the 15 conversation messages
        return [...systemMsg, ...conversation.slice(0, 15)];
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

            if (!appName) throw new Error("The appName parameter is required");

            // Secure UUID generation using the native Node.js module
            const timestamp = Date.now().toString(36); 
            const uuidSecure = crypto.randomUUID();
            
            const serverSessionId = crypto.randomUUID ? `${timestamp}-${uuidSecure}` 
                : `${timestamp}`;

            const sessionId = serverSessionId;

            // If the sessionId is in the list of expired sessions, we do not allow it to continue
            if (this.expiredSessions.includes(sessionId)) throw new Error("Session has expired");

            // We indicate that there is activity in that conversation
            this.activity[sessionId] = true;

            // We set a timeout for that conversation to check where the session is over
            this.#timeoutActivate(sessionId, TIMEOUT);

            // The mode is added to the array of modes for the class corresponding to the conversation ID.
            this.mode[sessionId] = mode;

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

            // If we are not going to use GROQ, we will rely on Ollama, so we create the corresponding object.
            if (GROQ == false) {

                if (!this.ollama) {

                    // Initialize and connect an Ollama client
                    // Dynamically import the Ollama class from the official Node.js library.
                    const { Ollama } = await import('ollama');

                    // Creates a new instance of the Ollama client and stores it in a property of the current class (this.ollama)
                    this.ollama = new Ollama({ host: `${OLLAMA_URL}` });
                }
            }

            // We will only throw an error if we are not using GROQ and there is no ollama object
            if ((this.ollama == null) && (GROQ == false)) throw new Error('An object pointing to ollama is required');
            else {
                

                // We add the entry to AI_Config for the creation of a conversation
                const configEntry = {
                    "sessionId": sessionId ,
                    "action": ['initAgent'],
                    "appName": appName
                }  
                
                try {

                    await this.insertConfigEntry(configEntry);

                } catch (error) {
                    
                    const realDetail = error.cause ? error.cause.message : error.message;
                    console.error('Error saving the record to AI_Config while creating the conversation in MongoDB : ', realDetail);
                }
                
                // We return the sessionId of the session that has been opened on the client side
                return res.status(200).json({ 
                    success: true, 
                    sessionId : serverSessionId,
                    message: "Agent initialized successfully"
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







                // Here, we would call the function responsible for selecting a graphics card on which to create this model;
                // furthermore, any subsequent calls involving this model should be directed to that same card.
                // Since this model is eventually associated with a given `sessionId`, the function that selects 
                // the most appropriate graphics card must ensure that all requests linked to that `sessionId` are routed to that specific card.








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

            // The conversation configuration in the database is updated to incorporate the new model
            try {

                let action = await this.selectOneConfigEntry('action', ['sessionId'], [sessionId] );
                action.push('createCustomModel');
                let update_dates = await this.selectOneConfigEntry('update_dates', ['sessionId'], [sessionId] );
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

            
            // We only record the change if there has been a modification to the system_prompt or the parameters.
            let fixModelChanged = false;

            // Adding the model system prompt
            if (this.modelSystem[sessionId] !== system) {
                this.modelSystem[sessionId] = system;
                fixModelChanged = true;
            } 

            // Set the model parameters
            if (JSON.stringify(this.parameters[sessionId]) !== JSON.stringify(parameters)) {
                this.parameters[sessionId] = parameters;
                fixModelChanged = true;
            }

            // The conversation configuration in the database is updated to incorporate the new model changes
            try {

                // We only record the change if there has been a modification to the system_prompt or the parameters.
                if (fixModelChanged === true) {

                    let action = await this.selectOneConfigEntry('action', ['sessionId'], [sessionId] );
                    action.push('fixModelSystem');
                    let update_dates = await this.selectOneConfigEntry('update_dates', ['sessionId'], [sessionId] );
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
            const { sessionId, message, type, promptWrapper, model='' } = req.body;

            // sessionId, message, type (chat or generate) are mandatory
            // promptWrapper is mandatory if the type is generate
            if (!sessionId)  throw new Error('The sessionId is required')
            if (!message || message.trim() == '')  throw new Error("The message cannot be empty");
            if (!type)  throw new Error("The type is required");
            if ((type === 'generate') && (! promptWrapper))  throw new Error("The promptWrapper is required")

            // We check if sessionId exist then indicate the session has activity otherwise we throw an error
            if (sessionId in this.activity) this.activity[sessionId] = true;
            else throw new Error("Session activity record not found. Please initialize the agent first.");

            // If the sessionId is in the list of expired sessions, we do not allow it to continue
            if (this.expiredSessions.includes(sessionId)) throw new Error("Session has expired");

            // Storing the model to be used for sending this message, by default the model assigned to the conversation
            let theModel = this.model[sessionId];

            // If the function has been called with a model specified, that model will be used but only for sending this message
            if (model != '') theModel = model;

            // If the operating mode is 'custom', the system prompt is injected.
            const systemPrompt = {
                role: 'system',
                content: this.modelSystem[sessionId]
            };

            // We add the systemPrompt as the first message if the model type is custom and we are chating
            // Used for chatting, with the AI ​​taking on a specific role
            // From the user's second message onwards, it would no longer be inserted, as it would have already been inserted previously.
            if ( type === 'chat' &&  this.modelType[sessionId] === 'custom' &&  !isDeepStrictEqual(this.history[sessionId]?.[0], systemPrompt) ) {

                this.history[sessionId].unshift(systemPrompt);

                const dataEntry = {
                    "sessionId": sessionId,
                    "action": type,
                    "message": systemPrompt,
                    "role": "system"
                };

                try {
                    if (this.mode[sessionId] !== 'SimpleNoDB' && this.mode[sessionId] !== 'NormalNoDB') await this.insertDataEntry(dataEntry);
                } catch (error) {
                    const realDetail = error.cause ? error.cause.message : error.message;
                    console.error('Error modifying the AI_Data registry to add the system_prompt as first entry in MongoDB : ', realDetail);
                }
            }

            // Now it’s time to insert the user’s message
            const dataEntry = {
                "sessionId": sessionId,
                "action": type,
                "prompt_wrapper" : promptWrapper,
                "message": message,
                "role": "user"
            };


            let message2Ollama = [];

            // Saves the history to the database and uses it in the conversation depending on the working mode
            switch (this.mode[sessionId]) {

                case 'ContextLess' : 

                    if (!this.history[sessionId]) this.history[sessionId] = [];
                    this.history[sessionId].push({ role: 'user', content: message }); 

                    message2Ollama = this.history[sessionId].slice(-1);

                    try {

                        await this.insertDataEntry(dataEntry);

                    } catch (error) {

                        const realDetail = error.cause ? error.cause.message : error.message;
                        console.error('Error modifying the AI_Data registry to add the user entry in MongoDB (case SimpleDB) : ', realDetail);
                    }
                    break;

                case 'Basic' :

                    // Messages are stored in a database, and a basic-level mechanism is applied to generate the history
                    // The basic mechanism consists of sending only the last 16 messages from the user or assistant, plus an initial message if it is from the system.

                    if (!this.history[sessionId]) this.history[sessionId] = [];
                    this.history[sessionId].push({ role: 'user', content: message }); 

                    // Check if the first message in history is a system prompt
                    const hasSystem = this.history[sessionId][0]?.role === 'system';

                    // If system exists, keep it first and append up to the last 16 messages (or all if fewer)
                    message2Ollama = hasSystem
                    ? [this.history[sessionId][0], ...this.history[sessionId].slice(1).slice(-16)]
                    : this.history[sessionId].slice(-16);

                    try {

                        await this.insertDataEntry(dataEntry);

                    } catch (error) {

                        const realDetail = error.cause ? error.cause.message : error.message;
                        console.error('Error modifying the AI_Data registry to add the user entry in MongoDB (case Medium) : ', realDetail);
                    }
                    break;

                case 'Medium' :
                    // Messages are stored in a database, and an intermediate-level mechanism is applied to generate the history
                    // El mecamismo nivel medio cogerá el primer mensaje si su role es system, y los 15 mensajes restantes
                    // Si hay 16 mensajes restantes cogerá los ultimos 8 mensajes y generara un resumen que adjuntará como segundo mensaje
                    // y le seguiran los 8 siguientes
                    // Cuando vuelvan a haber 16 mensajes volverá a hacer lo mismo

                    if (!this.history[sessionId]) this.history[sessionId] = [];
                    this.history[sessionId].push({ role: 'user', content: message }); 

                    this.#buildMediumContext(sessionId, (messagesToSummarize) => {

                        // This function should return a string containing a summary of the messages passed as an attribute 
                        let resumeMessage = '';










                        console.log("Resume Message : " + resumeMessage)
                        return resumeMessage;
                    })

                    try {

                        await this.insertDataEntry(dataEntry);

                    } catch (error) {

                        const realDetail = error.cause ? error.cause.message : error.message;
                        console.error('Error modifying the AI_Data registry to add the user entry in MongoDB (case Medium) : ', realDetail);
                    }
                    break;

                case 'Advanced' :
                    // Messages are stored in a database, and an intermediate-level mechanism is applied to generate the history

                    if (!this.history[sessionId]) this.history[sessionId] = [];
                    this.history[sessionId].push({ role: 'user', content: message }); 







                    // Here, message2Ollama should be obtained from the process that will be designed









                    try {

                        await this.insertDataEntry(dataEntry);

                    } catch (error) {

                        const realDetail = error.cause ? error.cause.message : error.message;
                        console.error('Error modifying the AI_Data registry to add the user entry in MongoDB (case Advanced) : ', realDetail);
                    }                            
                    break;

                default: 
                case 'Normal' :

                    if (!this.history[sessionId]) this.history[sessionId] = [];
                    this.history[sessionId].push({ role: 'user', content: message }); 

                    message2Ollama = [...this.history[sessionId]];

                    try {

                        await this.insertDataEntry(dataEntry);

                    } catch (error) {

                        const realDetail = error.cause ? error.cause.message : error.message;
                        console.error('Error modifying the AI_Data registry to add the user entry in MongoDB (case normalDB) : ', realDetail);
                    }
                    break;
            }

            // Saving the response from the request to Ollama, whether via the chat method or the generate method
            let responseOllama = null;
            let textResponse = ""; 

            // If we are not using GROQ
            if (this.GROQ[sessionId] == false) {

                // Ollama doesnt exits
                if (!this.ollama) throw new Error("Ollama client is not initialized.");

                // Depending on type chat versus generate
                if (type === 'chat') {







                    // Here, the function that selects the graphics card to which the request should be sent must be called
                    // The OLLAMA_URL and VRAM_GB environment variables must be set








                    // Getting num_ctx appropiate
                    const config = this.#detectOllamaConfig();

                    // The request is made to ollama.chat
                    responseOllama = await this.ollama.chat({
                        model: theModel,
                        ...this.parameters[sessionId],
                        messages: message2Ollama,
                        stream: false,
                        options: {
                            num_ctx: config.num_ctx
                        } 
                    });

                    textResponse = responseOllama.message.content;

                } else if (type==='generate') {




                    


                    // Here, the function that selects the graphics card to which the request should be sent must be called
                    // The OLLAMA_URL and VRAM_GB environment variables must be set









                    // Getting num_ctx appropiate
                    const config = this.#detectOllamaConfig();

                    // The request is made to ollama.generate
                    // In this case, since only one message is being sent, the systemPrompt goes into the system parameter.
                    const finalPrompt = promptWrapper?.trim() 
                    ? promptWrapper.replace('{{message}}', message) 
                    : message;

                    responseOllama = await this.ollama.generate({
                        model: theModel,
                        ...this.parameters[sessionId],
                        system : this.modelSystem[sessionId],
                        prompt: finalPrompt, 
                        stream: false,
                        options: {
                            num_ctx: config.num_ctx
                        }                         
                    }); 

                    textResponse = responseOllama.response.trim(); 
                }
                else  throw new Error("The type field is wrong");
            }
            else {






                // The GROQ code for making a request to the selected model would go here   ToDo


                




            }

            // this.history maintains the entire history, regardless of the mode used to send messages to the AI
            this.history[sessionId].push({ role: 'assistant', content: textResponse }); 

            // All modes also stores info in DB
            const dataEntryAssintant = {
                "sessionId": sessionId,
                "action": type,
                "message": textResponse,
                "role": "assistant"
            };

            try {

                await this.insertDataEntry(dataEntryAssintant);

            } catch (error) {

                const realDetail = error.cause ? error.cause.message : error.message;
                console.error('Error modifying the AI_Data registry to add the AI entry in MongoDB : ', realDetail);
            }

            // Respond to the HTTP client to close the request
            return res.status(200).json({ 
                success: true, 
                message: "Message sent successfully",
                history: this.history[sessionId],
                answer: textResponse
            });

        } catch (error) {

            // If a message is generated, we send the data along with a 500 error code, including the error and details.
            // We also set success to false. Since it is a 500 error, response.ok will be false.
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
                    msg: "A lack of activity has been detected and the session has been closed; you must start over." 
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
                    closingMessage = 'Closed by the user '
                    await this.#executeAction(sessionId);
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



























    // Methods for interacting with the database

    insertDataEntry = async (dataEntry) => {

        try {

            const newDataEntry = await this.iAgentService.insertDataEntry(dataEntry);
            return newDataEntry;

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during insertDataEntry process: ${realDetail}`);
        }
    };

    insertConfigEntry = async (configEntry) => {

        try {

            const newConfigEntry = await this.iAgentService.insertConfigEntry(configEntry);
            return newConfigEntry;

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during insertConfigEntry process: ${realDetail}`);
        }
    };

    updateConfigEntry = async (fields=[], values=[], conditionsFields=[], conditionsValues=[]) => {

        try {

            const modifiedConfigEntry = await this.iAgentService.updateConfigEntry(fields, values, conditionsFields ,conditionsValues);
            return modifiedConfigEntry;

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during updateConfigEntry process: ${realDetail}`);
        }
    };

    selectOneConfigEntry = async (field, conditionsFields = [], conditionsValues = []) => {

        try {

            const requestConfigEntry = await this.iAgentService.selectOneConfigEntry(field, conditionsFields ,conditionsValues);
            return requestConfigEntry;

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectOneConfigEntry process: ${realDetail}`);
        }
    }

    selectAllConfigEntry = async (field, conditionsFields = [], conditionsValues = [] , sort = {}) => {

        try {

            const requestConfigEntry = await this.iAgentService.selectAllConfigEntry(field, conditionsFields ,conditionsValues, sort);
            return requestConfigEntry;

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectAllConfigEntry process: ${realDetail}`);
        }
    }

    selectOneDataEntry = async (field, conditionsFields = [], conditionsValues = []) => {

        try {

            const requestDataEntry = await this.iAgentService.selectOneDataEntry(field, conditionsFields ,conditionsValues);
            return requestDataEntry;

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectOneConfigEntry process: ${realDetail}`);
        }
    }

    selectAllDataEntry = async (field, conditionsFields = [], conditionsValues = [] , sort = {}) => {

        try {

            const requestDataEntry = await this.iAgentService.selectAllDataEntry(field, conditionsFields ,conditionsValues, sort);
            return requestDataEntry;

        } catch (error) {

            const realDetail = error.cause ? error.cause.message : error.message;
            throw new Error(`Error in Intelligence Agent Module during selectAllConfigEntry process: ${realDetail}`);
        }
    }
}

module.exports = new IAgentController();