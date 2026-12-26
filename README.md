# NodeJS-Express-Intelligence-Agent-Testing-Project

# Definitive Technical Documentation: `IAgentController` (Core AI Agent Module - English)

## 1. Overview
`IAgentController` (exported as a **Singleton** instance) is the core processing engine of the private Artificial Intelligence microservice (`PRIVATE_AGENT_URL`). Unlike the gateway controller (`ApiIAgentController`), this module manages the complete in-memory lifecycle of active sessions, schedules inactivity timers (`this.timers`), routes inference requests to either a local **Ollama** server or a GPU pool via **LiteLLM** (`GRAPHICS_POOL`), performs iterative conversation summarization, and unconditionally persists all session activity to MongoDB (`AI_Config` and `AI_Data`) via `iAgentService`.

### Key Responsibilities
* **Session & LLM Client Initialization (`initAgent`):** Generates cryptographically secure session IDs (`crypto.randomUUID`), lazily instantiates `Ollama` or `OpenAI` clients (pointing to the **LiteLLM** proxy when `GRAPHICS_POOL === true`), registers inactivity timeouts, and creates initial `AI_Config` records.
* **Custom Model Management (`createCustomModel` & `fixModelSystem`):** Creates derived models in Ollama (`ollama.create`, explicitly blocked in `GRAPHICS_POOL` mode) and dynamically configures in-memory *System Prompts* and model hyperparameters (`custom`).
* **Dynamic Context Window Management (`sendMessage`):** Supports `ContextLess`, `Basic`, `Medium` (progressive summarization via `#buildMediumContext`), `Advanced`, and `Normal` (automatic escalation at `NORMAL2MEDIUM`). Every mode persists all interactions to MongoDB unconditionally.
* **Expiration Handling, File Log Exporting & Concurrency (`#executeAction` & `closureNotify`):** Purges all in-memory session state upon timeout or explicit user closure, exports conversation logs to `../../logs/<sessionId>.txt`, and serializes concurrent closure requests through a Promise-based **Mutex** queue (`#queue`).

---

## 2. Environment Variables & Configuration

All numeric environment variables are explicitly parsed via `Number(...)` and boolean flags via strict string comparison to prevent runtime type mismatches:

| `.env` Variable | Default Value | Type | Description |
| :--- | :--- | :--- | :--- |
| `HOST_OLLAMA` | `'127.0.0.1'` | `string` | Hostname or IP address of the local Ollama server. |
| `PORT_OLLAMA` | `'11434'` | `string` | Port of the local Ollama server. |
| `OLLAMA_VRAM_GB` | `4` | `number` | Available GPU VRAM in GB (`Number(process.env.OLLAMA_VRAM_GB) || 4`); determines `num_ctx` (`<=4` -> `2048`, `<=8` -> `4096`, `>8` -> `16384`). |
| `DEFAULT_MODEL` | `'llama3.2:latest'` | `string` | Default LLM model assigned when none is specified in `initAgent`. |
| `TIMEOUT` | `999999` | `number` | Milliseconds interval (`Number(...)`) for the session inactivity verification timer. |
| `BASIC_SIZE` | `32` | `number` | Maximum number of recent messages forwarded in `Basic` mode. |
| `NORMAL2MEDIUM` | `48` | `number` | History length threshold triggering automatic upgrade from `Normal` to `Medium` mode. |
| `MEDIUM_SIZE` | `24` | `number` | Active un-summarized message threshold triggering progressive summarization in `Medium` mode. |
| `MEDIUM2ADVANCED` | `128` | `number` | Threshold reserved for upgrading from `Medium` to `Advanced` mode. |
| `ADVANCED_SIZE` | `24` | `number` | Context window size reserved for `Advanced` mode. |
| `GRAPHICS_POOL` | `false` | `boolean` | Parsed via `?.toLowerCase().trim() === 'true'`. When `true`, routes inference to the LiteLLM GPU pool instead of local Ollama. |
| `LITELLM_URL` | `'http://localhost:4000/v1'` | `string` | Base URL of the OpenAI-compatible LiteLLM proxy when `GRAPHICS_POOL === true`. |
| `LITELLM_MASTER_KEY` | `''` | `string` | Authentication key for the LiteLLM proxy. |
| `EXPIRED_SESSION_ARRAY_LENGTH` | `99999` | `number` | Maximum circular (FIFO) buffer size for `this.expiredSessions`. |

---

## 3. Internal Instance State (`constructor`)

All session maps are indexed by `sessionId`, and all public/database methods are bound (`bind(this)`) inside the constructor to preserve `this` context when passed as Express route handlers:

| Property | Type | Description |
| :--- | :--- | :--- |
| `iAgentService` | `IAgentService` | DAO service managing MongoDB collections `AI_Config` and `AI_Data`. |
| `ollama` | `Ollama \| null` | Official Ollama SDK client instance (used when `GRAPHICS_POOL === false`). |
| `litellm` | `OpenAI \| undefined` | OpenAI SDK client pointing to `LITELLM_URL` (used when `GRAPHICS_POOL === true`). |
| `initialModel` | `string` | Copy of `default_model` loaded from `.env`. |
| `model` | `Record<string, string>` | Active LLM model assigned to each `sessionId`. |
| `modelType` | `Record<string, string>` | `'default'` (no *System Prompt*) or `'custom'` (injects `modelSystem[sessionId]`). |
| `modelSystem` | `Record<string, string>` | *System Prompt* text configured for the session. |
| `parameters` | `Record<string, object>` | Model inference hyperparameters (e.g., `temperature`, `top_p`). |
| `history` | `Record<string, Array<Message>>` | Complete conversation history (`{ role, content }`). |
| `mode` | `Record<string, string>` | Context window mode (`ContextLess`, `Normal`, `Basic`, `Medium`, `Advanced`). |
| `resum` | `Record<string, { text: string, count: number }>` | Incremental summary state for `Medium` mode (`text`: accumulated summary; `count`: already summarized message count). |
| `activity` | `Record<string, boolean>` | Session activity flag (`true` if active during current window, `false` pending termination). |
| `timers` | `Map<string, Timeout>` | Active `unref()`'d timers mapped by `sessionId`. |
| `expiredSessions` | `Array<string>` | Circular array of closed/expired session IDs. |
| `GROQ` | `Record<string, boolean>` | Flag indicating whether the session uses GROQ (`true`) or Ollama/LiteLLM (`false`). |
| `#queue` | `Promise<void>` | Private sequential queue pointer (**Mutex**) serializing `closureNotify`. |

---

## 4. Sequence Diagrams (Mermaid)

### 4.1. End-to-End Lifecycle: Initialization, Configuration, Messaging & Inference

```mermaid
sequenceDiagram
    autonumber
    participant Client as ApiIAgentController
    participant Core as IAgentController
    participant DB as MongoDB (iAgentService)
    participant LLM as Ollama / LiteLLM Pool

    Client->>Core: POST /init-agent { mode, appName, GROQ, model }
    Core->>Core: Generate sessionId (timestamp + randomUUID) & start #timeoutActivate()
    alt GRAPHICS_POOL === true
        Core->>Core: Instantiate this.litellm (OpenAI SDK -> LITELLM_URL)
    else GRAPHICS_POOL === false
        Core->>Core: Instantiate this.ollama (Ollama SDK -> OLLAMA_URL)
    end
    Core->>Core: Validate if (!GRAPHICS_POOL && !this.ollama && !GROQ)
    Core->>DB: insertConfigEntry({ sessionId, action: ['initAgent'], appName })
    Core-->>Client: 200 OK { success: true, sessionId }

    opt Custom System Prompt Configuration
        Client->>Core: POST /fix-model-system { sessionId, system, parameters }
        Core->>Core: modelType[sessionId] = 'custom', update modelSystem & parameters
        Core->>DB: updateConfigEntry(AI_Config with || [] fallback)
        Core-->>Client: 200 OK { success: true }
    end

    Client->>Core: POST /send-message { sessionId, message, type, promptWrapper, model }
    Core->>Core: Validate activity, expiration, history[sessionId] = [] & config = #detectOllamaConfig()
    Core->>DB: insertDataEntry(userMessage)
    Core->>LLM: #runChat() or #runGenerate() (via Ollama or LiteLLM based on GRAPHICS_POOL)
    LLM-->>Core: Generated response
    Core->>DB: insertDataEntry(assistantMessage)
    Core-->>Client: 200 OK { success: true, history, answer }
```

### 4.2. Inactivity Timer & Cleanup (`#timeoutActivate` & `#executeAction`)

```mermaid
sequenceDiagram
    autonumber
    participant Timer as Node.js Event Loop (unref)
    participant Core as IAgentController
    participant DB as MongoDB (iAgentService)
    participant FS as File System (../../logs)

    Note over Core: Session initialized: activity[id] = true
    Timer->>Core: TIMEOUT ms elapses -> #executeAction(id)
    alt activity[id] === true (Activity detected during window)
        Core->>Core: activity[id] = false
        Core->>Core: Reschedule #timeoutActivate(id, TIMEOUT)
    else activity[id] === false (Confirmed inactivity or closureNotify)
        Core->>Core: Purge session memory (delete model, history, mode, resum, activity, GROQ...)
        Core->>Core: Push id to expiredSessions (FIFO max EXPIREDSESSIONARRAYLENGTH)
        Core->>DB: selectOneConfigEntry('action', ['sessionId'], [id]) || []
        Core->>DB: updateConfigEntry(enabled: false, finish_date: new Date(), action)
        Core->>DB: selectAllDataEntry('all', ['sessionId'], [id])
        DB-->>Core: sessionDocs
        opt sessionDocs.length > 0
            Core->>FS: fs.writeFile('../../logs/<id>.txt', JSON.stringify(sessionDocs))
        end
    end
```

---

## 5. Private Methods (`#`)

| Private Method | Signature | Detailed Description |
| :--- | :--- | :--- |
| `#runChat` | `async (params)` | Abstracts conversational inference. When `GRAPHICS_POOL === true`, maps `params` to OpenAI format (`this.litellm.chat.completions.create`) forwarding `extra_body: { options }`. Otherwise delegates directly to `this.ollama.chat(params)`. |
| `#runGenerate` | `async (params)` | Abstracts single-shot completion inference. When `GRAPHICS_POOL === true`, wraps `system` and `prompt` into a two-item `messages` array and calls `this.litellm.chat.completions.create`. Otherwise calls `this.ollama.generate(params)`. |
| `#executeAction` | `async (id, reason)` | Executes timeout/closure cleanup. If `this.activity[id] === true`, resets it to `false` and schedules another timeout cycle (two-step grace mechanism). If `false`, deletes all in-memory session properties (including `this.GROQ[id]`), appends `id` to `expiredSessions`, updates `AI_Config` using `[id]` with `|| []` fallback, and exports all `AI_Data` records to `../../logs/<safeId>.txt`. |
| `#detectOllamaConfig` | `()` | Computes `num_ctx` based on `VRAM_GB`: `<= 4` returns `{ num_ctx: 2048 }`, `<= 8` returns `{ num_ctx: 4096 }`, and `> 8` returns `{ num_ctx: 16384 }`. |
| `#timeoutActivate` | `(id, timeMs)` | Registers a `setTimeout` calling `#executeAction(id)` if none exists in `this.timers` and invokes `.unref()` so timers never prevent Node.js from exiting cleanly. |
| `#timeoutCancel` | `(id)` | Clears and removes the timer associated with `id` from `this.timers`. |
| `#buildMediumContext` | `async (sessionId, summarizeFn)` | Implements progressive history compaction. Once active un-summarized messages reach `MEDIUM_SIZE`, retains the most recent `Math.floor(MEDIUM_SIZE / 2)` messages, summarizes older ones via `summarizeFn` (incorporating `this.resum[sessionId].text`), and injects the summary wrapped in `<conversation_summary>...</conversation_summary>`. |

---

## 6. Public HTTP Endpoints Reference

### 6.1. `initAgent(req, res)`
Initializes a new AI agent session, instantiates the target LLM client (`this.litellm` when `GRAPHICS_POOL === true` or `this.ollama` when `GRAPHICS_POOL === false`), and records the session in MongoDB.
* **Request Body (`req.body`):**
  * `mode` (`string`, **mandatory**): `'ContextLess'`, `'Normal'`, `'Basic'`, `'Medium'`, or `'Advanced'`.
  * `appName` (`string`, **mandatory**): Client application identifier.
  * `GROQ` (`boolean`, optional, default `false`): Enables GROQ mode.
  * `model` (`string`, optional, default `DEFAULT_MODEL`): Initial session model.
* **Client Validation:** Checks `if (!GRAPHICS_POOL && (this.ollama == null) && (GROQ == false))` before inserting into `AI_Config`.
* **Response `200 OK`:** `{ success: true, sessionId: "<timestamp>-<uuid>", message: "Agent initialized successfully" }`.

### 6.2. `createCustomModel(req, res)`
Creates a custom derived model in Ollama via `ollama.create` and binds it to the active session.
* **Restriction:** When `GRAPHICS_POOL === true`, immediately throws `Custom model creation is not supported when running in GRAPHICS_POOL (LiteLLM) mode.`.
* **Request Body (`req.body`):** `sessionId` (**mandatory**), `modelName` (**mandatory**), `from` (optional, default `default_model`), `system` (optional), `parameters` (optional).
* **Persistence:** Reads `action` and `update_dates` with `|| []` fallback and updates `modelName`, `from`, `system_prompt`, `parameters`, `action`, and `update_dates` in `AI_Config`.
* **Response `200 OK`:** `{ success: true, message: "Model created successfully." }`.

### 6.3. `fixModelSystem(req, res)`
Configures an in-memory *System Prompt* and/or model hyperparameters without creating a physical Ollama model, setting `this.modelType[sessionId] = 'custom'`.
* **Request Body (`req.body`):** `sessionId` (**mandatory**), `system` (optional, default `''`), `parameters` (optional, default `{}`).
* **Write Optimization:** Compares `this.modelSystem[sessionId] !== system` and `JSON.stringify(this.parameters[sessionId]) !== JSON.stringify(parameters)`. Writes to MongoDB (`AI_Config`, with `|| []` fallback) only if changes occurred (`fixModelChanged === true`).
* **Response `200 OK`:** `{ success: true, message: "Model fixed successfully." }`.

### 6.4. `sendMessage(req, res)`
Processes a conversational turn (`type: 'chat'`) or single-shot generation (`type: 'generate'`).
* **Request Body (`req.body`):** `sessionId` (**mandatory**), `message` (**mandatory**, non-empty), `type` (**mandatory**: `'chat'` | `'generate'`), `promptWrapper` (**mandatory** when `type === 'generate'`), `model` (optional, overrides model for this single request only).
* **Execution Flow:**
  1. Sets `this.activity[sessionId] = true`, verifies the session is not in `this.expiredSessions`, initializes `this.history[sessionId] = []` if needed, and resolves `config = this.#detectOllamaConfig()` early so it is available across all context modes.
  2. When `type === 'chat'` and `this.modelType[sessionId] === 'custom'`, ensures `systemPrompt` is placed at `this.history[sessionId][0]` and persists it to `AI_Data`.
  3. Builds `message2Ollama` according to `this.mode[sessionId]` (`ContextLess`, `Basic`, `Medium`, `Advanced`, `Normal` with `NORMAL2MEDIUM` escalation) and persists the user message to `AI_Data`.
  4. Validates `if (!GRAPHICS_POOL && !this.ollama)` and executes `this.#runChat` or `this.#runGenerate` (interpolating `{{message}}` inside `promptWrapper`).
  5. Appends the assistant response to `this.history[sessionId]` and persists it to `AI_Data`.
* **Response `200 OK`:** `{ success: true, message: "Message sent successfully", history: [...], answer: "..." }`.

### 6.5. `expiredSessionConsult(req, res)`
Checks whether a `sessionId` exists in `this.expiredSessions`.
* **Request Body (`req.body`):** `sessionId` (**mandatory**).
* **Response `200 OK`:** `{ success: true, status: "expired" | "active", msg: "..." }`.

### 6.6. `closureNotify(req, res)`
Permanently closes an array of sessions sequentially via the `#queue` **Mutex**.
* **Request Body (`req.body`):** `activeSessionIds` (`Array<string>`, **mandatory**).
* **Behavior:** Chains jobs onto `this.#queue = task.catch(() => {})` to prevent queue poisoning on errors, sets `this.activity[sessionId] = false`, and awaits `this.#executeAction(sessionId, 'Closed by the user')` for each ID.
* **Responses:** `204 No Content` when all sessions close cleanly, or `500 Internal Server Error` listing failed sessions.

---

## 7. Database Wrapper Methods (MongoDB)

All wrapper methods catch low-level errors from `this.iAgentService`, unwrapping `error.cause?.message || error.message`:

| Method | Parameters | Collection / Operation |
| :--- | :--- | :--- |
| `insertDataEntry(dataEntry)` | `object` | Inserts a message record (system, user, or assistant) into `AI_Data`. |
| `insertConfigEntry(configEntry)` | `object` | Inserts initial session configuration into `AI_Config`. |
| `updateConfigEntry(fields, values, conditionsFields, conditionsValues)` | `Array, Array, Array, Array` | Updates matching fields in `AI_Config`. |
| `selectOneConfigEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Queries a single field/document from `AI_Config`. |
| `selectAllConfigEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Queries multiple records from `AI_Config` sorted by `sort`. |
| `selectOneDataEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Queries a single record from `AI_Data`. |
| `selectAllDataEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Queries multiple records from `AI_Data` (used during log export). |

---

## 8. Unit Tests (`node:test`)

```javascript
const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const controller = require('./IAgentController');

function createMockHttp(body = {}) {
    const req = { body };
    const res = {
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        sendStatus(code) { this.statusCode = code; return this; }
    };
    return { req, res };
}

describe('IAgentController - Definitive Unit Test Suite', () => {

    beforeEach(() => {
        for (const timer of controller.timers.values()) clearTimeout(timer);
        controller.timers.clear();

        controller.activity = { 'sess-1': true };
        controller.expiredSessions = [];
        controller.history = { 'sess-1': [] };
        controller.mode = { 'sess-1': 'Normal' };
        controller.model = { 'sess-1': 'llama3.2:latest' };
        controller.modelType = { 'sess-1': 'default' };
        controller.modelSystem = { 'sess-1': '' };
        controller.parameters = { 'sess-1': {} };
        controller.resum = { 'sess-1': { text: '', count: 0 } };
        controller.GROQ = { 'sess-1': false };
        controller.ollama = {
            chat: mock.fn(async () => ({ message: { content: 'Chat response' } })),
            generate: mock.fn(async () => ({ response: 'Generate response' })),
            create: mock.fn(async () => ({ status: 'success' }))
        };

        controller.iAgentService = {
            insertDataEntry: mock.fn(async () => ({ acknowledged: true })),
            insertConfigEntry: mock.fn(async () => ({ acknowledged: true })),
            updateConfigEntry: mock.fn(async () => ({ modifiedCount: 1 })),
            selectOneConfigEntry: mock.fn(async () => null),
            selectAllDataEntry: mock.fn(async () => [])
        };
    });

    afterEach(() => {
        for (const timer of controller.timers.values()) clearTimeout(timer);
        controller.timers.clear();
        mock.restoreAll();
    });

    it('initAgent() should initialize a valid session and schedule its timer', async () => {
        const { req, res } = createMockHttp({ mode: 'Normal', appName: 'TestApp' });
        await controller.initAgent(req, res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.success, true);
        assert.ok(res.body.sessionId);
        assert.equal(controller.activity[res.body.sessionId], true);
        assert.equal(controller.timers.has(res.body.sessionId), true);
    });

    it('fixModelSystem() should switch modelType to custom and handle null DB fields safely', async () => {
        const { req, res } = createMockHttp({
            sessionId: 'sess-1',
            system: 'You are a Node.js expert',
            parameters: { temperature: 0.3 }
        });
        await controller.fixModelSystem(req, res);

        assert.equal(res.statusCode, 200);
        assert.equal(controller.modelType['sess-1'], 'custom');
        assert.equal(controller.iAgentService.updateConfigEntry.mock.callCount(), 1);
    });

    it('sendMessage() should inject systemPrompt in custom mode and persist to DB', async () => {
        controller.modelType['sess-1'] = 'custom';
        controller.modelSystem['sess-1'] = 'Keep answers brief.';

        const { req, res } = createMockHttp({
            sessionId: 'sess-1',
            message: 'Hello',
            type: 'chat'
        });
        await controller.sendMessage(req, res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.answer, 'Chat response');
        assert.equal(controller.history['sess-1'][0].role, 'system');
        assert.equal(controller.iAgentService.insertDataEntry.mock.callCount(), 3);
    });

    it('closureNotify() should purge all session memory including GROQ and close session', async () => {
        const { req, res } = createMockHttp({ activeSessionIds: ['sess-1'] });
        await controller.closureNotify(req, res);

        assert.equal(res.statusCode, 204);
        assert.equal(controller.GROQ['sess-1'], undefined);
        assert.equal(controller.history['sess-1'], undefined);
        assert.equal(controller.expiredSessions.includes('sess-1'), true);
    });
});
```

---

## 🇬🇧 ENGLISH VERSION

### 1. System Architecture Overview
The system is designed as a **two-tier distributed architecture** that decouples public HTTP/client traffic from intensive Large Language Model (LLM) inference, in-memory session state management, and database persistence:

1. **Gateway / BFF Layer (`ApiIAgentController`):**
   * Acts as the public HTTP facade facing the browser or client applications.
   * Validates and forwards REST requests to the private AI microservice (`PRIVATE_AGENT_URL`).
   * Implements a **10-second Grace Period** (`GRACE_PERIOD_MS = 10000`) backed by an in-memory `pendingClosures` (`Map`) to prevent premature session termination during page reloads (`F5`) or rapid navigation.
   * Normalizes downstream technical errors into uniform JSON responses.

2. **Core Engine Layer (`IAgentController` - Singleton):**
   * Serves as the private AI processing engine (`PRIVATE_AGENT_URL`).
   * Manages the full in-memory lifecycle of active sessions (`activity`, `history`, `mode`, `model`, `modelType`, `modelSystem`, `parameters`, `resum`, `GROQ`).
   * Schedules non-blocking inactivity timers (`timers` with `.unref()`) and purges memory upon timeout or explicit closure.
   * Routes inference requests either to a local **Ollama** instance (`GRAPHICS_POOL = false`) or to a multi-GPU cluster via **LiteLLM** (`GRAPHICS_POOL = true`).
   * Compacts long conversation windows (`Normal` -> `Medium` with progressive summarization via `#buildMediumContext`).
   * Serializes concurrent closures through a Promise-based **Mutex** queue (`#queue`), persists all session activity to MongoDB (`AI_Config` and `AI_Data`), and exports conversation logs to `../../logs/<sessionId>.txt` upon termination.

---

### 2. Topology & Component Diagram (Mermaid)

```mermaid
flowchart LR
    Client["Web Client / App<br/>(Browser / Frontend)"]

    subgraph PublicServer["Public Server (App Server)"]
        GW["ApiIAgentController<br/>(Gateway / BFF)"]
        GP["pendingClosures (Map)<br/>Grace Period: 10s"]
        GW <--> GP
    end

    subgraph PrivateServer["Private Microservice (PRIVATE_AGENT_URL)"]
        CORE["IAgentController<br/>(Core Singleton)"]
        MEM["In-Memory State<br/>(history, mode, timers, #queue)"]
        CORE <--> MEM
    end

    subgraph Storage["Persistence & Auditing"]
        DB[("MongoDB<br/>AI_Config & AI_Data")]
        LOGS["File System<br/>../../logs/&lt;sessionId&gt;.txt"]
    end

    subgraph Inference["LLM Inference Engines"]
        OLLAMA["Local Ollama<br/>(GRAPHICS_POOL = false)"]
        LITELLM["LiteLLM Proxy / GPU Pool<br/>(GRAPHICS_POOL = true)"]
    end

    Client -- "HTTPS / REST / sendBeacon" --> GW
    GW -- "Internal HTTP (fetch)" --> CORE
    CORE -- "iAgentService (CRUD)" --> DB
    CORE -- "Export on Close" --> LOGS
    CORE -- "Ollama SDK" --> OLLAMA
    CORE -- "OpenAI SDK" --> LITELLM
```

---

### 3. Cross-Layer Communication Matrix (Endpoints)

| Operation | Gateway Endpoint (`ApiIAgentController`) | Core Endpoint (`IAgentController`) | Flow & Responsibility |
| :--- | :--- | :--- | :--- |
| **Initialize Session** | `POST /init-agent` (`initAgent`) | `POST /init-agent` (`initAgent`) | Gateway applies defaults (`NormalDB`, `NotDefinedApp`). Core generates `<timestamp>-<uuid>`, starts inactivity timer, instantiates Ollama or LiteLLM, and inserts `AI_Config`. |
| **Create Custom Model** | `POST /create-custom-model` (`createCustomModel`) | `POST /create-custom-model` (`createCustomModel`) | Gateway forwards payload. Core blocks if `GRAPHICS_POOL === true`; otherwise calls `ollama.create` and updates `AI_Config`. |
| **Set System Prompt** | `POST /fix-model-system` (`fixModelSystem`) | `POST /fix-model-system` (`fixModelSystem`) | Core sets `modelType = 'custom'`, stores `system` and `parameters` in memory, and updates `AI_Config` only when changes occur. |
| **Send Message** | `POST /send-message` (`sendMessage`) | `POST /send-message` (`sendMessage`) | Core validates active session, builds context (`ContextLess`, `Basic`, `Medium`, `Normal`), persists to `AI_Data`, runs `#runChat` / `#runGenerate`, and returns `answer`. |
| **Check Expiration** | `POST /expired-session-consult` (`expiredSessionConsult`) | `POST /expired-session-consult` (`expiredSessionConsult`) | Core checks whether `sessionId` is listed in `expiredSessions` and returns `status: 'expired' | 'active'`. |
| **Notify Closure** | `POST /closure-notify` (`closureNotify`) | `POST /closure-notify` (`closureNotify`) | Gateway schedules a 10s `setTimeout` in `pendingClosures` and returns `204` immediately. On expiry, forwards to Core, which serializes cleanup via `#queue` (Mutex) and writes `.txt` log. |
| **Cancel Closure** | `POST /closure-cancel` (`closureCancel`) | *(No Core call required)* | Handled entirely in Gateway: clears active `setTimeout` in `pendingClosures` if the user returns within 10s. |

---

### 4. End-to-End Critical Flows (Mermaid)

#### 4.1. Conversational Inference Flow (`sendMessage`)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend
    participant GW as ApiIAgentController
    participant CORE as IAgentController
    participant DB as MongoDB
    participant LLM as Ollama / LiteLLM

    UI->>GW: POST /send-message { sessionId, message, type }
    GW->>CORE: POST /api/send-message
    CORE->>CORE: Verify activity[sessionId] & !expiredSessions
    CORE->>CORE: config = #detectOllamaConfig() (based on OLLAMA_VRAM_GB)
    opt type === 'chat' && modelType === 'custom'
        CORE->>CORE: Ensure systemPrompt at history[sessionId][0]
        CORE->>DB: insertDataEntry(role: 'system')
    end
    CORE->>CORE: Build prompt context by mode (Normal / Basic / Medium...)
    CORE->>DB: insertDataEntry(role: 'user')
    alt GRAPHICS_POOL === true
        CORE->>LLM: litellm.chat.completions.create()
    else GRAPHICS_POOL === false
        CORE->>LLM: ollama.chat() or ollama.generate()
    end
    LLM-->>CORE: Model response
    CORE->>DB: insertDataEntry(role: 'assistant')
    CORE-->>GW: 200 OK { success: true, history, answer }
    GW-->>UI: 200 OK { success: true, message, answer, status: 200 }
```

#### 4.2. Deferred Closure with Grace Period vs. Page Reload (`F5`)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend
    participant GW as ApiIAgentController
    participant CORE as IAgentController
    participant DB as MongoDB
    participant FS as Logs (../../logs)

    UI->>GW: pagehide -> POST /closure-notify { activeSessionIds: ["s1"] }
    GW->>GW: pendingClosures.set("s1", setTimeout(10s))
    GW-->>UI: 204 No Content (Immediate response)

    alt Case A: User reloads page within 10s
        UI->>GW: load -> POST /closure-cancel { activeSessionIds: ["s1"] }
        GW->>GW: clearTimeout("s1") & pendingClosures.delete("s1")
        GW-->>UI: 200 OK { cancelledIds: ["s1"] }
        Note over CORE: Session "s1" remains untouched in Core
    else Case B: User leaves permanently (> 10s)
        GW->>CORE: Timer expires -> POST /api/closure-notify { activeSessionIds: ["s1"] }
        CORE->>CORE: Enqueue in #queue (Sequential Mutex)
        CORE->>CORE: #executeAction("s1", "Closed by the user")
        CORE->>CORE: Purge memory + push "s1" to expiredSessions
        CORE->>DB: updateConfigEntry(enabled: false, finish_date)
        CORE->>DB: selectAllDataEntry("s1")
        CORE->>FS: Write ../../logs/s1.txt
        CORE-->>GW: 204 No Content
    end
```

---

### 5. Consolidated Environment Variables Reference (`.env`)

#### Gateway Server (`ApiIAgentController`)
```env
HOST_IAGENT=127.0.0.1
PORT_IAGENT=4500
```

#### Core Microservice (`IAgentController`)
```env
# Local Ollama Connection
HOST_OLLAMA=127.0.0.1
PORT_OLLAMA=11434
OLLAMA_VRAM_GB=8
DEFAULT_MODEL=llama3.2:latest

# GPU Pool (LiteLLM)
GRAPHICS_POOL=false
LITELLM_URL=http://localhost:4000/v1
LITELLM_MASTER_KEY=sk-your-master-key

# Context Window & Session Management
TIMEOUT=999999
BASIC_SIZE=32
NORMAL2MEDIUM=48
MEDIUM_SIZE=24
MEDIUM2ADVANCED=128
ADVANCED_SIZE=24
EXPIRED_SESSION_ARRAY_LENGTH=99999
```

---

### 6. Deployment & Scalability Considerations
* **Session Affinity (Sticky Sessions):** Because `pendingClosures` (Gateway) as well as `history`, `activity`, and `timers` (Core) live in Node.js process memory, horizontal scaling across multiple replicas or PM2 cluster workers requires **Sticky Sessions** routed by `sessionId` or externalizing state into **Redis**.
* **Network Isolation:** Port `PORT_IAGENT` (`4500`) must remain private (internal Docker network, VPC, or localhost) so only `ApiIAgentController` can reach it.
* **Disk Log Rotation (`../../logs`):** Every closed session writes a JSON `.txt` archive of its `AI_Data` records. Schedule a periodic cleanup job (*cron* / *logrotate*) or cloud storage upload to prevent disk exhaustion.

    it('initAgent() debe inicializar una sesión válida y crear su timer', async () => {
        const { req, res } = createMockHttp({ mode: 'Normal', appName: 'TestApp' });
        await controller.initAgent(req, res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.success, true);
        assert.ok(res.body.sessionId);
        assert.equal(controller.activity[res.body.sessionId], true);
        assert.equal(controller.timers.has(res.body.sessionId), true);
    });

    it('fixModelSystem() debe cambiar modelType a custom y manejar campos null en BD', async () => {
        const { req, res } = createMockHttp({
            sessionId: 'sess-1',
            system: 'Eres un experto en Node.js',
            parameters: { temperature: 0.3 }
        });
        await controller.fixModelSystem(req, res);

        assert.equal(res.statusCode, 200);
        assert.equal(controller.modelType['sess-1'], 'custom');
        assert.equal(controller.iAgentService.updateConfigEntry.mock.callCount(), 1);
    });

    it('sendMessage() debe inyectar systemPrompt en modo custom y persistir en BD', async () => {
        controller.modelType['sess-1'] = 'custom';
        controller.modelSystem['sess-1'] = 'Responde breve.';

        const { req, res } = createMockHttp({
            sessionId: 'sess-1',
            message: 'Hola',
            type: 'chat'
        });
        await controller.sendMessage(req, res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.answer, 'Respuesta chat');
        assert.equal(controller.history['sess-1'][0].role, 'system');
        assert.equal(controller.iAgentService.insertDataEntry.mock.callCount(), 3);
    });

    it('closureNotify() debe limpiar toda la memoria incluyendo GROQ y cerrar sesión', async () => {
        const { req, res } = createMockHttp({ activeSessionIds: ['sess-1'] });
        await controller.closureNotify(req, res);

        assert.equal(res.statusCode, 204);
        assert.equal(controller.GROQ['sess-1'], undefined);
        assert.equal(controller.history['sess-1'], undefined);
        assert.equal(controller.expiredSessions.includes('sess-1'), true);
    });
});
```



==================================================================================================


# Documentación Técnica Definitiva: `IAgentController` (Módulo Core del Agente IA - Español)

## 1. Descripción General
`IAgentController` (exportado como instancia **Singleton**) constituye el núcleo de procesamiento del microservicio privado de Inteligencia Artificial (`PRIVATE_AGENT_URL`). A diferencia del controlador *gateway* (`ApiIAgentController`), este módulo gestiona el ciclo de vida completo de cada sesión en memoria, administra temporizadores de inactividad (`this.timers`), enruta las inferencias hacia **Ollama** local o un *pool* de GPUs mediante **LiteLLM** (`GRAPHICS_POOL`), realiza resúmenes iterativos del historial y persiste de forma incondicional toda la actividad en MongoDB (`AI_Config` y `AI_Data`) mediante `iAgentService`.

### Responsabilidades Principales
* **Inicialización de Sesiones y Clientes LLM (`initAgent`):** Generación de UUIDs seguros (`crypto.randomUUID`), inicialización dinámica (*lazy loading*) de clientes `Ollama` o `OpenAI` (apuntando al *proxy* **LiteLLM** cuando `GRAPHICS_POOL === true`), configuración de *timeouts* de inactividad y registro inicial en `AI_Config`.
* **Gestión de Modelos Personalizados (`createCustomModel` & `fixModelSystem`):** Creación de modelos derivados en Ollama (`ollama.create`, bloqueado explícitamente en modo `GRAPHICS_POOL`) y configuración dinámica en memoria de *System Prompts* e hiperparámetros (`custom`).
* **Gestión de Ventana de Contexto Dinámica (`sendMessage`):** Soporte para `ContextLess`, `Basic`, `Medium` (resumen iterativo mediante `#buildMediumContext`), `Advanced` y `Normal` (escalado automático al superar `NORMAL2MEDIUM`). Todos los modos persisten de forma incondicional en MongoDB.
* **Control de Expiración, Volcado a Logs y Concurrencia (`#executeAction` & `closureNotify`):** Limpieza completa de memoria al expirar el temporizador o al cerrar el usuario, volcado de la conversación a archivos JSON/TXT en `../../logs/<sessionId>.txt` y serialización de cierres mediante una cola secuencial (**Mutex** `#queue`).

---

## 2. Variables de Entorno y Configuración

Todas las variables numéricas se convierten explícitamente mediante `Number(...)` y las booleanas mediante comparación estricta de cadenas para evitar errores de tipo en tiempo de ejecución:

| Variable `.env` | Valor por Defecto | Tipo | Descripción |
| :--- | :--- | :--- | :--- |
| `HOST_OLLAMA` | `'127.0.0.1'` | `string` | Dirección IP o host del servidor Ollama local. |
| `PORT_OLLAMA` | `'11434'` | `string` | Puerto del servidor Ollama local. |
| `OLLAMA_VRAM_GB` | `4` | `number` | Memoria VRAM disponible en GB (`Number(process.env.OLLAMA_VRAM_GB) || 4`); determina `num_ctx` (`<=4` -> `2048`, `<=8` -> `4096`, `>8` -> `16384`). |
| `DEFAULT_MODEL` | `'llama3.2:latest'` | `string` | Modelo LLM asignado por defecto si no se especifica uno en `initAgent`. |
| `TIMEOUT` | `999999` | `number` | Tiempo en milisegundos (`Number(...)`) para el ciclo de verificación de inactividad de sesión. |
| `BASIC_SIZE` | `32` | `number` | Número máximo de mensajes recientes enviados en modo `Basic`. |
| `NORMAL2MEDIUM` | `48` | `number` | Umbral de longitud del historial para escalar automáticamente de modo `Normal` a `Medium`. |
| `MEDIUM_SIZE` | `24` | `number` | Número de mensajes activos que dispara una nueva compactación/resumen en modo `Medium`. |
| `MEDIUM2ADVANCED` | `128` | `number` | Umbral reservado para el escalado de modo `Medium` a `Advanced`. |
| `ADVANCED_SIZE` | `24` | `number` | Tamaño de ventana reservado para el modo `Advanced`. |
| `GRAPHICS_POOL` | `false` | `boolean` | Parseado con `?.toLowerCase().trim() === 'true'`. Si es `true`, enruta las inferencias al *pool* LiteLLM en lugar de Ollama local. |
| `LITELLM_URL` | `'http://localhost:4000/v1'` | `string` | URL base del *proxy* LiteLLM compatible con la API de OpenAI cuando `GRAPHICS_POOL === true`. |
| `LITELLM_MASTER_KEY` | `''` | `string` | Clave de autenticación para el *proxy* LiteLLM. |
| `EXPIRED_SESSION_ARRAY_LENGTH` | `99999` | `number` | Capacidad máxima circular (FIFO) del arreglo `this.expiredSessions`. |

---

## 3. Estado Interno de la Instancia (`constructor`)

Todas las estructuras de sesión están indexadas por `sessionId` y todos los métodos públicos y de base de datos están enlazados (`bind(this)`) en el constructor para conservar el contexto en Express:

| Propiedad | Tipo | Descripción |
| :--- | :--- | :--- |
| `iAgentService` | `IAgentService` | Servicio DAO para interactuar con las colecciones `AI_Config` y `AI_Data` de MongoDB. |
| `ollama` | `Ollama \| null` | Instancia del SDK oficial de Ollama (usado cuando `GRAPHICS_POOL === false`). |
| `litellm` | `OpenAI \| undefined` | Instancia del SDK de OpenAI apuntando a `LITELLM_URL` (usado cuando `GRAPHICS_POOL === true`). |
| `initialModel` | `string` | Copia del `default_model` cargado desde `.env`. |
| `model` | `Record<string, string>` | Modelo activo asignado a cada `sessionId`. |
| `modelType` | `Record<string, string>` | `'default'` (sin *System Prompt*) o `'custom'` (inyecta `modelSystem[sessionId]`). |
| `modelSystem` | `Record<string, string>` | Texto del *System Prompt* configurado para la sesión. |
| `parameters` | `Record<string, object>` | Hiperparámetros del modelo (ej. `temperature`, `top_p`). |
| `history` | `Record<string, Array<Message>>` | Historial completo de la conversación (`{ role, content }`). |
| `mode` | `Record<string, string>` | Modo de contexto de la sesión (`ContextLess`, `Normal`, `Basic`, `Medium`, `Advanced`). |
| `resum` | `Record<string, { text: string, count: number }>` | Estado de resumen incremental para modo `Medium` (`text`: resumen acumulado; `count`: mensajes ya resumidos). |
| `activity` | `Record<string, boolean>` | Bandera de actividad de la sesión (`true` si hubo actividad reciente, `false` pendiente de cierre). |
| `timers` | `Map<string, Timeout>` | Mapa de temporizadores activos (`unref()`) por `sessionId`. |
| `expiredSessions` | `Array<string>` | Historial circular de IDs de sesiones cerradas/expiradas. |
| `GROQ` | `Record<string, boolean>` | Indica si la sesión utiliza GROQ (`true`) o Ollama/LiteLLM (`false`). |
| `#queue` | `Promise<void>` | Puntero privado de cola secuencial (**Mutex**) para serializar `closureNotify`. |

---

## 4. Diagramas de Secuencia (Mermaid)

### 4.1. Ciclo de Vida Completo: Inicialización, Configuración, Mensajería e Inferencia

```mermaid
sequenceDiagram
    autonumber
    participant Client as ApiIAgentController
    participant Core as IAgentController
    participant DB as MongoDB (iAgentService)
    participant LLM as Ollama / LiteLLM Pool

    Client->>Core: POST /init-agent { mode, appName, GROQ, model }
    Core->>Core: Generar sessionId (timestamp + randomUUID) y activar #timeoutActivate()
    alt GRAPHICS_POOL === true
        Core->>Core: Inicializar this.litellm (OpenAI SDK -> LITELLM_URL)
    else GRAPHICS_POOL === false
        Core->>Core: Inicializar this.ollama (Ollama SDK -> OLLAMA_URL)
    end
    Core->>Core: Validar if (!GRAPHICS_POOL && !this.ollama && !GROQ)
    Core->>DB: insertConfigEntry({ sessionId, action: ['initAgent'], appName })
    Core-->>Client: 200 OK { success: true, sessionId }

    opt Personalización de System Prompt
        Client->>Core: POST /fix-model-system { sessionId, system, parameters }
        Core->>Core: modelType[sessionId] = 'custom', actualizar modelSystem y parameters
        Core->>DB: updateConfigEntry(AI_Config con fallback || [])
        Core-->>Client: 200 OK { success: true }
    end

    Client->>Core: POST /send-message { sessionId, message, type, promptWrapper, model }
    Core->>Core: Validar actividad, expiración, history[sessionId] = [] y config = #detectOllamaConfig()
    Core->>DB: insertDataEntry(userMessage)
    Core->>LLM: #runChat() o #runGenerate() (vía Ollama o LiteLLM según GRAPHICS_POOL)
    LLM-->>Core: Respuesta generada
    Core->>DB: insertDataEntry(assistantMessage)
    Core-->>Client: 200 OK { success: true, history, answer }
```

### 4.2. Temporizador de Inactividad y Limpieza (`#timeoutActivate` y `#executeAction`)

```mermaid
sequenceDiagram
    autonumber
    participant Timer as Node.js Event Loop (unref)
    participant Core as IAgentController
    participant DB as MongoDB (iAgentService)
    participant FS as Sistema de Archivos (../../logs)

    Note over Core: Sesión iniciada: activity[id] = true
    Timer->>Core: Expira TIMEOUT ms -> #executeAction(id)
    alt activity[id] === true (Hubo actividad en el periodo)
        Core->>Core: activity[id] = false
        Core->>Core: Reprogramar #timeoutActivate(id, TIMEOUT)
    else activity[id] === false (Inactividad confirmada o closureNotify)
        Core->>Core: Limpiar memoria (delete model, history, mode, resum, activity, GROQ...)
        Core->>Core: Registrar id en expiredSessions (FIFO máx EXPIREDSESSIONARRAYLENGTH)
        Core->>DB: selectOneConfigEntry('action', ['sessionId'], [id]) || []
        Core->>DB: updateConfigEntry(enabled: false, finish_date: new Date(), action)
        Core->>DB: selectAllDataEntry('all', ['sessionId'], [id])
        DB-->>Core: sessionDocs
        opt sessionDocs.length > 0
            Core->>FS: fs.writeFile('../../logs/<id>.txt', JSON.stringify(sessionDocs))
        end
    end
```

---

## 5. Métodos Privados (`#`)

| Método Privado | Firma | Descripción Detallada |
| :--- | :--- | :--- |
| `#runChat` | `async (params)` | Abstrae la inferencia conversacional. Si `GRAPHICS_POOL === true`, traduce `params` al formato OpenAI (`this.litellm.chat.completions.create`) pasando `extra_body: { options }`. En caso contrario, delega directamente en `this.ollama.chat(params)`. |
| `#runGenerate` | `async (params)` | Abstrae la inferencia de completado único. Si `GRAPHICS_POOL === true`, convierte `system` y `prompt` en un arreglo `messages` de dos elementos y llama a `this.litellm.chat.completions.create`. En caso contrario, llama a `this.ollama.generate(params)`. |
| `#executeAction` | `async (id, reason)` | Ejecuta la lógica de expiración/cierre. Si `this.activity[id] === true`, la cambia a `false` y renueva el temporizador (doble paso de gracia). Si es `false`, borra todas las claves de la sesión en memoria (incluyendo `this.GROQ[id]`), añade `id` a `expiredSessions`, actualiza `AI_Config` usando `[id]` con respaldo `|| []` y exporta todos los documentos de `AI_Data` a `../../logs/<safeId>.txt`. |
| `#detectOllamaConfig` | `()` | Calcula el tamaño de ventana de contexto (`num_ctx`) en función de `VRAM_GB`: `<= 4` devuelve `{ num_ctx: 2048 }`, `<= 8` devuelve `{ num_ctx: 4096 }`, y `> 8` devuelve `{ num_ctx: 16384 }`. |
| `#timeoutActivate` | `(id, timeMs)` | Crea un `setTimeout` hacia `#executeAction(id)` si no existe uno previo en `this.timers` y llama a `.unref()` para no impedir el apagado limpio del proceso Node.js. |
| `#timeoutCancel` | `(id)` | Cancela con `clearTimeout` y elimina el temporizador asociado a `id` en `this.timers`. |
| `#buildMediumContext` | `async (sessionId, summarizeFn)` | Implementa la compactación progresiva del historial. Cuando los mensajes activos no resumidos alcanzan `MEDIUM_SIZE`, conserva los `Math.floor(MEDIUM_SIZE / 2)` más recientes, resume los anteriores llamando a `summarizeFn` (incorporando el resumen previo `this.resum[sessionId].text`) e inyecta el resultado envuelto en `<conversation_summary>...</conversation_summary>`. |

---

## 6. Referencia de Endpoints Públicos (HTTP)

### 6.1. `initAgent(req, res)`
Inicializa una nueva sesión de agente IA, instancia el cliente LLM correspondiente (`this.litellm` si `GRAPHICS_POOL === true` o `this.ollama` si `GRAPHICS_POOL === false`) y registra la sesión en MongoDB.
* **Parámetros (`req.body`):**
  * `mode` (`string`, **obligatorio**): `'ContextLess'`, `'Normal'`, `'Basic'`, `'Medium'` o `'Advanced'`.
  * `appName` (`string`, **obligatorio**): Identificador de la aplicación cliente.
  * `GROQ` (`boolean`, opcional, defecto `false`): Habilita el uso de GROQ.
  * `model` (`string`, opcional, defecto `DEFAULT_MODEL`): Modelo inicial de la sesión.
* **Validación de cliente:** Comprueba `if (!GRAPHICS_POOL && (this.ollama == null) && (GROQ == false))` antes de registrar en `AI_Config`.
* **Respuesta `200 OK`:** `{ success: true, sessionId: "<timestamp>-<uuid>", message: "Agent initialized successfully" }`.

### 6.2. `createCustomModel(req, res)`
Crea un modelo personalizado en Ollama mediante `ollama.create` y lo asigna como modelo activo de la sesión.
* **Restricción:** Si `GRAPHICS_POOL === true`, lanza inmediatamente `Custom model creation is not supported when running in GRAPHICS_POOL (LiteLLM) mode.`.
* **Parámetros (`req.body`):** `sessionId` (**obligatorio**), `modelName` (**obligatorio**), `from` (opcional, defecto `default_model`), `system` (opcional), `parameters` (opcional).
* **Persistencia:** Recupera `action` y `update_dates` con respaldo `|| []` y actualiza en `AI_Config` los campos `modelName`, `from`, `system_prompt`, `parameters`, `action` y `update_dates`.
* **Respuesta `200 OK`:** `{ success: true, message: "Model created successfully." }`.

### 6.3. `fixModelSystem(req, res)`
Configura en memoria un *System Prompt* y/o parámetros sin crear un modelo físico en Ollama, marcando `this.modelType[sessionId] = 'custom'`.
* **Parámetros (`req.body`):** `sessionId` (**obligatorio**), `system` (opcional, defecto `''`), `parameters` (opcional, defecto `{}`).
* **Optimización de escritura:** Compara `this.modelSystem[sessionId] !== system` y `JSON.stringify(this.parameters[sessionId]) !== JSON.stringify(parameters)`. Solo actualiza MongoDB (`AI_Config`, con respaldo `|| []`) si hubo cambios reales (`fixModelChanged === true`).
* **Respuesta `200 OK`:** `{ success: true, message: "Model fixed successfully." }`.

### 6.4. `sendMessage(req, res)`
Ejecuta un turno de conversación (`type: 'chat'`) o una generación aislada (`type: 'generate'`).
* **Parámetros (`req.body`):** `sessionId` (**obligatorio**), `message` (**obligatorio**, no vacío), `type` (**obligatorio**: `'chat'` | `'generate'`), `promptWrapper` (**obligatorio** si `type === 'generate'`), `model` (opcional, sobreescribe el modelo solo para esa petición).
* **Flujo de ejecución:**
  1. Marca `this.activity[sessionId] = true`, valida que no esté en `this.expiredSessions`, inicializa `this.history[sessionId] = []` si no existe y obtiene `config = this.#detectOllamaConfig()` al inicio para que esté disponible en todos los modos.
  2. Si `type === 'chat'` y `this.modelType[sessionId] === 'custom'`, asegura que `systemPrompt` esté en `this.history[sessionId][0]` y lo guarda en `AI_Data`.
  3. Construye `message2Ollama` según `this.mode[sessionId]` (`ContextLess`, `Basic`, `Medium`, `Advanced`, `Normal` con escalado `NORMAL2MEDIUM`) y guarda el mensaje del usuario en `AI_Data`.
  4. Valida `if (!GRAPHICS_POOL && !this.ollama)` y ejecuta `this.#runChat` o `this.#runGenerate` (interpolando `{{message}}` en `promptWrapper`).
  5. Guarda la respuesta del asistente en `this.history[sessionId]` y en `AI_Data`.
* **Respuesta `200 OK`:** `{ success: true, message: "Message sent successfully", history: [...], answer: "..." }`.

### 6.5. `expiredSessionConsult(req, res)`
Consulta si un `sessionId` figura en `this.expiredSessions`.
* **Parámetros (`req.body`):** `sessionId` (**obligatorio**).
* **Respuesta `200 OK`:** `{ success: true, status: "expired" | "active", msg: "..." }`.

### 6.6. `closureNotify(req, res)`
Cierra definitivamente una lista de sesiones de forma secuencial mediante el **Mutex** `#queue`.
* **Parámetros (`req.body`):** `activeSessionIds` (`Array<string>`, **obligatorio**).
* **Comportamiento:** Encadena la tarea en `this.#queue = task.catch(() => {})` para evitar bloqueos ante errores, establece `this.activity[sessionId] = false` y ejecuta `await this.#executeAction(sessionId, 'Closed by the user')` para cada ID.
* **Respuesta:** `204 No Content` si todas cerraron correctamente, o `500 Internal Server Error` detallando las sesiones fallidas.

---

## 7. Métodos Wrapper de Base de Datos (MongoDB)

Todos los métodos capturan errores de `this.iAgentService` extrayendo `error.cause?.message || error.message`:

| Método | Parámetros | Colección / Operación |
| :--- | :--- | :--- |
| `insertDataEntry(dataEntry)` | `object` | Inserta un mensaje (sistema, usuario o asistente) en `AI_Data`. |
| `insertConfigEntry(configEntry)` | `object` | Inserta la configuración inicial de sesión en `AI_Config`. |
| `updateConfigEntry(fields, values, conditionsFields, conditionsValues)` | `Array, Array, Array, Array` | Actualiza campos en `AI_Config` según condiciones. |
| `selectOneConfigEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Consulta un campo/documento único en `AI_Config`. |
| `selectAllConfigEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Consulta múltiples registros en `AI_Config` ordenados por `sort`. |
| `selectOneDataEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Consulta un registro único en `AI_Data`. |
| `selectAllDataEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Consulta múltiples registros en `AI_Data` (usado al volcar logs). |

---

## 8. Pruebas Unitarias (`node:test`)

```javascript
const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const controller = require('./IAgentController');

function createMockHttp(body = {}) {
    const req = { body };
    const res = {
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        sendStatus(code) { this.statusCode = code; return this; }
    };
    return { req, res };
}

describe('IAgentController - Suite Definitiva de Pruebas Unitarias', () => {

    beforeEach(() => {
        for (const timer of controller.timers.values()) clearTimeout(timer);
        controller.timers.clear();

        controller.activity = { 'sess-1': true };
        controller.expiredSessions = [];
        controller.history = { 'sess-1': [] };
        controller.mode = { 'sess-1': 'Normal' };
        controller.model = { 'sess-1': 'llama3.2:latest' };
        controller.modelType = { 'sess-1': 'default' };
        controller.modelSystem = { 'sess-1': '' };
        controller.parameters = { 'sess-1': {} };
        controller.resum = { 'sess-1': { text: '', count: 0 } };
        controller.GROQ = { 'sess-1': false };
        controller.ollama = {
            chat: mock.fn(async () => ({ message: { content: 'Respuesta chat' } })),
            generate: mock.fn(async () => ({ response: 'Respuesta generate' })),
            create: mock.fn(async () => ({ status: 'success' }))
        };

        controller.iAgentService = {
            insertDataEntry: mock.fn(async () => ({ acknowledged: true })),
            insertConfigEntry: mock.fn(async () => ({ acknowledged: true })),
            updateConfigEntry: mock.fn(async () => ({ modifiedCount: 1 })),
            selectOneConfigEntry: mock.fn(async () => null),
            selectAllDataEntry: mock.fn(async () => [])
        };
    });

    afterEach(() => {
        for (const timer of controller.timers.values()) clearTimeout(timer);
        controller.timers.clear();
        mock.restoreAll();
    });


    # Arquitectura Global del Sistema de Agente IA (Gateway + Core)
# Global AI Agent System Architecture (Gateway + Core)

> **Guía Unificada de Arquitectura / Unified Architecture Guide**  
> **Componentes:** `ApiIAgentController` (API Gateway / BFF) + `IAgentController` (Core AI Engine)  
> **Stack:** Node.js, HTTP/REST, Ollama / LiteLLM Pool, MongoDB

---

## 🇪🇸 VERSIÓN EN ESPAÑOL

### 1. Visión General de la Arquitectura
El sistema está diseñado bajo una **arquitectura distribuida de dos niveles** que desacopla la exposición pública hacia el navegador/cliente web de la ejecución intensiva de modelos de lenguaje (LLM), la gestión de memoria de sesiones y la persistencia en base de datos:

1. **Capa Gateway / BFF (`ApiIAgentController`):**
   * Actúa como fachada HTTP frente al frontend o aplicaciones cliente.
   * Valida y enruta peticiones REST hacia el microservicio privado (`PRIVATE_AGENT_URL`).
   * Implementa un **período de gracia (*Grace Period*) de 10 segundos** (`GRACE_PERIOD_MS = 10000`) mediante `pendingClosures` (`Map`) para evitar la destrucción prematura de sesiones cuando el usuario recarga la página (`F5`) o navega rápidamente entre vistas.
   * Normaliza errores técnicos del servicio interno en respuestas JSON consistentes.

2. **Capa Core (`IAgentController` - Singleton):**
   * Constituye el motor privado de procesamiento de IA (`PRIVATE_AGENT_URL`).
   * Gestiona el ciclo de vida en memoria de cada sesión (`activity`, `history`, `mode`, `model`, `modelType`, `modelSystem`, `parameters`, `resum`, `GROQ`).
   * Administra temporizadores de inactividad no bloqueantes (`timers` con `.unref()`) y purga recursos al expirar o cerrarse una sesión.
   * Enruta inferencias hacia una instancia local de **Ollama** (`GRAPHICS_POOL = false`) o hacia un clúster de GPUs mediante **LiteLLM** (`GRAPHICS_POOL = true`).
   * Compacta ventanas de contexto largas (`Normal` -> `Medium` con resumen progresivo en `#buildMediumContext`).
   * Serializa cierres concurrentes mediante una cola secuencial (**Mutex** `#queue`) y persiste toda la actividad en MongoDB (`AI_Config` y `AI_Data`), volcando logs en `../../logs/<sessionId>.txt` al cerrar.

---

### 2. Diagrama de Topología y Componentes (Mermaid)

```mermaid
flowchart LR
    Client["Cliente Web / App<br/>(Browser / Frontend)"]

    subgraph PublicServer["Servidor Público (App Server)"]
        GW["ApiIAgentController<br/>(Gateway / BFF)"]
        GP["pendingClosures (Map)<br/>Grace Period: 10s"]
        GW <--> GP
    end

    subgraph PrivateServer["Microservicio Privado (PRIVATE_AGENT_URL)"]
        CORE["IAgentController<br/>(Core Singleton)"]
        MEM["Estado en Memoria<br/>(history, mode, timers, #queue)"]
        CORE <--> MEM
    end

    subgraph Storage["Persistencia y Auditoría"]
        DB[("MongoDB<br/>AI_Config & AI_Data")]
        LOGS["Sistema de Archivos<br/>../../logs/&lt;sessionId&gt;.txt"]
    end

    subgraph Inference["Motores de Inferencia LLM"]
        OLLAMA["Ollama Local<br/>(GRAPHICS_POOL = false)"]
        LITELLM["LiteLLM Proxy / GPU Pool<br/>(GRAPHICS_POOL = true)"]
    end

    Client -- "HTTPS / REST / sendBeacon" --> GW
    GW -- "HTTP Internal (fetch)" --> CORE
    CORE -- "iAgentService (CRUD)" --> DB
    CORE -- "Export on Close" --> LOGS
    CORE -- "SDK Ollama" --> OLLAMA
    CORE -- "OpenAI SDK" --> LITELLM
```

---

### 3. Matriz de Comunicación entre Capas (Endpoints)

| Operación | Endpoint Gateway (`ApiIAgentController`) | Endpoint Core (`IAgentController`) | Flujo y Responsabilidad |
| :--- | :--- | :--- | :--- |
| **Iniciar Sesión** | `POST /init-agent` (`initAgent`) | `POST /init-agent` (`initAgent`) | Gateway asigna defaults (`NormalDB`, `NotDefinedApp`). Core genera `<timestamp>-<uuid>`, inicia timer de inactividad, instancia Ollama o LiteLLM y registra `AI_Config`. |
| **Crear Modelo** | `POST /create-custom-model` (`createCustomModel`) | `POST /create-custom-model` (`createCustomModel`) | Gateway reenvía parámetros. Core bloquea si `GRAPHICS_POOL === true`; si es `false`, ejecuta `ollama.create` y actualiza `AI_Config`. |
| **Fijar System Prompt** | `POST /fix-model-system` (`fixModelSystem`) | `POST /fix-model-system` (`fixModelSystem`) | Core marca `modelType = 'custom'`, guarda `system` y `parameters` en memoria y actualiza `AI_Config` solo si hubo cambios reales. |
| **Enviar Mensaje** | `POST /send-message` (`sendMessage`) | `POST /send-message` (`sendMessage`) | Core valida sesión activa, construye contexto (`ContextLess`, `Basic`, `Medium`, `Normal`), persiste en `AI_Data`, ejecuta `#runChat` / `#runGenerate` y devuelve `answer`. |
| **Consultar Expiración** | `POST /expired-session-consult` (`expiredSessionConsult`) | `POST /expired-session-consult` (`expiredSessionConsult`) | Core verifica si `sessionId` está en `expiredSessions` y devuelve `status: 'expired' | 'active'`. |
| **Notificar Cierre** | `POST /closure-notify` (`closureNotify`) | `POST /closure-notify` (`closureNotify`) | Gateway programa `setTimeout` de 10s en `pendingClosures` y responde `204` inmediato. Al vencer, llama a Core, que encola el cierre en `#queue` (Mutex), limpia memoria y exporta log `.txt`. |
| **Cancelar Cierre** | `POST /closure-cancel` (`closureCancel`) | *(No requiere llamada a Core)* | Ejecutado íntegramente en Gateway: cancela el `setTimeout` activo en `pendingClosures` si el usuario vuelve antes de 10s. |

---

### 4. Flujos Críticos de Extremo a Extremo (Mermaid)

#### 4.1. Flujo de Inferencia Conversacional (`sendMessage`)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend
    participant GW as ApiIAgentController
    participant CORE as IAgentController
    participant DB as MongoDB
    participant LLM as Ollama / LiteLLM

    UI->>GW: POST /send-message { sessionId, message, type }
    GW->>CORE: POST /api/send-message
    CORE->>CORE: Verificar activity[sessionId] & !expiredSessions
    CORE->>CORE: config = #detectOllamaConfig() (según OLLAMA_VRAM_GB)
    opt type === 'chat' && modelType === 'custom'
        CORE->>CORE: Asegurar systemPrompt en history[sessionId][0]
        CORE->>DB: insertDataEntry(role: 'system')
    end
    CORE->>CORE: Construir ventana según mode (Normal / Basic / Medium...)
    CORE->>DB: insertDataEntry(role: 'user')
    alt GRAPHICS_POOL === true
        CORE->>LLM: litellm.chat.completions.create()
    else GRAPHICS_POOL === false
        CORE->>LLM: ollama.chat() o ollama.generate()
    end
    LLM-->>CORE: Respuesta del modelo
    CORE->>DB: insertDataEntry(role: 'assistant')
    CORE-->>GW: 200 OK { success: true, history, answer }
    GW-->>UI: 200 OK { success: true, message, answer, status: 200 }
```

#### 4.2. Cierre Diferido con *Grace Period* vs. Recarga de Página (`F5`)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend
    participant GW as ApiIAgentController
    participant CORE as IAgentController
    participant DB as MongoDB
    participant FS as Logs (../../logs)

    UI->>GW: pagehide -> POST /closure-notify { activeSessionIds: ["s1"] }
    GW->>GW: pendingClosures.set("s1", setTimeout(10s))
    GW-->>UI: 204 No Content (Respuesta inmediata)

    alt Caso A: Usuario recarga la página antes de 10s
        UI->>GW: load -> POST /closure-cancel { activeSessionIds: ["s1"] }
        GW->>GW: clearTimeout("s1") & pendingClosures.delete("s1")
        GW-->>UI: 200 OK { cancelledIds: ["s1"] }
        Note over CORE: Sesión "s1" intacta en Core
    else Caso B: Usuario abandona definitivamente (> 10s)
        GW->>CORE: Timer expira -> POST /api/closure-notify { activeSessionIds: ["s1"] }
        CORE->>CORE: Encolar en #queue (Mutex secuencial)
        CORE->>CORE: #executeAction("s1", "Closed by the user")
        CORE->>CORE: Purgar memoria + añadir "s1" a expiredSessions
        CORE->>DB: updateConfigEntry(enabled: false, finish_date)
        CORE->>DB: selectAllDataEntry("s1")
        CORE->>FS: Guardar ../../logs/s1.txt
        CORE-->>GW: 204 No Content
    end
```

---

### 5. Guía Consolidada de Variables de Entorno (`.env`)

#### Servidor Gateway (`ApiIAgentController`)
```env
HOST_IAGENT=127.0.0.1
PORT_IAGENT=4500
```

#### Microservicio Core (`IAgentController`)
```env
# Conexión Ollama Local
HOST_OLLAMA=127.0.0.1
PORT_OLLAMA=11434
OLLAMA_VRAM_GB=8
DEFAULT_MODEL=llama3.2:latest

# Pool de GPUs (LiteLLM)
GRAPHICS_POOL=false
LITELLM_URL=http://localhost:4000/v1
LITELLM_MASTER_KEY=sk-your-master-key

# Gestión de Ventana de Contexto y Sesiones
TIMEOUT=999999
BASIC_SIZE=32
NORMAL2MEDIUM=48
MEDIUM_SIZE=24
MEDIUM2ADVANCED=128
ADVANCED_SIZE=24
EXPIRED_SESSION_ARRAY_LENGTH=99999
```

---

### 6. Consideraciones de Despliegue y Escalabilidad
* **Afinidad de Sesión (*Sticky Sessions*):** Dado que tanto `pendingClosures` (Gateway) como `history`, `activity` y `timers` (Core) residen en la memoria del proceso Node.js, si se escala horizontalmente con múltiples réplicas o PM2 en modo *cluster*, es obligatorio configurar *Sticky Sessions* por `sessionId` o migrar el estado volátil a **Redis**.
* **Seguridad de Red:** El puerto `PORT_IAGENT` (`4500`) debe permanecer inaccesible desde Internet (aislado en red interna/Docker/VPC) para que únicamente `ApiIAgentController` pueda invocarlo.
* **Limpieza de Disco (`../../logs`):** Cada sesión cerrada genera un archivo `.txt` con el volcado JSON de `AI_Data`. Se recomienda configurar una tarea programada (*cron* o *logrotate*) o sincronización a almacenamiento en la nube para evitar saturación de disco.

---
