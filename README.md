# NodeJS-Express-Intelligence-Agent-Testing-Project

# Ollama Session Monitor & AI Agent REST API

REST API and real-time Server-Sent Events (SSE) platform built on **Node.js** and **Express** to orchestrate Ollama AI agent sessions, custom model configurations, message exchanges, and live session monitoring.

---

## Table of Contents

- [Overview](#overview)
- [Architecture & Modules](#architecture--modules)
- [AI Agent REST API (`/api`)](#ai-agent-rest-api-api)
  - [1. Initialize Agent Session](#1-initialize-agent-session)
  - [2. Send Message to Agent](#2-send-message-to-agent)
  - [3. Create Custom Model](#3-create-custom-model)
  - [4. Fix / Update Model System Prompt](#4-fix--update-model-system-prompt)
  - [5. Consult Expired Session](#5-consult-expired-session)
  - [6. Session Closure Notification](#6-session-closure-notification)
- [Dashboard & Real-Time Monitor (`DashBoardController`)](#dashboard--real-time-monitor-dashboardcontroller)
  - [1. Render Dashboard View](#1-render-dashboard-view)
  - [2. Real-Time Stats Stream (SSE)](#2-real-time-stats-stream-sse)
  - [3. Get Expired Session History](#3-get-expired-session-history)
  - [4. Close Single Session](#4-close-single-session)
  - [5. Close Multiple Sessions (Batch)](#5-close-multiple-sessions-batch)
- [Security & Implementation Notes](#security--implementation-notes)
- [Integration Example](#integration-example)

---

## Overview

This project combines two core layers to interact with **Ollama** and monitor active workloads:

1. **AI Agent API (`iAgentRoutes` + `iAgentController`):** Exposes `/api/*` endpoints to initialize stateful agent sessions, send prompts, build custom Ollama models (`Modelfile`), update system instructions, and archive closed or expired sessions.
2. **Session Monitor (`DashBoardController`):** Provides server-rendered dashboard views, zero-polling **Server-Sent Events (SSE)** for real-time metrics, and administrative session closure controls.

---

## Architecture & Modules

| Module | Path | Description |
| :--- | :--- | :--- |
| `iAgentRoutes` | `./routes/iAgentRoutes.js` | Express router mounting all `/api/*` endpoints and preserving controller `this` context via arrow wrappers. |
| `iAgentController` | `../MVC/controllers/iAgentController` | Core controller managing Ollama agent lifecycles, message history, custom models, and emitting `statsUpdated` events. |
| `DashBoardController` | `../MVC/controllers/dashBoardController` | Controller handling dashboard HTML rendering, SSE streams, and admin session actions. |
| `DashBoardService` | `../services/dashboardService` | Service layer supporting dashboard data and business operations. |

---

## AI Agent REST API (`/api`)

All endpoints below are defined in `iAgentRoutes.js` and mounted under the `/api` prefix.

### 1. Initialize Agent Session

Initializes a new AI agent session with a target Ollama model, system prompt, and runtime parameters.

- **Endpoint:** `POST /api/init-agent`
- **Handler:** `iAgentController.initAgent(req, res)`
- **Example Request Body (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345",
    "model": "llama3",
    "system": "You are a helpful technical assistant.",
    "parameters": {
      "temperature": 0.7
    }
  }
  ```

---

### 2. Send Message to Agent

Sends a user prompt/message to an active AI agent session and returns the generated response.

- **Endpoint:** `POST /api/send-message`
- **Handler:** `iAgentController.sendMessage(req, res)`
- **Example Request Body (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345",
    "message": "Explain how Server-Sent Events work in Node.js."
  }
  ```

---

### 3. Create Custom Model

Creates a custom model configuration or `Modelfile` definition in Ollama.

- **Endpoint:** `POST /api/create-custom-model`
- **Handler:** `iAgentController.createCustomModel(req, res)`
- **Example Request Body (`application/json`):**
  ```json
  {
    "model": "custom-assistant",
    "from": "llama3",
    "system": "You are a concise code reviewer.",
    "parameters": {
      "temperature": 0.5
    }
  }
  ```

---

### 4. Fix / Update Model System Prompt

Updates or repairs the system prompt or configuration of an existing model session.

- **Endpoint:** `POST /api/fix-model-system`
- **Handler:** `iAgentController.fixModelSystem(req, res)`
- **Example Request Body (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345",
    "system": "Updated system instructions for the active session."
  }
  ```

---

### 5. Consult Expired Session

Queries and retrieves stored conversation history or metadata for an expired session via POST payload.

- **Endpoint:** `POST /api/expired-session-consult`
- **Handler:** `iAgentController.expiredSessionConsult(req, res)`
- **Example Request Body (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345"
  }
  ```

---

### 6. Session Closure Notification

Notifies the agent controller to close and archive one or more active sessions.

- **Endpoint:** `POST /api/closure-notify`
- **Handler:** `iAgentController.closureNotify(req, res)`
- **Example Request Body (`application/json`):**
  ```json
  {
    "activeSessionIds": ["sess_101", "sess_102"]
  }
  ```

---

## Dashboard & Real-Time Monitor (`DashBoardController`)

> **Note:** Mount paths for dashboard routes depend on your dashboard router setup (e.g., `/dashboard`).

### 1. Render Dashboard View

Renders the main HTML dashboard template (`dashboardView`) with an XSS-sanitized JSON payload containing initial session statistics.

- **Handler:** `dashboardController.start(req, res, next)`
- **Suggested Route:** `GET /dashboard`
- **Response:** `text/html` (`title` and `initialDataJson` template variables)

---

### 2. Real-Time Stats Stream (SSE)

Establishes a persistent `text/event-stream` connection. Pushes an initial statistics snapshot upon connection and streams real-time updates whenever `iAgentController` emits `statsUpdated`.

- **Handler:** `dashboardController.stream(req, res)`
- **Suggested Route:** `GET /dashboard/stream`
- **Headers:**
  - `Content-Type: text/event-stream`
  - `Cache-Control: no-cache`
  - `Connection: keep-alive`
- **Event Stream Format:**
  ```text
  data: {"activeSessions":3,"totalRequests":42,"modelsInUse":["llama3"]}

  ```

---

### 3. Get Expired Session History

Fetches the parsed archived message history for a specific expired session via URL parameter.

- **Handler:** `dashboardController.getExpiredSessionInfo(req, res)`
- **Suggested Route:** `GET /dashboard/expired/:sessionId`
- **Path Parameters:** `sessionId` *(string, required)*

---

### 4. Close Single Session

Marks a single session as inactive in `iAgentController.activity`, normalizes `req.body.activeSessionIds = [sessionId]`, and delegates closure to `iAgentController.closureNotify`.

- **Handler:** `dashboardController.closureNotify(req, res)`
- **Suggested Route:** `POST /dashboard/close/:sessionId`
- **Path Parameters:** `sessionId` *(string, required)*

---

### 5. Close Multiple Sessions (Batch)

Validates `req.body.activeSessionIds` as an array and delegates batch closure to `iAgentController.closureNotify`.

- **Handler:** `dashboardController.closureNotifyAll(req, res)`
- **Suggested Route:** `POST /dashboard/close-all`
- **Error Response (`400 Bad Request`):**
  ```json
  {
    "error": "activeSessionIds array is required"
  }
  ```

---

## Security & Implementation Notes

- **Instance Context Preservation:** In `iAgentRoutes.js`, every route callback is wrapped in an arrow function (`(req, res) => iAgentController.method(req, res)`) to preserve the `this` binding of the `iAgentController` singleton/instance. Similarly, `DashBoardController` binds `this.start` in its constructor.
- **XSS Mitigation:** `DashBoardController.start()` escapes `<` characters as `\u003c` inside `initialDataJson` before rendering `dashboardView`.
- **Listener Cleanup:** `DashBoardController.stream()` unsubscribes from `iAgentController` (`off('statsUpdated', ...)`) when the client closes the HTTP connection (`req.on('close')`).
- **Centralized Error Forwarding:** Unexpected errors in `DashBoardController.start()` are passed directly to Express error middleware via `next(error)`.

---

## Integration Example

```javascript
const express = require('express');
const iAgentRoutes = require('./routes/iAgentRoutes');
const DashBoardController = require('./MVC/controllers/dashBoardController');

const app = express();
app.use(express.json());

// Mount AI Agent REST API under /api
app.use('/api', iAgentRoutes);

// Mount Dashboard & SSE endpoints
const dashboardController = new DashBoardController();
app.get('/dashboard', dashboardController.start);
app.get('/dashboard/stream', (req, res) => dashboardController.stream(req, res));
app.get('/dashboard/expired/:sessionId', (req, res) => dashboardController.getExpiredSessionInfo(req, res));
app.post('/dashboard/close/:sessionId', (req, res) => dashboardController.closureNotify(req, res));
app.post('/dashboard/close-all', (req, res) => dashboardController.closureNotifyAll(req, res));

app.listen(3000, () => {
    console.log('Ollama AI Agent API & Session Monitor running on port 3000');
});
```


=========================================================================================



# Ollama Session Monitor y API REST de Agentes IA

API REST y plataforma de monitoreo en tiempo real mediante **Server-Sent Events (SSE)** construida con **Node.js** y **Express** para orquestar sesiones de agentes de IA en Ollama, configuraciones de modelos personalizados, intercambio de mensajes y supervisión en vivo.

---

## Tabla de Contenidos

- [Descripción General](#descripción-general)
- [Arquitectura y Módulos](#arquitectura-y-módulos)
- [API REST de Agentes IA (`/api`)](#api-rest-de-agentes-ia-api)
  - [1. Inicializar Sesión de Agente](#1-inicializar-sesión-de-agente)
  - [2. Enviar Mensaje al Agente](#2-enviar-mensaje-al-agente)
  - [3. Crear Modelo Personalizado](#3-crear-modelo-personalizado)
  - [4. Reparar / Actualizar System Prompt del Modelo](#4-reparar--actualizar-system-prompt-del-modelo)
  - [5. Consultar Sesión Expirada](#5-consultar-sesión-expirada)
  - [6. Notificación de Cierre de Sesión](#6-notificación-de-cierre-de-sesión)
- [Dashboard y Monitor en Tiempo Real (`DashBoardController`)](#dashboard-y-monitor-en-tiempo-real-dashboardcontroller)
  - [1. Renderizar Vista del Dashboard](#1-renderizar-vista-del-dashboard)
  - [2. Flujo de Estadísticas en Tiempo Real (SSE)](#2-flujo-de-estadísticas-en-tiempo-real-sse)
  - [3. Obtener Historial de Sesión Expirada](#3-obtener-historial-de-sesión-expirada)
  - [4. Cerrar una Sesión Individual](#4-cerrar-una-sesión-individual)
  - [5. Cerrar Múltiples Sesiones (Lote)](#5-cerrar-múltiples-sesiones-lote)
- [Seguridad y Notas de Implementación](#seguridad-y-notas-de-implementación)
- [Ejemplo de Integración](#ejemplo-de-integración)

---

## Descripción General

Este proyecto integra dos capas principales para interactuar con **Ollama** y supervisar las sesiones activas:

1. **API de Agentes IA (`iAgentRoutes` + `iAgentController`):** Expone endpoints bajo `/api/*` para inicializar sesiones con estado, enviar *prompts*, crear modelos personalizados en Ollama (`Modelfile`), actualizar instrucciones de sistema y archivar sesiones cerradas o expiradas.
2. **Monitor de Sesiones (`DashBoardController`):** Ofrece vistas renderizadas en servidor, conexiones **Server-Sent Events (SSE)** en tiempo real sin *polling* y controles administrativos para el cierre de sesiones.

---

## Arquitectura y Módulos

| Módulo | Ruta | Descripción |
| :--- | :--- | :--- |
| `iAgentRoutes` | `./routes/iAgentRoutes.js` | Enrutador de Express que define los endpoints `/api/*` preservando el contexto `this` del controlador mediante funciones flecha. |
| `iAgentController` | `../MVC/controllers/iAgentController` | Controlador principal que gestiona el ciclo de vida de agentes en Ollama, historiales, modelos personalizados y emite eventos `statsUpdated`. |
| `DashBoardController` | `../MVC/controllers/dashBoardController` | Controlador encargado del renderizado HTML del dashboard, flujos SSE y acciones administrativas sobre sesiones. |
| `DashBoardService` | `../services/dashboardService` | Capa de servicio que respalda las operaciones de datos y lógica de negocio del panel. |

---

## API REST de Agentes IA (`/api`)

Todos los endpoints listados a continuación están definidos en `iAgentRoutes.js` y montados bajo el prefijo `/api`.

### 1. Inicializar Sesión de Agente

Inicializa una nueva sesión de agente IA con su modelo de Ollama, *system prompt* y parámetros de ejecución.

- **Endpoint:** `POST /api/init-agent`
- **Controlador:** `iAgentController.initAgent(req, res)`
- **Ejemplo de Cuerpo de Petición (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345",
    "model": "llama3",
    "system": "Eres un asistente técnico útil y preciso.",
    "parameters": {
      "temperature": 0.7
    }
  }
  ```

---

### 2. Enviar Mensaje al Agente

Envía un mensaje o *prompt* del usuario a una sesión de agente activa y devuelve la respuesta generada.

- **Endpoint:** `POST /api/send-message`
- **Controlador:** `iAgentController.sendMessage(req, res)`
- **Ejemplo de Cuerpo de Petición (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345",
    "message": "Explica cómo funcionan los Server-Sent Events en Node.js."
  }
  ```

---

### 3. Crear Modelo Personalizado

Crea una configuración de modelo personalizado o definición `Modelfile` en Ollama.

- **Endpoint:** `POST /api/create-custom-model`
- **Controlador:** `iAgentController.createCustomModel(req, res)`
- **Ejemplo de Cuerpo de Petición (`application/json`):**
  ```json
  {
    "model": "custom-assistant",
    "from": "llama3",
    "system": "Eres un revisor de código conciso.",
    "parameters": {
      "temperature": 0.5
    }
  }
  ```

---

### 4. Reparar / Actualizar System Prompt del Modelo

Actualiza o repara el *system prompt* o la configuración de una sesión de modelo existente.

- **Endpoint:** `POST /api/fix-model-system`
- **Controlador:** `iAgentController.fixModelSystem(req, res)`
- **Ejemplo de Cuerpo de Petición (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345",
    "system": "Nuevas instrucciones de sistema para la sesión activa."
  }
  ```

---

### 5. Consultar Sesión Expirada

Consulta y recupera el historial de conversación o metadatos almacenados de una sesión expirada mediante petición POST.

- **Endpoint:** `POST /api/expired-session-consult`
- **Controlador:** `iAgentController.expiredSessionConsult(req, res)`
- **Ejemplo de Cuerpo de Petición (`application/json`):**
  ```json
  {
    "sessionId": "sess_12345"
  }
  ```

---

### 6. Notificación de Cierre de Sesión

Notifica al controlador de agentes para cerrar y archivar una o varias sesiones activas.

- **Endpoint:** `POST /api/closure-notify`
- **Controlador:** `iAgentController.closureNotify(req, res)`
- **Ejemplo de Cuerpo de Petición (`application/json`):**
  ```json
  {
    "activeSessionIds": ["sess_101", "sess_102"]
  }
  ```

---

## Dashboard y Monitor en Tiempo Real (`DashBoardController`)

> **Nota:** Las rutas base del dashboard dependen de cómo montes el controlador en tu aplicación Express (por ejemplo, `/dashboard`).

### 1. Renderizar Vista del Dashboard

Renderiza la plantilla HTML principal (`dashboardView`) inyectando un JSON sanitizado contra XSS con las estadísticas iniciales.

- **Controlador:** `dashboardController.start(req, res, next)`
- **Ruta Sugerida:** `GET /dashboard`
- **Respuesta:** `text/html` (Variables de plantilla `title` e `initialDataJson`)

---

### 2. Flujo de Estadísticas en Tiempo Real (SSE)

Establece una conexión persistente `text/event-stream`. Envía una instantánea inicial al conectarse y transmite actualizaciones cada vez que `iAgentController` emite `statsUpdated`.

- **Controlador:** `dashboardController.stream(req, res)`
- **Ruta Sugerida:** `GET /dashboard/stream`
- **Cabeceras:**
  - `Content-Type: text/event-stream`
  - `Cache-Control: no-cache`
  - `Connection: keep-alive`
- **Formato del Stream:**
  ```text
  data: {"activeSessions":3,"totalRequests":42,"modelsInUse":["llama3"]}

  ```

---

### 3. Obtener Historial de Sesión Expirada

Obtiene el historial de mensajes archivados de una sesión expirada mediante parámetro de ruta.

- **Controlador:** `dashboardController.getExpiredSessionInfo(req, res)`
- **Ruta Sugerida:** `GET /dashboard/expired/:sessionId`
- **Parámetros de Ruta:** `sessionId` *(string, obligatorio)*

---

### 4. Cerrar una Sesión Individual

Marca una sesión individual como inactiva en `iAgentController.activity`, normaliza `req.body.activeSessionIds = [sessionId]` y delega el cierre a `iAgentController.closureNotify`.

- **Controlador:** `dashboardController.closureNotify(req, res)`
- **Ruta Sugerida:** `POST /dashboard/close/:sessionId`
- **Parámetros de Ruta:** `sessionId` *(string, obligatorio)*

---

### 5. Cerrar Múltiples Sesiones (Lote)

Valida que `req.body.activeSessionIds` sea un arreglo válido y delega el cierre masivo a `iAgentController.closureNotify`.

- **Controlador:** `dashboardController.closureNotifyAll(req, res)`
- **Ruta Sugerida:** `POST /dashboard/close-all`
- **Respuesta de Error (`400 Bad Request`):**
  ```json
  {
    "error": "activeSessionIds array is required"
  }
  ```

---

## Seguridad y Notas de Implementación

- **Preservación del Contexto `this`:** En `iAgentRoutes.js`, cada ruta está envuelta en una función flecha (`(req, res) => iAgentController.metodo(req, res)`) para mantener el contexto de instancia de `iAgentController`. De igual forma, `DashBoardController` enlaza `this.start` en su constructor.
- **Mitigación de XSS:** `DashBoardController.start()` escapa los caracteres `<` a `\u003c` dentro de `initialDataJson` antes de renderizar `dashboardView`.
- **Limpieza de Suscripciones SSE:** `DashBoardController.stream()` desvincula el evento `statsUpdated` (`off('statsUpdated', ...)`) cuando el cliente cierra la conexión (`req.on('close')`).
- **Reenvío Centralizado de Errores:** Los errores inesperados en `DashBoardController.start()` se envían al *middleware* de errores de Express mediante `next(error)`.

---

## Ejemplo de Integración

```javascript
const express = require('express');
const iAgentRoutes = require('./routes/iAgentRoutes');
const DashBoardController = require('./MVC/controllers/dashBoardController');

const app = express();
app.use(express.json());

// Montar API REST de Agentes IA bajo /api
app.use('/api', iAgentRoutes);

// Montar rutas del Dashboard y SSE
const dashboardController = new DashBoardController();
app.get('/dashboard', dashboardController.start);
app.get('/dashboard/stream', (req, res) => dashboardController.stream(req, res));
app.get('/dashboard/expired/:sessionId', (req, res) => dashboardController.getExpiredSessionInfo(req, res));
app.post('/dashboard/close/:sessionId', (req, res) => dashboardController.closureNotify(req, res));
app.post('/dashboard/close-all', (req, res) => dashboardController.closureNotifyAll(req, res));

app.listen(3000, () => {
    console.log('API de Agentes Ollama y Monitor de Sesiones en el puerto 3000');
});
```
