# NodeJS-Express-Intelligence-Agent-Testing-Project

# Intelligence Agent REST API Documentation

> **Language / Idioma:** [English](README.md) | [Español](README.es.md)

A stateful RESTful API built on Node.js and Express for orchestrating AI agent sessions. It manages conversation lifecycles, dynamic context window compression, custom model configuration, inactivity timeouts, and dual persistence (MongoDB + local `.txt` audit logs) across **Ollama** and **LiteLLM** GPU pools.

---

## Table of Contents

- [Core Concepts & Architecture](#core-concepts--architecture)
  - [Session Lifecycle & Sequence Diagrams](#session-lifecycle--sequence-diagrams)
  - [Context Window Operating Modes](#context-window-operating-modes)
  - [Inference Backends & VRAM Scaling](#inference-backends--vram-scaling)
- [Environment Configuration](#environment-configuration)
- [API Endpoints Reference](#api-endpoints-reference)
  - [1. Initialize Agent Session (`POST /api/init-agent`)](#1-initialize-agent-session)
  - [2. Send Message (`POST /api/send-message`)](#2-send-message)
  - [3. Create Custom Model (`POST /api/create-custom-model`)](#3-create-custom-model)
  - [4. Fix / Update Model System (`POST /api/fix-model-system`)](#4-fix--update-model-system)
  - [5. Consult Expired Session (`POST /api/expired-session-consult`)](#5-consult-expired-session)
  - [6. Close Active Sessions (`POST /api/closure-notify`)](#6-close-active-sessions)
  - [7. Export Conversation History (`POST /api/export-history`)](#7-export-conversation-history)
- [Error Handling](#error-handling)

---

## Core Concepts & Architecture

### Session Lifecycle & Sequence Diagrams

1. **Initialization:** Every interaction begins with `POST /api/init-agent`, which generates a unique `sessionId` (`<base36_timestamp>-<uuidv4>`) stored in an in-memory `Map` and logged in MongoDB (`AI_Config`).
2. **Inactivity Timer:** Each session starts an unreferenced countdown timer (`TIMEOUT`). Every valid API interaction resets the activity flag. The timer pauses automatically while an LLM inference request is running and resumes upon completion.
3. **Graceful Closure & Fallback:** When a session expires or is manually closed via `/api/closure-notify`, the controller marks it as disabled in MongoDB (with up to 3 automatic retries), writes an audit backup to `logs/<sessionId>.txt`, frees RAM, and archives lightweight metadata into `expiredSessions`.

#### 1. End-to-End Session Lifecycle Flow

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as IAgentController
    participant Timer as Inactivity Timer
    participant DB as MongoDB (AI_Config / AI_Data)
    participant LLM as Ollama / LiteLLM
    participant Disk as Local Logs (.txt)

    Client->>API: POST /api/init-agent { mode, appName }
    API->>API: Generate sessionId & store in RAM Map
    API->>Timer: Start countdown (TIMEOUT)
    API->>DB: insertConfigEntry (initAgent)
    API-->>Client: 200 OK { sessionId }

    Client->>API: POST /api/send-message { sessionId, message, type }
    API->>Timer: Pause timer during inference
    API->>DB: insertDataEntry (role: "user")
    API->>LLM: #runChat() or #runGenerate()
    LLM-->>API: Model response
    API->>DB: insertDataEntry (role: "assistant")
    API->>Timer: Resume countdown (TIMEOUT)
    API-->>Client: 200 OK { answer, history }

    alt Manual Closure (POST /api/closure-notify) OR Timeout Expired
        API->>DB: updateConfigEntry (enabled: false) [up to 3 retries]
        alt MongoDB Update Succeeded
            API->>Disk: #saveToTxt() from MongoDB records
        else MongoDB Failed after 3 Retries
            API->>Disk: #saveToTxt() using RAM fallback + error details
        end
        API->>API: #cleanupMemory() -> Move metadata to expiredSessions
        API-->>Client: 204 No Content (if manual closure)
    end
```

#### 2. Context Window Compression (`Normal` -> `Medium` Incremental Summarization)

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as IAgentController
    participant LLM as Ollama / LiteLLM

    Client->>API: POST /api/send-message (mode: "Normal")
    API->>API: Append user message to session.history

    alt history.length >= NORMAL2MEDIUM (default: 48)
        API->>API: Auto-upgrade session.mode = "Medium"
    end

    Note over API: On subsequent turns in "Medium" mode...
    Client->>API: POST /api/send-message (mode: "Medium")
    API->>API: Slice unsummarized activeMessages

    alt activeMessages.length >= MEDIUM_SIZE (default: 24)
        API->>API: Split older half vs. recent half (keepCount = MEDIUM_SIZE / 2)
        API->>LLM: #runGenerate() -> Condense older messages + previousSummary
        LLM-->>API: Updated summaryText
        API->>API: Update session.resum { text, count }
        API->>LLM: #runChat() -> [systemPrompt, <conversation_summary>, ...recentMessages]
    else Below MEDIUM_SIZE threshold
        API->>LLM: #runChat() -> [systemPrompt, <conversation_summary> (if any), ...activeMessages]
    end

    LLM-->>API: Assistant response
    API-->>Client: 200 OK { answer, history }
```

### Context Window Operating Modes
Applies to `type: "chat"` requests in `/api/send-message`:

| Mode | Description | Best Use Case |
| :--- | :--- | :--- |
| **`Normal`** *(default)* | Sends the entire conversation history. Automatically upgrades the session to `Medium` mode once message count reaches `NORMAL2MEDIUM` (default: `48`). | Standard multi-turn conversations. |
| **`ContextLess`** | Sends only the latest user message without any prior history. | Single-shot tasks, translations, or grading rubrics. |
| **`Basic`** | Sliding window preserving the `system` prompt (if set) plus the last `BASIC_SIZE` messages (default: `32`). | Fast, short-context interactions. |
| **`Medium`** | Incremental summarization. Once active messages reach `MEDIUM_SIZE` (default: `24`), the older half is condensed via LLM into a `<conversation_summary>` system block while keeping recent messages intact. | Long-running conversations requiring memory efficiency. |
| **`Advanced`** | *(Reserved / In Development)* Extended summarization pipeline with dynamic system prompt context extraction. | Complex multi-stage agent workflows. |

### Inference Backends & VRAM Scaling
- **Single Ollama Instance (`GRAPHICS_POOL=false`):** Connects directly to a local/remote Ollama server and supports dynamic model creation via `/api/create-custom-model`.
- **GPU Pool via LiteLLM (`GRAPHICS_POOL=true`):** Routes requests through an OpenAI-compatible LiteLLM proxy, normalizing payloads and responses seamlessly.
- **Automatic `num_ctx` Allocation:** Configured dynamically based on `OLLAMA_VRAM_GB`:
  - `<= 4 GB` -> `num_ctx: 2048`
  - `<= 8 GB` -> `num_ctx: 4096`
  - `> 8 GB` -> `num_ctx: 16384`

---

## Environment Configuration

| Variable | Default | Description |
| :--- | :--- | :--- |
| `HOST_OLLAMA` | `127.0.0.1` | Host IP/domain where Ollama is running. |
| `PORT_OLLAMA` | `11434` | Port where Ollama is listening. |
| `OLLAMA_VRAM_GB` | `4` | Available GPU VRAM in GB (determines `num_ctx`). |
| `DEFAULT_MODEL` | `llama3.2:latest` | Default LLM model assigned when none is specified. |
| `GRAPHICS_POOL` | `false` | Set to `true` to route inference through LiteLLM instead of Ollama. |
| `LITELLM_URL` | `http://localhost:4000/v1` | Base URL for the LiteLLM OpenAI-compatible proxy. |
| `LITELLM_MASTER_KEY` | `""` | API key for authenticating against LiteLLM. |
| `TIMEOUT` | `999999` | Session inactivity timeout in milliseconds. |
| `BASIC_SIZE` | `32` | Number of recent messages retained in `Basic` mode. |
| `NORMAL2MEDIUM` | `48` | Message count threshold to auto-upgrade `Normal` to `Medium`. |
| `MEDIUM_SIZE` | `24` | Active message threshold to trigger incremental summarization in `Medium`. |
| `EXPIRED_SESSION_ARRAY_LENGTH` | `999` | Maximum number of expired session metadata entries kept in RAM. |

---

## API Endpoints Reference

All endpoints are mounted under the `/api` prefix, accept `application/json`, and use the HTTP `POST` method.

---

### 1. Initialize Agent Session

Creates a new AI agent session, initializes the required inference client (`Ollama` or `LiteLLM`), starts the inactivity timer, and registers the session in MongoDB.

- **URL:** `/api/init-agent`
- **Method:** `POST`

#### Request Body Parameters

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `mode` | `string` | **Yes** | — | Context window mode: `"Normal"`, `"ContextLess"`, `"Basic"`, `"Medium"`, or `"Advanced"`. |
| `appName` | `string` | **Yes** | — | Identifier of the client application initializing the agent. |
| `model` | `string` | No | `DEFAULT_MODEL` | LLM model identifier to bind to this session. |
| `GROQ` | `boolean` | No | `false` | Flag indicating whether the session targets Groq *(currently reserved)*. |

#### Example Request

```bash
curl -X POST http://localhost:3000/api/init-agent \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "Normal",
    "appName": "customer-support-bot",
    "model": "llama3.2:latest"
  }'
```

#### Success Response (`200 OK`)

```json
{
  "success": true,
  "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
  "message": "Agent initialized successfully"
}
```

---

### 2. Send Message

Sends a prompt or chat message to an active session, applies the configured context window logic, persists messages in MongoDB (`AI_Data`), and returns the model's response.

- **URL:** `/api/send-message`
- **Method:** `POST`

#### Request Body Parameters

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Yes** | — | Active session identifier obtained from `/api/init-agent`. |
| `message` | `string` | **Yes** | — | Non-empty user input text. |
| `type` | `string` | **Yes** | — | Execution mode: `"chat"` (conversational history) or `"generate"` (single completion). |
| `promptWrapper` | `string` | **Conditional** | — | **Required when `type` is `"generate"`.** Template string containing `{{message}}` as placeholder. |
| `model` | `string` | No | `session.model` | Optional per-request model override. |

#### Example Request (`chat` mode)

```bash
curl -X POST http://localhost:3000/api/send-message \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "type": "chat",
    "message": "Hello! Can you summarize our refund policy?"
  }'
```

#### Example Request (`generate` mode)

```bash
curl -X POST http://localhost:3000/api/send-message \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "type": "generate",
    "promptWrapper": "Translate the following text to French:\n\n{{message}}",
    "message": "Good morning, how can I help you?"
  }'
```

#### Success Response (`200 OK`)

```json
{
  "success": true,
  "message": "Message sent successfully",
  "history": [
    {
      "role": "user",
      "content": "Hello! Can you summarize our refund policy?"
    },
    {
      "role": "assistant",
      "content": "Sure! Customers can request a full refund within 30 days of purchase..."
    }
  ],
  "answer": "Sure! Customers can request a full refund within 30 days of purchase..."
}
```

---

### 3. Create Custom Model

Builds a new custom Modelfile derivative directly inside Ollama and reassigns the active session to use this newly created model.

> **Note:** This endpoint is **disabled** when `GRAPHICS_POOL=true` (LiteLLM mode) and will return an error.

- **URL:** `/api/create-custom-model`
- **Method:** `POST`

#### Request Body Parameters

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Yes** | — | Active session identifier. |
| `modelName` | `string` | **Yes** | — | Name to assign to the newly created Ollama model. |
| `from` | `string` | No | `DEFAULT_MODEL` | Base model from which the custom model inherits. |
| `system` | `string` | No | `""` | Embedded system prompt baked into the Ollama model. |
| `parameters` | `object \| string` | No | `""` | Model runtime parameters (e.g., `temperature`, `top_p`, `num_predict`). |

#### Example Request

```bash
curl -X POST http://localhost:3000/api/create-custom-model \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "modelName": "legal-assistant-v1",
    "from": "llama3.2:latest",
    "system": "You are a strict legal compliance assistant. Answer concisely.",
    "parameters": {
      "temperature": 0.1
    }
  }'
```

#### Success Response (`200 OK`)

```json
{
  "success": true,
  "message": "Model created successfully."
}
```

---

### 4. Fix / Update Model System

Dynamically updates the in-memory `system` prompt and inference `parameters` of an active session without creating a new Ollama model on disk. Compatible with both **Ollama** and **LiteLLM** (`GRAPHICS_POOL=true`).

- **URL:** `/api/fix-model-system`
- **Method:** `POST`

#### Request Body Parameters

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Yes** | — | Active session identifier. |
| `system` | `string` | No | `""` | System prompt injected at index `0` of the conversation history. |
| `parameters` | `object` | No | `{}` | Runtime inference parameters merged into subsequent LLM requests. |

#### Example Request

```bash
curl -X POST http://localhost:3000/api/fix-model-system \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "system": "You are a senior Node.js architect. Always provide code examples.",
    "parameters": {
      "temperature": 0.3,
      "top_k": 40
    }
  }'
```

#### Success Response (`200 OK`)

```json
{
  "success": true,
  "message": "Model fixed successfully."
}
```

---

### 5. Consult Expired Session

Checks whether a `sessionId` is still active or has been closed/expired due to inactivity or administrative action.

- **URL:** `/api/expired-session-consult`
- **Method:** `POST`

#### Request Body Parameters

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Yes** | — | Session identifier to verify. |

#### Example Request

```bash
curl -X POST http://localhost:3000/api/expired-session-consult \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000"
  }'
```

#### Success Responses (`200 OK`)

**When the session has expired:**

```json
{
  "success": true,
  "status": "expired",
  "msg": "A lack of activity has been detected or the administrator has decided to close the session; you must start over."
}
```

**When the session is still active:**

```json
{
  "success": true,
  "msg": "",
  "status": "active"
}
```

---

### 6. Close Active Sessions

Sequentially closes one or more active sessions using an internal promise-based mutex queue to prevent race conditions. Updates MongoDB (`enabled: false`), dumps an audit `.txt` file to `logs/`, frees RAM, and registers the sessions as expired.

- **URL:** `/api/closure-notify`
- **Method:** `POST`

#### Request Body Parameters

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `activeSessionIds` | `string[]` | **Yes** | — | Array of active `sessionId` strings to close. Unknown IDs are safely ignored. |

#### Example Request

```bash
curl -X POST http://localhost:3000/api/closure-notify \
  -H "Content-Type: application/json" \
  -d '{
    "activeSessionIds": [
      "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
      "m9x8k9z4-661f9511-f30c-52e5-b827-557766551111"
    ]
  }'
```

#### Success Response (`204 No Content`)

Returns an empty body with HTTP status `204`.

---

### 7. Export Conversation History

Formats the current in-memory conversation history of an active session into a human-readable plain text structure ready for client-side download as `<sessionId>.txt`.

- **URL:** `/api/export-history`
- **Method:** `POST`

#### Request Body Parameters

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Yes** | — | Active session identifier whose history will be exported. |

#### Example Request

```bash
curl -X POST http://localhost:3000/api/export-history \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000"
  }'
```

#### Success Response (`200 OK`)

```json
{
  "success": true,
  "fileName": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000.txt",
  "content": "Session ID: m9x8k2p1-550e8400-e29b-41d4-a716-446655440000\nExported on: 2026-12-29T19:00:00.000Z\n==================================================\n\n[1] USER:\nHello!\n\n[2] ASSISTANT:\nHi there! How can I help you today?\n"
}
```

---

## Error Handling

All endpoints follow a standardized JSON error format when validation fails, a session is expired/not found, or an upstream inference/database error occurs:

| HTTP Status | Meaning | Typical Causes |
| :--- | :--- | :--- |
| **`400 Bad Request`** | Missing required input | `sessionId` omitted in `/api/export-history`. |
| **`404 Not Found`** | Resource has no content | Attempting to export history of a session with `0` messages. |
| **`500 Internal Server Error`** | Execution or validation failure | Missing required parameters, expired/non-existent `sessionId`, LLM provider connection error, or batch closure failure. |

#### Standard Error Payload

```json
{
  "success": false,
  "error": "Error in Intelligence Agent Module Failed to send the message",
  "details": "Session has expired"
}
```



====================================================================================




# Documentación de la API REST — Intelligence Agent

> **Idioma / Language:** [English](README.md) | [Español](README.es.md)

API REST con gestión de estado desarrollada en Node.js y Express para la orquestación de sesiones de agentes de Inteligencia Artificial. Administra el ciclo de vida de las conversaciones, compresión dinámica de ventanas de contexto, creación y ajuste de modelos personalizados, temporizadores de inactividad y persistencia dual (MongoDB + archivos locales de auditoría `.txt`) sobre **Ollama** o pools de GPUs mediante **LiteLLM**.

---

## Tabla de Contenidos

- [Conceptos Clave y Arquitectura](#conceptos-clave-y-arquitectura)
  - [Ciclo de Vida de una Sesión y Diagramas de Secuencia](#ciclo-de-vida-de-una-sesión-y-diagramas-de-secuencia)
  - [Modos de Operación de Ventana de Contexto](#modos-de-operación-de-ventana-de-contexto)
  - [Proveedores de Inferencia y Escalado de VRAM](#proveedores-de-inferencia-y-escalado-de-vram)
- [Variables de Entorno](#variables-de-entorno)
- [Referencia de Endpoints de la API](#referencia-de-endpoints-de-la-api)
  - [1. Inicializar Sesión del Agente (`POST /api/init-agent`)](#1-inicializar-sesión-del-agente)
  - [2. Enviar Mensaje (`POST /api/send-message`)](#2-enviar-mensaje)
  - [3. Crear Modelo Personalizado (`POST /api/create-custom-model`)](#3-crear-modelo-personalizado)
  - [4. Configurar / Actualizar System Prompt (`POST /api/fix-model-system`)](#4-configurar--actualizar-system-prompt)
  - [5. Consultar Estado de Sesión Expirada (`POST /api/expired-session-consult`)](#5-consultar-estado-de-sesión-expirada)
  - [6. Notificar Cierre de Sesiones (`POST /api/closure-notify`)](#6-notificar-cierre-de-sesiones)
  - [7. Exportar Historial de Conversación (`POST /api/export-history`)](#7-exportar-historial-de-conversación)
- [Manejo de Errores](#manejo-de-errores)

---

## Conceptos Clave y Arquitectura

### Ciclo de Vida de una Sesión y Diagramas de Secuencia

1. **Inicialización:** Toda interacción comienza llamando a `POST /api/init-agent`, que genera un identificador único `sessionId` (`<timestamp_base36>-<uuidv4>`), lo almacena en un `Map` en memoria RAM y registra la sesión en MongoDB (`AI_Config`).
2. **Temporizador de Inactividad:** Cada sesión inicia un temporizador no bloqueante (`TIMEOUT`). Cada petición válida marca actividad; durante la inferencia del LLM el temporizador se pausa automáticamente y se reanuda al finalizar.
3. **Cierre Controlado y Respaldo:** Al expirar el tiempo o cerrarse manualmente mediante `/api/closure-notify`, el controlador marca la sesión como deshabilitada en MongoDB (con hasta 3 reintentos automáticos), guarda un respaldo de auditoría en `logs/<sessionId>.txt`, libera la memoria RAM y archiva los metadatos mínimos en `expiredSessions`.

#### 1. Flujo Completo del Ciclo de Vida de una Sesión

```mermaid
sequenceDiagram
    autonumber
    actor Cliente
    participant API as IAgentController
    participant Timer as Temporizador Inactividad
    participant DB as MongoDB (AI_Config / AI_Data)
    participant LLM as Ollama / LiteLLM
    participant Disk as Logs Locales (.txt)

    Cliente->>API: POST /api/init-agent { mode, appName }
    API->>API: Genera sessionId y guarda estado en RAM (Map)
    API->>Timer: Inicia cuenta atrás (TIMEOUT)
    API->>DB: insertConfigEntry (initAgent)
    API-->>Cliente: 200 OK { sessionId }

    Cliente->>API: POST /api/send-message { sessionId, message, type }
    API->>Timer: Pausa temporizador durante la inferencia
    API->>DB: insertDataEntry (role: "user")
    API->>LLM: #runChat() o #runGenerate()
    LLM-->>API: Respuesta del modelo
    API->>DB: insertDataEntry (role: "assistant")
    API->>Timer: Reanuda cuenta atrás (TIMEOUT)
    API-->>Cliente: 200 OK { answer, history }

    alt Cierre Manual (POST /api/closure-notify) O Expiración por Timeout
        API->>DB: updateConfigEntry (enabled: false) [hasta 3 reintentos]
        alt Actualización en MongoDB Exitosa
            API->>Disk: #saveToTxt() desde registros de MongoDB
        else Fallo en MongoDB tras 3 Reintentos
            API->>Disk: #saveToTxt() usando respaldo en RAM + detalle del error
        end
        API->>API: #cleanupMemory() -> Mueve metadatos a expiredSessions
        API-->>Cliente: 204 No Content (si fue cierre manual)
    end
```

#### 2. Compresión de Ventana de Contexto (`Normal` -> Resumen Incremental `Medium`)

```mermaid
sequenceDiagram
    autonumber
    actor Cliente
    participant API as IAgentController
    participant LLM as Ollama / LiteLLM

    Cliente->>API: POST /api/send-message (mode: "Normal")
    API->>API: Añade mensaje del usuario a session.history

    alt history.length >= NORMAL2MEDIUM (por defecto: 48)
        API->>API: Escala automáticamente session.mode = "Medium"
    end

    Note over API: En los siguientes turnos en modo "Medium"...
    Cliente->>API: POST /api/send-message (mode: "Medium")
    API->>API: Filtra mensajes activos aún no resumidos (activeMessages)

    alt activeMessages.length >= MEDIUM_SIZE (por defecto: 24)
        API->>API: Divide mitad antigua vs. mitad reciente (keepCount = MEDIUM_SIZE / 2)
        API->>LLM: #runGenerate() -> Condensa mensajes antiguos + previousSummary
        LLM-->>API: Nuevo summaryText actualizado
        API->>API: Actualiza session.resum { text, count }
        API->>LLM: #runChat() -> [systemPrompt, <conversation_summary>, ...recentMessages]
    else Por debajo del umbral MEDIUM_SIZE
        API->>LLM: #runChat() -> [systemPrompt, <conversation_summary> (si existe), ...activeMessages]
    end

    LLM-->>API: Respuesta del asistente
    API-->>Cliente: 200 OK { answer, history }
```

### Modos de Operación de Ventana de Contexto
Aplica a las peticiones con `type: "chat"` en `/api/send-message`:

| Modo | Descripción | Caso de Uso Recomendado |
| :--- | :--- | :--- |
| **`Normal`** *(por defecto)* | Envía todo el historial de la conversación. Cuando el número de mensajes alcanza `NORMAL2MEDIUM` (por defecto: `48`), la sesión escala automáticamente a modo `Medium`. | Conversaciones estándar de múltiples turnos. |
| **`ContextLess`** | Envía únicamente el último mensaje del usuario sin historial previo. | Tareas aisladas, traducciones o rúbricas de evaluación. |
| **`Basic`** | Ventana deslizante que conserva el `system` prompt (si existe) y los últimos `BASIC_SIZE` mensajes (por defecto: `32`). | Interacciones rápidas con contexto acotado. |
| **`Medium`** | Resumen incremental. Al alcanzar `MEDIUM_SIZE` mensajes activos (por defecto: `24`), la mitad más antigua se condensa mediante el LLM en una etiqueta `<conversation_summary>`, manteniendo intactos los mensajes recientes. | Conversaciones largas que requieren eficiencia de contexto. |
| **`Advanced`** | *(Reservado / En desarrollo)* Esquema extendido con extracción dinámica de contexto adicional para el *system prompt*. | Flujos de agentes complejos de múltiples etapas. |

### Proveedores de Inferencia y Escalado de VRAM
- **Instancia Única de Ollama (`GRAPHICS_POOL=false`):** Conecta directamente con un servidor Ollama y habilita la creación dinámica de modelos mediante `/api/create-custom-model`.
- **Pool de GPUs vía LiteLLM (`GRAPHICS_POOL=true`):** Enruta las peticiones hacia un proxy LiteLLM compatible con OpenAI, normalizando peticiones y respuestas automáticamente.
- **Cálculo Automático de `num_ctx`:** Se ajusta según el valor de `OLLAMA_VRAM_GB`:
  - `<= 4 GB` -> `num_ctx: 2048`
  - `<= 8 GB` -> `num_ctx: 4096`
  - `> 8 GB` -> `num_ctx: 16384`

---

## Variables de Entorno

| Variable | Por Defecto | Descripción |
| :--- | :--- | :--- |
| `HOST_OLLAMA` | `127.0.0.1` | Dirección IP o host donde se ejecuta Ollama. |
| `PORT_OLLAMA` | `11434` | Puerto de escucha de Ollama. |
| `OLLAMA_VRAM_GB` | `4` | VRAM disponible en GB (determina el tamaño de `num_ctx`). |
| `DEFAULT_MODEL` | `llama3.2:latest` | Modelo LLM asignado por defecto si no se especifica otro. |
| `GRAPHICS_POOL` | `false` | Establecer en `true` para usar un pool de GPUs mediante LiteLLM. |
| `LITELLM_URL` | `http://localhost:4000/v1` | URL base del proxy LiteLLM compatible con OpenAI. |
| `LITELLM_MASTER_KEY` | `""` | Clave API de autenticación para LiteLLM. |
| `TIMEOUT` | `999999` | Tiempo máximo de inactividad de una sesión en milisegundos. |
| `BASIC_SIZE` | `32` | Cantidad de mensajes recientes conservados en modo `Basic`. |
| `NORMAL2MEDIUM` | `48` | Umbral de mensajes para cambiar automáticamente de `Normal` a `Medium`. |
| `MEDIUM_SIZE` | `24` | Umbral de mensajes activos para disparar el resumen incremental en `Medium`. |
| `EXPIRED_SESSION_ARRAY_LENGTH` | `999` | Límite máximo de metadatos de sesiones expiradas retenidos en RAM. |

---

## Referencia de Endpoints de la API

Todos los endpoints están expuestos bajo el prefijo `/api`, aceptan `application/json` y utilizan el método HTTP `POST`.

---

### 1. Inicializar Sesión del Agente

Crea una nueva sesión de agente de IA, inicializa el cliente de inferencia correspondiente (`Ollama` o `LiteLLM`), activa el temporizador de inactividad y registra la sesión en MongoDB.

- **URL:** `/api/init-agent`
- **Método:** `POST`

#### Parámetros del Body (`JSON`)

| Parámetro | Tipo | Requerido | Por Defecto | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `mode` | `string` | **Sí** | — | Modo de ventana de contexto: `"Normal"`, `"ContextLess"`, `"Basic"`, `"Medium"` o `"Advanced"`. |
| `appName` | `string` | **Sí** | — | Nombre o identificador de la aplicación cliente que inicia la sesión. |
| `model` | `string` | No | `DEFAULT_MODEL` | Identificador del modelo LLM asignado a esta sesión. |
| `GROQ` | `boolean` | No | `false` | Indica si la sesión utilizará el proveedor Groq *(actualmente reservado)*. |

#### Ejemplo de Petición

```bash
curl -X POST http://localhost:3000/api/init-agent \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "Normal",
    "appName": "asistente-soporte",
    "model": "llama3.2:latest"
  }'
```

#### Respuesta Exitosa (`200 OK`)

```json
{
  "success": true,
  "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
  "message": "Agent initialized successfully"
}
```

---

### 2. Enviar Mensaje

Envía un mensaje o *prompt* a una sesión activa, construye el contexto según el modo configurado, guarda los registros en MongoDB (`AI_Data`) y devuelve la respuesta generada por el modelo.

- **URL:** `/api/send-message`
- **Método:** `POST`

#### Parámetros del Body (`JSON`)

| Parámetro | Tipo | Requerido | Por Defecto | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Sí** | — | Identificador de sesión activa obtenido en `/api/init-agent`. |
| `message` | `string` | **Sí** | — | Texto de entrada del usuario (no puede estar vacío). |
| `type` | `string` | **Sí** | — | Tipo de ejecución: `"chat"` (conversacional con historial) o `"generate"` (generación única). |
| `promptWrapper` | `string` | **Condicional** | — | **Obligatorio si `type` es `"generate"`.** Plantilla de prompt con el marcador `{{message}}`. |
| `model` | `string` | No | `session.model` | Permite sobreescribir el modelo únicamente para esta petición. |

#### Ejemplo de Petición (modo `chat`)

```bash
curl -X POST http://localhost:3000/api/send-message \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "type": "chat",
    "message": "Hola, ¿puedes resumir nuestra política de devoluciones?"
  }'
```

#### Ejemplo de Petición (modo `generate`)

```bash
curl -X POST http://localhost:3000/api/send-message \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "type": "generate",
    "promptWrapper": "Traduce el siguiente texto al inglés:\n\n{{message}}",
    "message": "Buenos días, ¿en qué puedo ayudarte?"
  }'
```

#### Respuesta Exitosa (`200 OK`)

```json
{
  "success": true,
  "message": "Message sent successfully",
  "history": [
    {
      "role": "user",
      "content": "Hola, ¿puedes resumir nuestra política de devoluciones?"
    },
    {
      "role": "assistant",
      "content": "¡Claro! Los clientes pueden solicitar un reembolso completo dentro de los primeros 30 días..."
    }
  ],
  "answer": "¡Claro! Los clientes pueden solicitar un reembolso completo dentro de los primeros 30 días..."
}
```

---

### 3. Crear Modelo Personalizado

Crea un nuevo modelo derivado directamente en el servidor Ollama con un *system prompt* y parámetros propios, vinculándolo automáticamente a la sesión activa.

> **Nota:** Este endpoint **no está soportado** cuando `GRAPHICS_POOL=true` (modo LiteLLM) y devolverá un error `500`.

- **URL:** `/api/create-custom-model`
- **Método:** `POST`

#### Parámetros del Body (`JSON`)

| Parámetro | Tipo | Requerido | Por Defecto | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Sí** | — | Identificador de la sesión activa. |
| `modelName` | `string` | **Sí** | — | Nombre con el que se registrará el nuevo modelo en Ollama. |
| `from` | `string` | No | `DEFAULT_MODEL` | Modelo base sobre el cual se construye el modelo personalizado. |
| `system` | `string` | No | `""` | Instrucción de sistema (*system prompt*) integrada en el modelo. |
| `parameters` | `object \| string` | No | `""` | Parámetros de ejecución del modelo (ej. `temperature`, `top_p`, `num_predict`). |

#### Ejemplo de Petición

```bash
curl -X POST http://localhost:3000/api/create-custom-model \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "modelName": "asistente-legal-v1",
    "from": "llama3.2:latest",
    "system": "Eres un asistente especializado en cumplimiento normativo. Responde con precisión.",
    "parameters": {
      "temperature": 0.1
    }
  }'
```

#### Respuesta Exitosa (`200 OK`)

```json
{
  "success": true,
  "message": "Model created successfully."
}
```

---

### 4. Configurar / Actualizar System Prompt

Actualiza dinámicamente en memoria el *system prompt* y los parámetros de inferencia de una sesión activa sin necesidad de compilar un modelo nuevo en Ollama. Compatible tanto con **Ollama** como con **LiteLLM** (`GRAPHICS_POOL=true`).

- **URL:** `/api/fix-model-system`
- **Método:** `POST`

#### Parámetros del Body (`JSON`)

| Parámetro | Tipo | Requerido | Por Defecto | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Sí** | — | Identificador de la sesión activa. |
| `system` | `string` | No | `""` | *System prompt* que se inyectará en la posición `0` del historial. |
| `parameters` | `object` | No | `{}` | Parámetros de inferencia aplicados en las siguientes peticiones al modelo. |

#### Ejemplo de Petición

```bash
curl -X POST http://localhost:3000/api/fix-model-system \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
    "system": "Eres un arquitecto senior de Node.js. Incluye siempre ejemplos prácticos.",
    "parameters": {
      "temperature": 0.3,
      "top_k": 40
    }
  }'
```

#### Respuesta Exitosa (`200 OK`)

```json
{
  "success": true,
  "message": "Model fixed successfully."
}
```

---

### 5. Consultar Estado de Sesión Expirada

Verifica si un `sessionId` continúa activo o si ha expirado por inactividad o cierre administrativo.

- **URL:** `/api/expired-session-consult`
- **Método:** `POST`

#### Parámetros del Body (`JSON`)

| Parámetro | Tipo | Requerido | Por Defecto | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Sí** | — | Identificador de la sesión a consultar. |

#### Ejemplo de Petición

```bash
curl -X POST http://localhost:3000/api/expired-session-consult \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000"
  }'
```

#### Respuestas Exitosas (`200 OK`)

**Cuando la sesión ha expirado:**

```json
{
  "success": true,
  "status": "expired",
  "msg": "A lack of activity has been detected or the administrator has decided to close the session; you must start over."
}
```

**Cuando la sesión sigue activa:**

```json
{
  "success": true,
  "msg": "",
  "status": "active"
}
```

---

### 6. Notificar Cierre de Sesiones

Cierra de forma secuencial una o varias sesiones activas utilizando una cola interna basada en promesas (*mutex*) para evitar condiciones de carrera. Actualiza MongoDB (`enabled: false`), genera el respaldo de auditoría `.txt` en `logs/`, libera la memoria RAM y marca las sesiones como expiradas.

- **URL:** `/api/closure-notify`
- **Método:** `POST`

#### Parámetros del Body (`JSON`)

| Parámetro | Tipo | Requerido | Por Defecto | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `activeSessionIds` | `string[]` | **Sí** | — | Lista de `sessionId` activos a cerrar. Los IDs desconocidos o ya cerrados se ignoran de forma segura. |

#### Ejemplo de Petición

```bash
curl -X POST http://localhost:3000/api/closure-notify \
  -H "Content-Type: application/json" \
  -d '{
    "activeSessionIds": [
      "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000",
      "m9x8k9z4-661f9511-f30c-52e5-b827-557766551111"
    ]
  }'
```

#### Respuesta Exitosa (`204 No Content`)

Devuelve código de estado HTTP `204` sin cuerpo de respuesta.

---

### 7. Exportar Historial de Conversación

Formatea el historial en memoria de una sesión activa en texto plano legible para que el cliente pueda descargarlo como `<sessionId>.txt`.

- **URL:** `/api/export-history`
- **Método:** `POST`

#### Parámetros del Body (`JSON`)

| Parámetro | Tipo | Requerido | Por Defecto | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `sessionId` | `string` | **Sí** | — | Identificador de la sesión activa cuyo historial se desea exportar. |

#### Ejemplo de Petición

```bash
curl -X POST http://localhost:3000/api/export-history \
  -H "Content-Type: application/json" \
  -d '{
    "sessionId": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000"
  }'
```

#### Respuesta Exitosa (`200 OK`)

```json
{
  "success": true,
  "fileName": "m9x8k2p1-550e8400-e29b-41d4-a716-446655440000.txt",
  "content": "Session ID: m9x8k2p1-550e8400-e29b-41d4-a716-446655440000\nExported on: 2026-12-29T19:00:00.000Z\n==================================================\n\n[1] USER:\n¡Hola!\n\n[2] ASSISTANT:\n¡Hola! ¿En qué puedo ayudarte hoy?\n"
}
```

---

## Manejo de Errores

Todos los endpoints devuelven una estructura JSON estandarizada cuando ocurre un error de validación, sesión expirada/inexistente o fallo de conexión con el motor de IA:

| Código HTTP | Significado | Causas Habituales |
| :--- | :--- | :--- |
| **`400 Bad Request`** | Falta un parámetro obligatorio | Omisión de `sessionId` en `/api/export-history`. |
| **`404 Not Found`** | Recurso sin contenido | Intentar exportar el historial de una sesión con `0` mensajes. |
| **`500 Internal Server Error`** | Error de ejecución o validación | Parámetros obligatorios ausentes, `sessionId` expirado o no encontrado, fallo de conexión con Ollama/LiteLLM o error al cerrar sesiones. |

#### Estructura Estándar de Error

```json
{
  "success": false,
  "error": "Error in Intelligence Agent Module Failed to send the message",
  "details": "Session has expired"
}
```
