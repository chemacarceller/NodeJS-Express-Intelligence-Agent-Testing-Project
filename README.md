# NodeJS-Express-Intelligence-Agent-Testing-Project

# `IAgentController` — Internal Artificial Intelligence Microservice (Ollama / MongoDB)

`IAgentController` is the core processing engine of the internal Artificial Intelligence microservice built with Node.js. Exported as a **Singleton** instance, it directly manages communication with the local inference server (**Ollama**), conversational state and memory allocation, **MongoDB** persistence (`AI_Config` and `AI_Data`), automatic conversation log archiving to disk, and thread-safe session termination via a sequential promise queue (**Mutex**).

---

## 📋 Table of Contents
- [Architecture & Key Features](#-architecture--key-features)
- [Environment Variables](#-environment-variables)
- [In-Memory State Management](#️-in-memory-state-management)
- [Operating Modes & Context Window](#-operating-modes--context-window)
- [Dynamic VRAM Tuning (`num_ctx`)](#-dynamic-vram-tuning-num_ctx)
- [Public API (HTTP Endpoints)](#-public-api-http-endpoints)
- [Private & Internal Methods](#-private--internal-methods)
- [MongoDB Persistence Layer](#-mongodb-persistence-layer)
- [Sequence Diagram (Mermaid)](#-sequence-diagram-mermaid)

---

## 🏗 Architecture & Key Features
* **Singleton Pattern:** Instantiated and exported directly (`module.exports = new IAgentController()`), maintaining shared in-memory state across all incoming HTTP requests.
* **Concurrency Control on Closures (Mutex `#queue`):** Implements a chained promise queue (`Promise.resolve()`) inside `closureNotify` to prevent race conditions when simultaneous closure notifications arrive.
* **Two-Phase Inactivity Expiration (`TIMEOUT`):** Evaluates recent session activity prior to destruction; if active, renews the timer for one more cycle; if idle, frees RAM, updates MongoDB, and dumps the full history to `../../logs/{sessionId}.txt`.
* **Context Binding (`bind`):** All public and database methods are bound to the class instance within the constructor.

---

## ⚙️ Environment Variables

| Environment Variable | Default Value | Description |
| :--- | :--- | :--- |
| `HOST_OLLAMA` | `'127.0.0.1'` | IP address or hostname of the Ollama server. |
| `PORT_OLLAMA` | `'11434'` | Listening port of the Ollama API. |
| `OLLAMA_VRAM_GB` | `4` | Available GPU VRAM in GB (controls the `num_ctx` context window size). |
| `DEFAULT_MODEL` | `'llama3.2:latest'` | Fallback model used when none is specified during initialization. |
| `TIMEOUT` | `999999` (ms) | Session inactivity check interval. |
| `EXPIRED_SESSION_ARRAY_LENGTH` | `99999` | Maximum capacity of the circular buffer storing expired IDs (`this.expiredSessions`). |

---

## 🧠 In-Memory State Management

Each active session identified by `sessionId` maintains an isolated state across the instance dictionary properties:

| Property | Type | Description |
| :--- | :--- | :--- |
| `this.ollama` | `Ollama \| null` | Official Ollama client lazily initialized on demand. |
| `this.model[id]` | `string` | Model name assigned to the session. |
| `this.modelType[id]` | `'default' \| 'custom'` | Indicates whether the session uses the base model or a custom *System Prompt*. |
| `this.modelSystem[id]` | `string` | Active *System Prompt* text for the session. |
| `this.parameters[id]` | `Object` | Inference hyperparameters (e.g., `temperature`, `top_p`, `repeat_penalty`). |
| `this.history[id]` | `Array<Object>` | Full in-memory message history `{ role, content }`. |
| `this.mode[id]` | `string` | Selected history management algorithm for the session. |
| `this.activity[id]` | `boolean` | Recent activity flag (`true` on incoming requests, `false` during expiration checks). |
| `this.timers` | `Map<string, Timeout>` | Map of active timers keyed by `sessionId`. |
| `this.expiredSessions` | `Array<string>` | Circular FIFO array storing the last `EXPIRED_SESSION_ARRAY_LENGTH` closed IDs. |
| `this.GROQ[id]` | `boolean` | Flag reserved for future cloud inference integration (Groq). |

---

## 🎛 Operating Modes & Context Window

The `mode` parameter defined in `initAgent` dictates how `sendMessage` constructs the `message2Ollama` payload during `'chat'` interactions:

| Mode | History Behavior Sent to Ollama |
| :--- | :--- |
| **`ContextLess`** | Stateless interaction. Sends only the latest user message (`slice(-1)`). |
| **`Normal`** *(Default)* | Sends the entire accumulated conversation history (`[...this.history[sessionId]]`). |
| **`Basic`** | Preserves the initial `system` message (if present at index 0) and appends only the **last 16 messages** between user and assistant. |
| **`Medium`** | Retains up to 15 recent messages; upon reaching 16 messages, compacts the oldest 8 via `#buildMediumContext` inside `<conversation_summary>` tags and keeps the newest 8 intact. |
| **`Advanced`** *(WIP)* | Built on top of the `Medium` schema, designed to trigger an extra enrichment summary pass and inject it into the *System Prompt*. |

---

## 🎮 Dynamic VRAM Tuning (`num_ctx`)

The private `#detectOllamaConfig()` helper automatically adjusts the context window size (`num_ctx`) based on `OLLAMA_VRAM_GB` to prevent GPU Out-Of-Memory (OOM) crashes:

* **`VRAM_GB <= 4`:** `num_ctx: 2048` tokens
* **`VRAM_GB <= 8`:** `num_ctx: 4096` tokens
* **`VRAM_GB > 8`:** `num_ctx: 16384` tokens
---

## 📖 Public API (HTTP Endpoints)

### `initAgent(req, res)`
Creates a new session, generates a cryptographically secure identifier (`{timestampBase36}-{crypto.randomUUID()}`), starts the expiration timer, initializes the Ollama client, and logs the session in MongoDB (`AI_Config`).

* **Required Body:**
  ```json
  {
    "mode": "Normal",
    "appName": "appName",
    "GROQ": false,
    "model": "llama3.2:latest"
  }
  ```
* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "sessionId": "m4k9x1-550e8400-e29b-41d4-a716-446655440000",
    "message": "Agent initialized successfully"
  }
  ```

### `createCustomModel(req, res)`
Builds a derived model directly on the Ollama server via `this.ollama.create()` with `stream: false`, binds it to the active session, and updates `AI_Config`.

* **Incoming Body:** `{ "sessionId": "...", "modelName": "my-custom-model", "from": "llama3.2:latest", "system": "...", "parameters": {} }`
* **Response (`200 OK`):** `{ "success": true, "message": "Model created successfully." }`

### `fixModelSystem(req, res)`
Configures model behavior in memory (`this.modelType = 'custom'`, `this.modelSystem`, `this.parameters`) without compiling a new model in Ollama. Only writes to MongoDB if actual changes are detected.

* **Incoming Body:** `{ "sessionId": "...", "system": "...", "parameters": {} }`
* **Response (`200 OK`):** `{ "success": true, "message": "Model fixed successfully." }`

### `sendMessage(req, res)`
Processes an inference request across two interaction types (`type`):
1. **`chat`:** Prepends `systemPrompt` at index 0 of `this.history[sessionId]` (if `modelType === 'custom'` and not already present via `isDeepStrictEqual`), applies the context window algorithm according to `this.mode[sessionId]`, invokes `this.ollama.chat()`, and persists both user and assistant messages to MongoDB (`AI_Data`).
2. **`generate`:** Executes single-turn completion (`this.ollama.generate()`). Requires `promptWrapper` and replaces the `{{message}}` placeholder with the user prompt.

* **Incoming Body:** `{ "sessionId": "...", "message": "Text", "type": "chat", "promptWrapper": "Summarize: {{message}}", "model": "" }`
* **Response (`200 OK`):** `{ "success": true, "message": "Message sent successfully", "history": [], "answer": "Response" }`

### `expiredSessionConsult(req, res)`
Checks whether a `sessionId` exists inside `this.expiredSessions`.

* **Incoming Body:** `{ "sessionId": "..." }`
* **Response (`200 OK`):** `{ "success": true, "status": "expired" | "active", "msg": "..." }`

### `closureNotify(req, res)`
Receives an `activeSessionIds` array and processes orderly session termination through the sequential `#queue` (Mutex). Forces `this.activity[id] = false` and triggers `#executeAction(id)`.

* **Incoming Body:** `{ "activeSessionIds": ["id-1", "id-2"] }`
* **Response (`204 No Content`):** Empty body when all sessions close cleanly.

---

## 🔒 Private & Internal Methods

* **`#executeAction(id)`:** If `this.activity[id] === true`, resets activity to `false` and schedules another `TIMEOUT` ms cycle. If `false`, frees RAM, pushes `id` into `this.expiredSessions`, marks `enabled: false` and `finish_date` in MongoDB (`AI_Config`), and exports `AI_Data` records to `../../logs/{id}.txt`.
* **`#timeoutActivate(id, timeMs)` / `#timeoutCancel(id)`:** Manage the lifecycle of `setTimeout` instances inside `this.timers`.
* **`#buildMediumContext(sessionId, summarizeFn)`:** Compacts blocks of 8 older messages into a `<conversation_summary>` node once history reaches 16 messages.
* **`#queue`:** Chained promise queue (`this.#queue = task.catch(() => {})`) guaranteeing mutual exclusion on concurrent closures.

---

## 🗄 MongoDB Persistence Layer
Delegates database operations to `../services/iAgentService` across **`AI_Config`** and **`AI_Data`**:
* **Write / Update:** `insertDataEntry`, `insertConfigEntry`, `updateConfigEntry`.
* **Read:** `selectOneConfigEntry`, `selectAllConfigEntry`, `selectOneDataEntry`, `selectAllDataEntry`.

---

## 🔄 Sequence Diagram (Mermaid)

```mermaid
sequenceDiagram
    autonumber
    participant Proxy as Backend Proxy
    participant Ctrl as IAgentController (Singleton)
    participant Queue as #queue (Mutex)
    participant DB as MongoDB
    participant Ollama as Ollama Engine

    Proxy->>Ctrl: POST /init-agent { mode, appName }
    Ctrl->>DB: insertConfigEntry(sessionId)
    Ctrl-->>Proxy: 200 OK { sessionId }

    Proxy->>Ctrl: POST /send-message { sessionId, message, type }
    Ctrl->>DB: insertDataEntry(userMessage)
    Ctrl->>Ollama: ollama.chat / ollama.generate (num_ctx)
    Ollama-->>Ctrl: Model response
    Ctrl->>DB: insertDataEntry(assistantMessage)
    Ctrl-->>Proxy: 200 OK { answer, history }

    Proxy->>Ctrl: POST /closure-notify { activeSessionIds }
    Ctrl->>Queue: Enqueues sequential closure
    Queue->>Ctrl: #executeAction(id) -> Frees RAM & writes logs/*.txt
    Ctrl->>DB: updateConfigEntry(enabled: false)
    Ctrl-->>Proxy: 204 No Content
```


====================================================================================================================


# `IAgentController` — Microservicio Interno de Inteligencia Artificial (Ollama / MongoDB)

`IAgentController` es el núcleo de procesamiento del microservicio interno de Inteligencia Artificial en Node.js. Se exporta como una instancia única (**Singleton**) y gestiona directamente la comunicación con el motor de inferencia local (**Ollama**), la gestión de estado y memoria de las sesiones conversacionales, la persistencia en **MongoDB** (`AI_Config` y `AI_Data`), el archivado automático de conversaciones en disco y la sincronización de cierres mediante una cola secuencial (**Mutex**).

---

## 📋 Tabla de Contenidos
- [Arquitectura y Características](#-arquitectura-y-características)
- [Variables de Entorno](#-variables-de-entorno)
- [Gestión de Estado en Memoria](#️-gestión-de-estado-en-memoria)
- [Modos de Operación y Ventana de Contexto](#-modos-de-operación-y-ventana-de-contexto)
- [Ajuste Dinámico de VRAM (`num_ctx`)](#-ajuste-dinámico-de-vram-num_ctx)
- [API Pública (Endpoints HTTP)](#-api-pública-endpoints-http)
- [Métodos Privados e Internos](#-métodos-privados-e-internos)
- [Capa de Persistencia en MongoDB](#-capa-de-persistencia-en-mongodb)
- [Diagramas de Secuencia (Mermaid)](#-diagramas-de-secuencia-mermaid)

---

## 🏗 Arquitectura y Características
* **Patrón Singleton:** Se instancia y exporta directamente (`module.exports = new IAgentController()`), manteniendo un estado compartido en memoria entre todas las peticiones HTTP entrantes.
* **Control de Concurrencia en Cierres (Mutex `#queue`):** Implementa una cola de promesas encadenadas (`Promise.resolve()`) en `closureNotify` para evitar *race conditions* cuando llegan múltiples notificaciones de cierre simultáneas.
* **Sistema de Inactividad en Dos Fases (`TIMEOUT`):** Evalúa si hubo actividad reciente antes de destruir una sesión; si estuvo activa, renueva el temporizador una vez más; si estuvo inactiva, libera la RAM, actualiza MongoDB y vuelca el historial a `../../logs/{sessionId}.txt`.
* **Enlace de Contexto (`bind`):** Todos los métodos públicos y de base de datos están vinculados a la instancia en el constructor.

---

## ⚙️ Variables de Entorno

| Variable de Entorno | Valor por Defecto | Descripción |
| :--- | :--- | :--- |
| `HOST_OLLAMA` | `'127.0.0.1'` | Dirección IP o *hostname* del servidor Ollama. |
| `PORT_OLLAMA` | `'11434'` | Puerto de escucha de la API de Ollama. |
| `OLLAMA_VRAM_GB` | `4` | Memoria VRAM disponible en GB (determina el tamaño de `num_ctx`). |
| `DEFAULT_MODEL` | `'llama3.2:latest'` | Modelo base por defecto si no se especifica otro en la inicialización. |
| `TIMEOUT` | `999999` (ms) | Intervalo de comprobación de inactividad de sesión. |
| `EXPIRED_SESSION_ARRAY_LENGTH` | `99999` | Capacidad máxima del historial circular de IDs expirados (`this.expiredSessions`). |

---

## 🧠 Gestión de Estado en Memoria

Cada sesión activa identificada por `sessionId` mantiene su propio espacio aislado en las propiedades diccionario de la instancia:

| Propiedad | Tipo | Descripción |
| :--- | :--- | :--- |
| `this.ollama` | `Ollama \| null` | Cliente oficial de Ollama inicializado bajo demanda. |
| `this.model[id]` | `string` | Nombre del modelo asignado a la sesión. |
| `this.modelType[id]` | `'default' \| 'custom'` | Indica si la sesión usa el modelo base o un *System Prompt* personalizado. |
| `this.modelSystem[id]` | `string` | Texto del *System Prompt* activo para la sesión. |
| `this.parameters[id]` | `Object` | Hiperparámetros de inferencia (ej. `temperature`, `top_p`, `repeat_penalty`). |
| `this.history[id]` | `Array<Object>` | Historial completo de mensajes `{ role, content }` en memoria. |
| `this.mode[id]` | `string` | Algoritmo de gestión de historial seleccionado para la sesión. |
| `this.activity[id]` | `boolean` | Bandera de actividad reciente (`true` al recibir peticiones, `false` al evaluar expiración). |
| `this.timers` | `Map<string, Timeout>` | Mapa de temporizadores activos por `sessionId`. |
| `this.expiredSessions` | `Array<string>` | Lista circular FIFO con los últimos `EXPIRED_SESSION_ARRAY_LENGTH` IDs cerrados. |
| `this.GROQ[id]` | `boolean` | Bandera reservada para futura integración con inferencia en nube (Groq). |

---

## 🎛 Modos de Operación y Ventana de Contexto

El parámetro `mode` definido en `initAgent` determina cómo `sendMessage` construye el array `message2Ollama` en interacciones de tipo `'chat'`:

| Modo | Comportamiento del Historial Enviado a Ollama |
| :--- | :--- |
| **`ContextLess`** | Sin memoria conversacional. Envía únicamente el último mensaje del usuario (`slice(-1)`). |
| **`Normal`** *(Default)* | Envía el historial completo acumulado (`[...this.history[sessionId]]`). |
| **`Basic`** | Conserva el mensaje `system` (si existe en la posición 0) y adjunta únicamente los **últimos 16 mensajes** entre usuario y asistente. |
| **`Medium`** | Mantiene hasta 15 mensajes recientes; al alcanzar 16 mensajes, compacta los 8 más antiguos mediante `#buildMediumContext` dentro de etiquetas `<conversation_summary>` y conserva los 8 más recientes. |
| **`Advanced`** | *(En desarrollo)* Basado en el esquema `Medium`, diseñado para añadir una petición extra de enriquecimiento al resumen e inyectarlo en el *System Prompt*. |

---

## 🎮 Ajuste Dinámico de VRAM (`num_ctx`)

El método privado `#detectOllamaConfig()` ajusta automáticamente el tamaño de la ventana de contexto (`num_ctx`) en función de la variable `OLLAMA_VRAM_GB` para prevenir errores *Out-Of-Memory (OOM)* en GPU:

* **`VRAM_GB <= 4`:** `num_ctx: 2048` tokens
* **`VRAM_GB <= 8`:** `num_ctx: 4096` tokens
* **`VRAM_GB > 8`:** `num_ctx: 16384` tokens
---

## 📖 API Pública (Endpoints HTTP)

### `initAgent(req, res)`
Crea una nueva sesión, genera un identificador criptográfico único (`{timestampBase36}-{crypto.randomUUID()}`), activa el temporizador de expiración, instancia el cliente de Ollama y registra la sesión en MongoDB (`AI_Config`).

* **Body requerido:**
  ```json
  {
    "mode": "Normal",
    "appName": "nombreApp",
    "GROQ": false,
    "model": "llama3.2:latest"
  }
  ```
* **Respuesta (`200 OK`):**
  ```json
  {
    "success": true,
    "sessionId": "m4k9x1-550e8400-e29b-41d4-a716-446655440000",
    "message": "Agent initialized successfully"
  }
  ```

### `createCustomModel(req, res)`
Crea un modelo derivado directamente en el servidor Ollama mediante `this.ollama.create()` con `stream: false`, lo asigna a la sesión actual y actualiza `AI_Config`.

* **Body recibido:** `{ "sessionId": "...", "modelName": "mi-modelo-custom", "from": "llama3.2:latest", "system": "...", "parameters": {} }`
* **Respuesta (`200 OK`):** `{ "success": true, "message": "Model created successfully." }`

### `fixModelSystem(req, res)`
Configura en memoria (`this.modelType = 'custom'`, `this.modelSystem`, `this.parameters`) el comportamiento del modelo sin necesidad de compilar un nuevo modelo en Ollama. Solo actualiza MongoDB si detecta cambios reales.

* **Body recibido:** `{ "sessionId": "...", "system": "...", "parameters": {} }`
* **Respuesta (`200 OK`):** `{ "success": true, "message": "Model fixed successfully." }`

### `sendMessage(req, res)`
Procesa una petición de inferencia en dos modalidades (`type`):
1. **`chat`:** Inyecta el `systemPrompt` en la posición 0 de `this.history[sessionId]` (si `modelType === 'custom'` y aún no está presente mediante `isDeepStrictEqual`), aplica el algoritmo de contexto según `this.mode[sessionId]`, llama a `this.ollama.chat()` y guarda consulta y respuesta en `AI_Data`.
2. **`generate`:** Ejecuta generación de un solo turno (`this.ollama.generate()`). Requiere `promptWrapper` y reemplaza el marcador `{{message}}` con el texto del usuario.

* **Body recibido:** `{ "sessionId": "...", "message": "Texto", "type": "chat", "promptWrapper": "Resume: {{message}}", "model": "" }`
* **Respuesta (`200 OK`):** `{ "success": true, "message": "Message sent successfully", "history": [], "answer": "Respuesta" }`

### `expiredSessionConsult(req, res)`
Verifica si un `sessionId` figura en `this.expiredSessions`.

* **Body recibido:** `{ "sessionId": "..." }`
* **Respuesta (`200 OK`):** `{ "success": true, "status": "expired" | "active", "msg": "..." }`

### `closureNotify(req, res)`
Recibe un array `activeSessionIds` y ejecuta el cierre ordenado de cada sesión a través de la cola secuencial `#queue` (Mutex). Fuerza `this.activity[id] = false` e invoca `#executeAction(id)`.

* **Body recibido:** `{ "activeSessionIds": ["id-1", "id-2"] }`
* **Respuesta (`204 No Content`):** Sin cuerpo si todas las sesiones se cerraron correctamente.

---

## 🔒 Métodos Privados e Internos

* **`#executeAction(id)`:** Si `this.activity[id] === true`, cambia el estado a `false` y programa un nuevo ciclo de `TIMEOUT` ms. Si es `false`, limpia la RAM, añade `id` a `this.expiredSessions`, marca `enabled: false` y `finish_date` en MongoDB (`AI_Config`), y exporta los registros de `AI_Data` a `../../logs/{id}.txt`.
* **`#timeoutActivate(id, timeMs)` / `#timeoutCancel(id)`:** Gestionan el ciclo de vida de los `setTimeout` en `this.timers`.
* **`#buildMediumContext(sessionId, summarizeFn)`:** Compacta bloques de 8 mensajes antiguos en un nodo `<conversation_summary>` cuando el historial alcanza los 16 mensajes.
* **`#queue`:** Cola de promesas encadenadas (`this.#queue = task.catch(() => {})`) que garantiza exclusión mutua en cierres concurrentes.

---

## 🗄 Capa de Persistencia en MongoDB
Delega las operaciones en `../services/iAgentService` sobre **`AI_Config`** y **`AI_Data`**:
* **Escritura / Actualización:** `insertDataEntry`, `insertConfigEntry`, `updateConfigEntry`.
* **Lectura:** `selectOneConfigEntry`, `selectAllConfigEntry`, `selectOneDataEntry`, `selectAllDataEntry`.

---

## 🔄 Diagramas de Secuencia (Mermaid)

```mermaid
sequenceDiagram
    autonumber
    participant Proxy as Proxy Backend
    participant Ctrl as IAgentController (Singleton)
    participant Queue as #queue (Mutex)
    participant DB as MongoDB
    participant Ollama as Ollama Engine

    Proxy->>Ctrl: POST /init-agent { mode, appName }
    Ctrl->>DB: insertConfigEntry(sessionId)
    Ctrl-->>Proxy: 200 OK { sessionId }

    Proxy->>Ctrl: POST /send-message { sessionId, message, type }
    Ctrl->>DB: insertDataEntry(userMessage)
    Ctrl->>Ollama: ollama.chat / ollama.generate (num_ctx)
    Ollama-->>Ctrl: Respuesta del modelo
    Ctrl->>DB: insertDataEntry(assistantMessage)
    Ctrl-->>Proxy: 200 OK { answer, history }

    Proxy->>Ctrl: POST /closure-notify { activeSessionIds }
    Ctrl->>Queue: Encola cierre secuencial
    Queue->>Ctrl: #executeAction(id) -> Limpia RAM y guarda logs/*.txt
    Ctrl->>DB: updateConfigEntry(enabled: false)
    Ctrl-->>Proxy: 204 No Content
```
