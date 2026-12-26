# NodeJS-Express-Intelligence-Agent-Testing-Project

# Technical Documentation: `IAgentController` (Core AI Agent Module - English)

## 1. Overview
`IAgentController` (exported as a **Singleton** instance) serves as the core processing engine of the private Artificial Intelligence microservice (`PRIVATE_AGENT_URL`). Unlike the gateway controller (`ApiIAgentController`), this module maintains in-memory session state, enforces unconditional MongoDB persistence via `iAgentService`, orchestrates dynamic context window strategies, and executes inference against local (**Ollama**) or remote (**GROQ**) LLM engines.

### Key Responsibilities
* **Session State & Lifecycle Management:** Tracks session activity (`this.activity`), enforces expiration policies (`this.expiredSessions`), safely initializes conversation arrays (`this.history`), and retains full interaction histories.
* **Dynamic Context Window Management:** Supports multiple memory strategies (`ContextLess`, `Basic`, `Medium`, `Advanced`, `Normal`) featuring automatic mode escalation (`NORMAL2MEDIUM`) and iterative LLM-based summarization.
* **Multi-Mode Inference (`chat` vs `generate`):** Injects *System Prompts* for custom models (`custom`), interpolates prompt templates (`promptWrapper`), and eagerly resolves context window configuration (`num_ctx`) at the start of every request.
* **Concurrency-Safe Session Closure (Mutex):** Implements a Promise-based sequential execution queue (`#queue`) inside `closureNotify` to eliminate race conditions.
* **Persistence Abstraction Layer (DAO Wrappers):** Standardized wrapper methods for CRUD operations against MongoDB data and configuration collections. All operating modes persist unconditionally to the database.

---

## 2. Internal State & Class Properties

`IAgentController` operates over session-indexed state maps (`Record<sessionId, T>`):

| Property | Type | Description |
| :--- | :--- | :--- |
| `activity` | `Record<string, boolean>` | Activity registry per session. Set to `true` on message activity and `false` upon closure. |
| `expiredSessions` | `Array<string>` | List of session IDs terminated due to inactivity or explicit user closure. |
| `history` | `Record<string, Array<Message>>` | Complete conversation message log (`{ role, content }`). |
| `mode` | `Record<string, string>` | Active context management mode (`ContextLess`, `Basic`, `Medium`, `Advanced`, `Normal`). |
| `model` | `Record<string, string>` | Default LLM model identifier assigned to the session. |
| `modelType` | `Record<string, string>` | Model classification (`'custom'` or base). When `'custom'`, enforces *System Prompt* injection. |
| `modelSystem` | `Record<string, string>` | System instructions (*System Prompt*) bound to the session. |
| `parameters` | `Record<string, object>` | Inference hyperparameters (e.g., `temperature`, `top_p`). |
| `GROQ` | `Record<string, boolean>` | Boolean flag determining whether Ollama (`false`) or GROQ (`true`) handles inference. |
| `ollama` | `OllamaClient` | Initialized Ollama SDK client instance. |
| `iAgentService` | `IAgentService` | Underlying database access service (MongoDB). |
| `#queue` | `Promise<void>` | Private field acting as a sequential Mutex pointer for closure jobs. |

---

## 3. Sequence Diagrams (Mermaid)

### 3.1. `sendMessage` Flow (Validation, Context Building, Inference & Persistence)

```mermaid
sequenceDiagram
    autonumber
    participant Gateway as ApiIAgentController
    participant Core as IAgentController
    participant DB as iAgentService (MongoDB)
    participant Ollama as LLM Engine (Ollama)

    Gateway->>Core: POST /send-message { sessionId, message, type, promptWrapper, model }
    Core->>Core: Validate mandatory fields, session activity & expiration
    Core->>Core: Initialize history[sessionId] = [] if missing & resolve config = #detectOllamaConfig()
    
    opt type === 'chat' && modelType === 'custom'
        Core->>Core: Inject/update systemPrompt at history[sessionId][0]
        Core->>DB: insertDataEntry(systemPrompt)
    end

    Core->>Core: history[sessionId].push({ role: 'user', content: message })

    Note over Core: Build message2Ollama according to this.mode[sessionId]
    alt Mode 'Medium'
        Core->>Core: #buildMediumContext()
        Core->>Ollama: #runGenerate() with config.num_ctx -> Summarize older messages
        Ollama-->>Core: Condensed summary
    else Mode 'Normal'
        Core->>Core: Copy full history & check NORMAL2MEDIUM threshold
    else Mode 'Basic' / 'ContextLess'
        Core->>Core: Slice last BASIC_SIZE messages (preserving system) or latest message only
    end

    Core->>DB: insertDataEntry(userMessage)

    alt !GROQ[sessionId]
        alt type === 'chat'
            Core->>Ollama: #runChat({ model, messages: message2Ollama, options: { num_ctx } })
            Ollama-->>Core: responseOllama.message.content
        else type === 'generate'
            Core->>Core: Interpolate {{message}} in promptWrapper
            Core->>Ollama: #runGenerate({ model, system, prompt, options: { num_ctx } })
            Ollama-->>Core: responseOllama.response
        end
    end

    Core->>Core: history[sessionId].push({ role: 'assistant', content: textResponse })
    Core->>DB: insertDataEntry(assistantMessage)
    Core-->>Gateway: 200 OK { success: true, history, answer }
```

### 3.2. Sequential Queue (Mutex) in `closureNotify`
Demonstrates how `#queue` serializes concurrent closure HTTP requests to prevent race conditions and isolate individual failures.

```mermaid
sequenceDiagram
    autonumber
    participant Req1 as Closure Request 1 [sess-A]
    participant Req2 as Closure Request 2 [sess-B]
    participant Core as IAgentController (#queue)

    Note over Core: Initial state: #queue = Promise.resolve()

    Req1->>Core: POST /closure-notify ["sess-A"]
    Core->>Core: task1 = #queue.then(...)
    Core->>Core: #queue = task1.catch(() => {})
    
    Req2->>Core: POST /closure-notify ["sess-B"] (Arrives concurrently)
    Core->>Core: task2 = task1.then(...) (Waits for task1)
    Core->>Core: #queue = task2.catch(() => {})

    Core->>Core: Execute #executeAction("sess-A", "Closed by the user")
    Core-->>Req1: 204 No Content

    Note over Core: task1 settles -> task2 unblocks automatically
    Core->>Core: Execute #executeAction("sess-B", "Closed by the user")
    Core-->>Req2: 204 No Content
```

---

## 4. Detailed HTTP Methods Reference

### 4.1. `sendMessage(req, res)`
Processes a conversational turn or single-shot generation, manages context memory, and persists all interaction entries to MongoDB.

#### Input Validations (`req.body`)
1. `sessionId`: Mandatory. Throws `The sessionId is required`.
2. `message`: Mandatory and non-empty (`trim() !== ''`). Throws `The message cannot be empty`.
3. `type`: Mandatory (`'chat'` or `'generate'`). Throws `The type is required`.
4. `promptWrapper`: Mandatory only when `type === 'generate'`. Throws `The promptWrapper is required`.
5. `model`: Optional (defaults to `''`). When `model.trim() !== ''`, temporarily overrides `this.model[sessionId]` **for this single request only**.

#### Lifecycle Validations & Safe Initialization
* **Session Existence:** If `!(sessionId in this.activity)`, throws `Session activity record not found. Please initialize the agent first.`. Otherwise sets `this.activity[sessionId] = true`.
* **Expiration Check:** If `this.expiredSessions.includes(sessionId)`, throws `Session has expired`.
* **Eager Initialization:** Guarantees `if (!this.history[sessionId]) this.history[sessionId] = [];` and resolves `const config = this.#detectOllamaConfig();` prior to any history array mutation or context summarization.

#### Context Management Modes (`this.mode[sessionId]`)
*All modes unconditionally persist system, user, and assistant messages to MongoDB via `this.insertDataEntry()`.*

* **`ContextLess`:** Forwards only the latest user message (`slice(-1)`), discarding prior conversation turns.
* **`Basic`:** Forwards the last `BASIC_SIZE` messages. If index `0` holds a `system` message, it is always preserved as the first element.
* **`Medium`:** Invokes private method `#buildMediumContext`, supplying an async summarizer callback that calls `#runGenerate` with `temperature: 0.2` and `num_ctx: config.num_ctx` to progressively condense older messages.
* **`Advanced`:** *(Work in Progress / Placeholder)* Appends to history and persists to DB; advanced context extraction logic is pending implementation.
* **`Normal` (and `default`):** Forwards the entire history (`[...this.history[sessionId]]`). When `this.history[sessionId].length >= NORMAL2MEDIUM`, automatically upgrades `this.mode[sessionId] = 'Medium'` for subsequent turns.

#### Inference Execution
* **Chat (`type === 'chat'`):** Calls `this.#runChat` with `message2Ollama` and `num_ctx: config.num_ctx`.
* **Generate (`type === 'generate'`):** Replaces the `{{message}}` placeholder inside `promptWrapper` with the user message, passes `this.modelSystem[sessionId]` via the `system` parameter, and invokes `this.#runGenerate`.
* **GROQ (`Boolean(this.GROQ[sessionId]) === true`):** *(Pending implementation - `ToDo`)*.

#### HTTP Responses
* **`200 OK`:**
  ```json
  {
    "success": true,
    "message": "Message sent successfully",
    "history": [
      { "role": "user", "content": "Hello" },
      { "role": "assistant", "content": "Hi! How can I help you?" }
    ],
    "answer": "Hi! How can I help you?"
  }
  ```
* **`500 Internal Server Error`:**
  ```json
  {
    "success": false,
    "error": "Error in Intelligence Agent Module Failed to send the message",
    "details": "..."
  }
  ```

---

### 4.2. `expiredSessionConsult(req, res)`
Checks whether a session has been flagged as expired due to inactivity.

* **Request Body (`req.body`):** `{ sessionId: string }` (mandatory).
* **Expired Session Response (`200 OK`):**
  ```json
  {
    "success": true,
    "status": "expired",
    "msg": "A lack of activity has been detected and the session has been closed; you must start over."
  }
  ```
* **Active Session Response (`200 OK`):**
  ```json
  {
    "success": true,
    "msg": "",
    "status": "active"
  }
  ```

---

### 4.3. `closureNotify(req, res)`
Executes permanent termination for an array of session IDs using a sequential execution queue (**Mutex**) to prevent race conditions.

* **Request Body (`req.body`):** `{ activeSessionIds: Array<string> }` (mandatory).
* **Concurrency Mechanism (`#queue`):**
  * Chains each incoming job onto `this.#queue = this.#queue.then(...)`.
  * Attaches `.catch(() => {})` when updating `#queue` to ensure a rejected task never poisons the global queue chain for subsequent requests.
  * Iterates sequentially through `activeSessionIds`, sets `this.activity[sessionId] = false`, and awaits `this.#executeAction(sessionId, 'Closed by the user')`.
  * Collects per-session errors into `failedSessions` so all sessions are attempted before throwing an aggregated error.
* **HTTP Responses:** `204 No Content` on full success, or `500 Internal Server Error` if one or more sessions fail.

---

## 5. Persistence Methods (Database Wrappers)

All database helper methods delegate execution to `this.iAgentService`, unwrapping root causes (`error.cause?.message || error.message`) and rethrowing standardized errors:

| Method | Parameters | Description |
| :--- | :--- | :--- |
| `insertDataEntry(dataEntry)` | `dataEntry: object` | Inserts an interaction record (system, user, or assistant message) into the data collection. |
| `insertConfigEntry(configEntry)` | `configEntry: object` | Inserts a new session or model configuration entry. |
| `updateConfigEntry(fields, values, conditionsFields, conditionsValues)` | `Array, Array, Array, Array` | Updates specific configuration fields matching the given filter conditions. |
| `selectOneConfigEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Queries a single configuration document/field. |
| `selectAllConfigEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Queries multiple configuration records with optional sorting (`sort`). |
| `selectOneDataEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Queries a single history/data record. |
| `selectAllDataEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Queries multiple history/data records with optional sorting (`sort`). |

---

## 6. Pending Implementations (`ToDo`)

* **`Advanced` Context Mode (`case 'Advanced':`):** Implement context extraction/selection logic for `message2Ollama`.
* **Dynamic GPU Selection (`type === 'generate'`):** Configure `OLLAMA_URL` and `VRAM_GB` environment variables based on target GPU selection.
* **GROQ Integration:** Implement the `else` branch in `sendMessage` when `this.GROQ[sessionId]` evaluates to `true`.

---

## 7. Unit Tests (`node:test`)

Because `IAgentController` is exported as a Singleton (`module.exports = new IAgentController()`), tests hydrate the instance state in `beforeEach` and mock `iAgentService` along with internal methods.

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

describe('IAgentController (Core Module) - Unit Test Suite', () => {

    beforeEach(() => {
        // Hydrate Singleton state before each test
        controller.activity = { 'sess-1': true };
        controller.expiredSessions = [];
        controller.history = { 'sess-1': [] };
        controller.mode = { 'sess-1': 'Normal' };
        controller.model = { 'sess-1': 'llama3' };
        controller.modelType = { 'sess-1': 'base' };
        controller.modelSystem = { 'sess-1': 'You are a helpful assistant.' };
        controller.parameters = { 'sess-1': { temperature: 0.7 } };
        controller.GROQ = { 'sess-1': false };
        controller.ollama = {}; // Mock initialized client

        // Mock database service
        controller.iAgentService = {
            insertDataEntry: mock.fn(async () => ({ acknowledged: true }))
        };
    });

    afterEach(() => {
        mock.restoreAll();
    });

    describe('sendMessage() - Validations & Persistence', () => {
        it('should fail with 500 if sessionId is missing', async () => {
            const { req, res } = createMockHttp({ message: 'Hello', type: 'chat' });
            await controller.sendMessage(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'The sessionId is required');
        });

        it('should fail with 500 if type is generate and promptWrapper is missing', async () => {
            const { req, res } = createMockHttp({
                sessionId: 'sess-1',
                message: 'Summarize this',
                type: 'generate'
            });
            await controller.sendMessage(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'The promptWrapper is required');
        });

        it('should reject requests when session is in expiredSessions', async () => {
            controller.expiredSessions.push('sess-1');
            const { req, res } = createMockHttp({
                sessionId: 'sess-1',
                message: 'Hello',
                type: 'chat'
            });
            await controller.sendMessage(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'Session has expired');
        });
    });

    describe('expiredSessionConsult()', () => {
        it('should return status "expired" when session is expired', async () => {
            controller.expiredSessions = ['sess-exp'];
            const { req, res } = createMockHttp({ sessionId: 'sess-exp' });
            await controller.expiredSessionConsult(req, res);

            assert.equal(res.statusCode, 200);
            assert.equal(res.body.status, 'expired');
            assert.match(res.body.msg, /lack of activity/);
        });

        it('should return status "active" when session is active', async () => {
            const { req, res } = createMockHttp({ sessionId: 'sess-1' });
            await controller.expiredSessionConsult(req, res);

            assert.equal(res.statusCode, 200);
            assert.equal(res.body.status, 'active');
            assert.equal(res.body.msg, '');
        });
    });

    describe('closureNotify() - Sequential Queue (Mutex)', () => {
        it('should validate that activeSessionIds is an Array', async () => {
            const { req, res } = createMockHttp({ activeSessionIds: 'not-an-array' });
            await controller.closureNotify(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'The Array activeSessionIds is required');
        });
    });
});
```




=======================================================================================



# Documentación Técnica: `IAgentController` (Módulo Core del Agente IA - Español)

## 1. Descripción General
`IAgentController` (exportado como instancia **Singleton**) constituye el núcleo de procesamiento del microservicio privado de Inteligencia Artificial (`PRIVATE_AGENT_URL`). A diferencia del controlador *gateway* (`ApiIAgentController`), este módulo mantiene el estado en memoria de las sesiones activas, gestiona la persistencia obligatoria en MongoDB mediante `iAgentService`, orquesta los distintos modos de ventana de contexto y ejecuta las inferencias contra motores LLM locales (**Ollama**) o remotos (**GROQ**).

### Responsabilidades Principales
* **Validación y Control de Estado de Sesión:** Verificación de actividad (`this.activity`), detección de sesiones expiradas (`this.expiredSessions`), inicialización segura del historial (`this.history`) y mantenimiento de toda la conversación.
* **Gestión de Ventana de Contexto Dinámica:** Soporte para múltiples estrategias de memoria (`ContextLess`, `Basic`, `Medium`, `Advanced`, `Normal`) con degradación automática (`NORMAL2MEDIUM`) y resumen iterativo mediante LLM.
* **Inferencia Multi-Modo (`chat` vs `generate`):** Inyección de *System Prompts* para modelos personalizados (`custom`), interpolación de plantillas (`promptWrapper`) y ajuste dinámico de ventana de contexto (`num_ctx`) disponible desde el inicio de cada petición.
* **Concurrencia Segura en Cierres (Mutex):** Implementación de una cola secuencial basada en promesas (`#queue`) en `closureNotify` para prevenir condiciones de carrera (*race conditions*).
* **Capa de Abstracción de Persistencia (DAO Wrapper):** Métodos envoltorio (*wrappers*) estandarizados para operaciones CRUD sobre colecciones de datos y configuración en MongoDB. Todos los modos persisten de forma incondicional.

---

## 2. Estado Interno y Propiedades de la Clase

`IAgentController` opera sobre las siguientes estructuras de estado indexadas por `sessionId`:

| Propiedad | Tipo | Descripción |
| :--- | :--- | :--- |
| `activity` | `Record<string, boolean>` | Registro de actividad por sesión. Se marca en `true` en cada mensaje y `false` al cerrar. |
| `expiredSessions` | `Array<string>` | Lista de IDs de sesiones cerradas por inactividad o por el usuario. |
| `history` | `Record<string, Array<Message>>` | Historial completo de mensajes (`{ role, content }`) de la conversación. |
| `mode` | `Record<string, string>` | Modo de gestión de contexto activo (`ContextLess`, `Basic`, `Medium`, `Advanced`, `Normal`). |
| `model` | `Record<string, string>` | Nombre del modelo LLM asignado por defecto a la sesión. |
| `modelType` | `Record<string, string>` | Tipo de modelo (`'custom'` o base). Si es `'custom'`, fuerza la inyección del *System Prompt*. |
| `modelSystem` | `Record<string, string>` | Instrucciones de sistema (*System Prompt*) asociadas a la sesión. |
| `parameters` | `Record<string, object>` | Hiperparámetros de inferencia (ej. `temperature`, `top_p`). |
| `GROQ` | `Record<string, boolean>` | Flag booleano que determina si se usa Ollama (`false`) o GROQ (`true`). |
| `ollama` | `OllamaClient` | Instancia del cliente SDK de Ollama. |
| `iAgentService` | `IAgentService` | Servicio subyacente de acceso a base de datos (MongoDB). |
| `#queue` | `Promise<void>` | Propiedad privada que actúa como *Mutex* secuencial para operaciones de cierre. |

---

## 3. Diagramas de Secuencia (Mermaid)

### 3.1. Flujo de `sendMessage` (Validación, Contexto, Inferencia y Persistencia)

```mermaid
sequenceDiagram
    autonumber
    participant Gateway as ApiIAgentController
    participant Core as IAgentController
    participant DB as iAgentService (MongoDB)
    participant Ollama as Motor LLM (Ollama)

    Gateway->>Core: POST /send-message { sessionId, message, type, promptWrapper, model }
    Core->>Core: Validar campos obligatorios, actividad y expiración
    Core->>Core: Inicializar history[sessionId] = [] si no existe y obtener config = #detectOllamaConfig()
    
    opt type === 'chat' && modelType === 'custom'
        Core->>Core: Inyectar/actualizar systemPrompt en history[sessionId][0]
        Core->>DB: insertDataEntry(systemPrompt)
    end

    Core->>Core: history[sessionId].push({ role: 'user', content: message })

    Note over Core: Construcción de message2Ollama según this.mode[sessionId]
    alt Modo 'Medium'
        Core->>Core: #buildMediumContext()
        Core->>Ollama: #runGenerate() con config.num_ctx -> Resumir mensajes antiguos
        Ollama-->>Core: Resumen condensado
    else Modo 'Normal'
        Core->>Core: Copiar historial completo y evaluar umbral NORMAL2MEDIUM
    else Modo 'Basic' / 'ContextLess'
        Core->>Core: Recortar últimos BASIC_SIZE mensajes (preservando system) o solo el último
    end

    Core->>DB: insertDataEntry(userMessage)

    alt !GROQ[sessionId]
        alt type === 'chat'
            Core->>Ollama: #runChat({ model, messages: message2Ollama, options: { num_ctx } })
            Ollama-->>Core: responseOllama.message.content
        else type === 'generate'
            Core->>Core: Reemplazar {{message}} en promptWrapper
            Core->>Ollama: #runGenerate({ model, system, prompt, options: { num_ctx } })
            Ollama-->>Core: responseOllama.response
        end
    end

    Core->>Core: history[sessionId].push({ role: 'assistant', content: textResponse })
    Core->>DB: insertDataEntry(assistantMessage)
    Core-->>Gateway: 200 OK { success: true, history, answer }
```

### 3.2. Cola Secuencial (Mutex) en `closureNotify`
Ilustra cómo `#queue` serializa múltiples peticiones simultáneas de cierre para evitar condiciones de carrera y aislar fallos individuales.

```mermaid
sequenceDiagram
    autonumber
    participant Req1 as Petición Cierre 1 [sess-A]
    participant Req2 as Petición Cierre 2 [sess-B]
    participant Core as IAgentController (#queue)

    Note over Core: Estado inicial: #queue = Promise.resolve()

    Req1->>Core: POST /closure-notify ["sess-A"]
    Core->>Core: task1 = #queue.then(...)
    Core->>Core: #queue = task1.catch(() => {})
    
    Req2->>Core: POST /closure-notify ["sess-B"] (Llega en paralelo)
    Core->>Core: task2 = task1.then(...) (Espera a task1)
    Core->>Core: #queue = task2.catch(() => {})

    Core->>Core: Ejecuta #executeAction("sess-A", "Closed by the user")
    Core-->>Req1: 204 No Content

    Note over Core: task1 finaliza -> Se desbloquea task2 automáticamente
    Core->>Core: Ejecuta #executeAction("sess-B", "Closed by the user")
    Core-->>Req2: 204 No Content
```

---

## 4. Referencia Detallada de Métodos HTTP

### 4.1. `sendMessage(req, res)`
Procesa un turno de conversación o generación única, gestiona la memoria y persiste todas las entradas en MongoDB.

#### Validaciones de Entrada (`req.body`)
1. `sessionId`: Obligatorio. Lanza `The sessionId is required`.
2. `message`: Obligatorio y no vacío (`trim() !== ''`). Lanza `The message cannot be empty`.
3. `type`: Obligatorio (`'chat'` o `'generate'`). Lanza `The type is required`.
4. `promptWrapper`: Obligatorio únicamente si `type === 'generate'`. Lanza `The promptWrapper is required`.
5. `model`: Opcional (por defecto `''`). Si `model.trim() !== ''`, sobreescribe temporalmente `this.model[sessionId]` **solo para esta petición**.

#### Validaciones de Ciclo de Vida e Inicialización Segura
* **Existencia de sesión:** Si `!(sessionId in this.activity)`, lanza `Session activity record not found. Please initialize the agent first.`. En caso contrario, marca `this.activity[sessionId] = true`.
* **Expiración:** Si `this.expiredSessions.includes(sessionId)`, lanza `Session has expired`.
* **Inicialización previa:** Garantiza `if (!this.history[sessionId]) this.history[sessionId] = [];` y carga `const config = this.#detectOllamaConfig();` antes de cualquier manipulación de historial o resumen de contexto.

#### Modos de Gestión de Contexto (`this.mode[sessionId]`)
*Todos los modos almacenan incondicionalmente los mensajes de sistema, usuario y asistente en MongoDB mediante `this.insertDataEntry()`.*

* **`ContextLess`:** Envía únicamente el último mensaje del usuario (`slice(-1)`), sin memoria conversacional previa.
* **`Basic`:** Envía los últimos `BASIC_SIZE` mensajes. Si existe un mensaje con `role === 'system'` en la posición `0`, lo preserva siempre como primer elemento.
* **`Medium`:** Invoca el método privado `#buildMediumContext`, utilizando un *callback* asíncrono que llama a `#runGenerate` con `temperature: 0.2` y `num_ctx: config.num_ctx` para resumir progresivamente los mensajes antiguos en español.
* **`Advanced`:** *(En desarrollo / Placeholder)* Almacena el mensaje en historial y BD; pendiente de implementar el algoritmo avanzado de extracción de contexto.
* **`Normal` (y `default`):** Envía el historial completo (`[...this.history[sessionId]]`). Si `this.history[sessionId].length >= NORMAL2MEDIUM`, actualiza automáticamente `this.mode[sessionId] = 'Medium'` para futuras interacciones.

#### Ejecución de Inferencia
* **Chat (`type === 'chat'`):** Llama a `this.#runChat` pasando el arreglo `message2Ollama` y `num_ctx: config.num_ctx`.
* **Generate (`type === 'generate'`):** Sustituye el marcador `{{message}}` dentro de `promptWrapper` por el mensaje del usuario, pasa `this.modelSystem[sessionId]` en el campo `system` y ejecuta `this.#runGenerate`.
* **GROQ (`Boolean(this.GROQ[sessionId]) === true`):** *(Pendiente de implementación - `ToDo`)*.

#### Respuesta HTTP
* **`200 OK`:**
  ```json
  {
    "success": true,
    "message": "Message sent successfully",
    "history": [
      { "role": "user", "content": "Hola" },
      { "role": "assistant", "content": "¡Hola! ¿En qué puedo ayudarte?" }
    ],
    "answer": "¡Hola! ¿En qué puedo ayudarte?"
  }
  ```
* **`500 Internal Server Error`:**
  ```json
  {
    "success": false,
    "error": "Error in Intelligence Agent Module Failed to send the message",
    "details": "..."
  }
  ```

---

### 4.2. `expiredSessionConsult(req, res)`
Verifica si una sesión ha sido marcada como expirada por inactividad.

* **Cuerpo de la petición (`req.body`):** `{ sessionId: string }` (obligatorio).
* **Respuesta Sesión Expirada (`200 OK`):**
  ```json
  {
    "success": true,
    "status": "expired",
    "msg": "A lack of activity has been detected and the session has been closed; you must start over."
  }
  ```
* **Respuesta Sesión Activa (`200 OK`):**
  ```json
  {
    "success": true,
    "msg": "",
    "status": "active"
  }
  ```

---

### 4.3. `closureNotify(req, res)`
Procesa el cierre definitivo de una lista de sesiones utilizando una cola secuencial (**Mutex**) para evitar condiciones de carrera.

* **Cuerpo de la petición (`req.body`):** `{ activeSessionIds: Array<string> }` (obligatorio).
* **Mecanismo de Concurrencia (`#queue`):**
  * Encadena cada petición a `this.#queue = this.#queue.then(...)`.
  * Añade `.catch(() => {})` al actualizar `#queue` para garantizar que un error en una petición no deje la cola en estado *rejected* bloqueando peticiones posteriores.
  * Itera secuencialmente sobre `activeSessionIds`, establece `this.activity[sessionId] = false` y ejecuta `await this.#executeAction(sessionId, 'Closed by the user')`.
  * Si alguna sesión falla al cerrarse, continúa procesando las restantes y al final lanza un error agregado con todas las sesiones fallidas.
* **Respuesta HTTP:** `204 No Content` si todas cerraron correctamente, o `500 Internal Server Error` si ocurrió algún fallo.

---

## 5. Métodos de Persistencia (Wrappers de Base de Datos)

Todos los métodos de base de datos delegan la ejecución en `this.iAgentService`, capturando errores de bajo nivel (`error.cause?.message || error.message`) y relanzándolos con contexto estandarizado:

| Método | Parámetros | Descripción |
| :--- | :--- | :--- |
| `insertDataEntry(dataEntry)` | `dataEntry: object` | Inserta un registro de interacción (mensaje de sistema, usuario o asistente) en la colección de datos. |
| `insertConfigEntry(configEntry)` | `configEntry: object` | Inserta un nuevo registro de configuración de sesión o modelo. |
| `updateConfigEntry(fields, values, conditionsFields, conditionsValues)` | `Array, Array, Array, Array` | Actualiza campos específicos de configuración filtrando por condiciones. |
| `selectOneConfigEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Consulta un único documento/campo de configuración. |
| `selectAllConfigEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Consulta múltiples registros de configuración con soporte de ordenamiento (`sort`). |
| `selectOneDataEntry(field, conditionsFields, conditionsValues)` | `string, Array, Array` | Consulta un único registro de historial/datos. |
| `selectAllDataEntry(field, conditionsFields, conditionsValues, sort)` | `string, Array, Array, object` | Consulta múltiples registros de historial/datos con soporte de ordenamiento (`sort`). |

---

## 6. Implementaciones Pendientes (`ToDo`)

* **Modo `Advanced` (`case 'Advanced':`):** Definir el algoritmo de selección/extracción de contexto en `message2Ollama`.
* **Selección dinámica de GPU (`type === 'generate'`):** Configurar las variables de entorno `OLLAMA_URL` y `VRAM_GB` según la tarjeta gráfica disponible.
* **Integración con GROQ:** Completar la rama `else` en `sendMessage` cuando `this.GROQ[sessionId]` sea verdadero.

---

## 7. Pruebas Unitarias (`node:test`)

Debido a que `IAgentController` se exporta como instancia *Singleton* (`module.exports = new IAgentController()`), las pruebas unitarias hidratan las propiedades de estado de la instancia en `beforeEach` y simulan (`mock.method`) las llamadas a `iAgentService` y los métodos internos.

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

describe('IAgentController (Core Module) - Suite de Pruebas Unitarias', () => {

    beforeEach(() => {
        // Hidratar estado base del Singleton antes de cada prueba
        controller.activity = { 'sess-1': true };
        controller.expiredSessions = [];
        controller.history = { 'sess-1': [] };
        controller.mode = { 'sess-1': 'Normal' };
        controller.model = { 'sess-1': 'llama3' };
        controller.modelType = { 'sess-1': 'base' };
        controller.modelSystem = { 'sess-1': 'Eres un asistente útil.' };
        controller.parameters = { 'sess-1': { temperature: 0.7 } };
        controller.GROQ = { 'sess-1': false };
        controller.ollama = {}; // Simular cliente inicializado

        // Mock del servicio de base de datos
        controller.iAgentService = {
            insertDataEntry: mock.fn(async () => ({ acknowledged: true }))
        };
    });

    afterEach(() => {
        mock.restoreAll();
    });

    describe('sendMessage() - Validaciones y Persistencia', () => {
        it('debe fallar con 500 si falta sessionId', async () => {
            const { req, res } = createMockHttp({ message: 'Hola', type: 'chat' });
            await controller.sendMessage(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'The sessionId is required');
        });

        it('debe fallar con 500 si type es generate y falta promptWrapper', async () => {
            const { req, res } = createMockHttp({
                sessionId: 'sess-1',
                message: 'Resume esto',
                type: 'generate'
            });
            await controller.sendMessage(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'The promptWrapper is required');
        });

        it('debe rechazar peticiones si la sesión está en expiredSessions', async () => {
            controller.expiredSessions.push('sess-1');
            const { req, res } = createMockHttp({
                sessionId: 'sess-1',
                message: 'Hola',
                type: 'chat'
            });
            await controller.sendMessage(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'Session has expired');
        });
    });

    describe('expiredSessionConsult()', () => {
        it('debe retornar status "expired" cuando la sesión está expirada', async () => {
            controller.expiredSessions = ['sess-exp'];
            const { req, res } = createMockHttp({ sessionId: 'sess-exp' });
            await controller.expiredSessionConsult(req, res);

            assert.equal(res.statusCode, 200);
            assert.equal(res.body.status, 'expired');
            assert.match(res.body.msg, /lack of activity/);
        });

        it('debe retornar status "active" cuando la sesión sigue activa', async () => {
            const { req, res } = createMockHttp({ sessionId: 'sess-1' });
            await controller.expiredSessionConsult(req, res);

            assert.equal(res.statusCode, 200);
            assert.equal(res.body.status, 'active');
            assert.equal(res.body.msg, '');
        });
    });

    describe('closureNotify() - Cola Secuencial (Mutex)', () => {
        it('debe validar que activeSessionIds sea un Array', async () => {
            const { req, res } = createMockHttp({ activeSessionIds: 'no-es-array' });
            await controller.closureNotify(req, res);

            assert.equal(res.statusCode, 500);
            assert.equal(res.body.details, 'The Array activeSessionIds is required');
        });
    });
});
```
