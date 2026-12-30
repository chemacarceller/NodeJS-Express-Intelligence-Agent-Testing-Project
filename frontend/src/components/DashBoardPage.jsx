import { useState, useEffect } from 'react';

/**
 * Main Dashboard component for monitoring active and expired AI agent sessions in real time.
 *
 * Connects to a Server-Sent Events (SSE) stream for live statistics updates, allows manual
 * synchronization, provides individual and bulk session termination controls, and renders a
 * detailed session inspector (chat history, summaries, and model parameters).
 *
 * @component
 * @returns {JSX.Element} The rendered dashboard interface.
 */
export default function DashBoardPage() {

    // Hydrate initial state from server-injected window payload or fallback defaults
    const initialPayload = window.__INITIAL_DATA__?.stats || {
        defaultModel: 'N/A',
        totalActive: 0,
        totalSessionsInMemory: 0,
        sessions: [],
        expiredSessions: []
    };

    // Core dashboard and navigation states
    const [stats, setStats] = useState(initialPayload);
    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('active');
    const [selectedSessionId, setSelectedSessionId] = useState(null);
    const [inspectorTab, setInspectorTab] = useState('chat');

    // State for archived history of expired sessions
    const [expiredHistory, setExpiredHistory] = useState([]);
    const [loadingExpired, setLoadingExpired] = useState(false);

    // States for individual and bulk session closure workflows
    const [closingId, setClosingId] = useState(null);
    const [closingAll, setClosingAll] = useState(false);
    const [confirmCloseAll, setConfirmCloseAll] = useState(false);

    const [expiredMeta, setExpiredMeta] = useState({ closureReason: null, dbErrorReason: null });


    /**
     * Selects a session for inspection and fetches its archived chat history
     * from the server if the session belongs to the expired tab.
     *
     * @async
     * @param {string|number} id - The unique identifier of the selected session.
     * @returns {Promise<void>}
     */
    const handleSelectSession = async (id) => {

        // Reset inspector view to default chat tab and clear previous expired history
        setSelectedSessionId(id);
        setInspectorTab('chat');
        setExpiredHistory([]);
        setExpiredMeta({ closureReason: null, dbErrorReason: null });

        // Fetch historical messages from disk/logs only when inspecting expired sessions
        if (activeTab === 'expired') {

            setLoadingExpired(true);

            try {

                const response = await fetch(`/dashboard/expired/${id}`);

                if (response.ok) {

                    const data = await response.json();
                    setExpiredHistory(data.history || []);
                    setExpiredMeta({
                        closureReason: data.closureReason || null,
                        dbErrorReason: data.dbErrorReason || null
                    });
                }

            } catch (error) {
                console.error('Error loading expired history:', error);
            } finally {
                setLoadingExpired(false);
            }
        }
    };

    /**
     * Manually fetches the latest dashboard statistics from the server API.
     *
     * @async
     * @returns {Promise<void>}
     */
    const fetchStats = async () => {
        try {
            setLoading(true);
            const response = await fetch('/dashboard/stats');
            if (response.ok) {
                const data = await response.json();
                setStats(data);
            }
        } catch (error) {
            console.error('Error updating the dashboard:', error);
        } finally {
            setLoading(false);
        }
    };

    /**
     * Sends a closure notification request to terminate a single active session.
     *
     * @async
     * @param {React.MouseEvent<HTMLButtonElement>} e - Click event object.
     * @param {string|number} id - The unique identifier of the session to close.
     * @returns {Promise<void>}
     */
    const handleCloseSession = async (e, id) => {
        // Prevent triggering the parent card's onClick selection handler
        e.stopPropagation();
        setClosingId(id);

        try {
            const response = await fetch(`/dashboard/closureNotify/${id}`);
            // Deselect the session from the inspector if it was currently open
            if (response.ok && selectedSessionId === id) {
                setSelectedSessionId(null);
            }
        } catch (error) {
            console.error('Network error while closing session:', error);
        } finally {
            setClosingId(null);
        }
    };

    /**
     * Handles the two-step confirmation click pattern required before closing all sessions.
     * Resets confirmation state automatically after 4 seconds if unconfirmed.
     *
     * @returns {void}
     */
    const handleCloseAllClick = () => {
        if (!confirmCloseAll) {
            setConfirmCloseAll(true);
            setTimeout(() => setConfirmCloseAll(false), 4000);
            return;
        }
        setConfirmCloseAll(false);
        executeCloseAllSessions();
    };

    /**
     * Sends all active session IDs in a batch POST request to close every active session.
     *
     * @async
     * @returns {Promise<void>}
     */
    const executeCloseAllSessions = async () => {
        if (!stats.sessions || stats.sessions.length === 0) return;

        // Collect all currently active session IDs
        const allIds = stats.sessions.map(session => session.id);
        setClosingAll(true);

        try {
            const response = await fetch('/dashboard/closureNotifyAll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ activeSessionIds: allIds })
            });

            // Clear inspector selection if viewing active sessions
            if (response.ok && activeTab === 'active') {
                setSelectedSessionId(null);
            }
        } catch (error) {
            console.error('Network error while closing all sessions:', error);
        } finally {
            setClosingAll(false);
        }
    };

    /**
     * Subscribes to real-time dashboard statistics updates via Server-Sent Events (SSE)
     * on component mount and cleans up the connection on unmount.
     */
    useEffect(() => {
        
        const eventSource = new EventSource('/dashboard/stream');

        // Parse and apply incoming live statistics payloads
        eventSource.onmessage = (event) => {
            try {
                const liveData = JSON.parse(event.data);
                setStats(liveData);
            } catch (err) {
                console.error('Error parsing SSE event:', err);
            }
        };

        // Log stream connection errors
        eventSource.onerror = (err) => {
            console.error('Error in the real-time connection:', err);
        };

        // Close SSE connection when the component unmounts
        return () => {
            eventSource.close();
        };
    }, []);

    // Resolve the currently selected session object based on the active tab
    const selectedSession = activeTab === 'active'
        ? stats.sessions.find(s => s.id === selectedSessionId)
        : stats.expiredSessions.find(s => s.id === selectedSessionId);

    // Determine which chat history source to display (in-memory vs. fetched log)
    const activeChatHistory = activeTab === 'active' 
        ? (selectedSession?.history || []) 
        : expiredHistory;
        

    return (
        <div className="dashboard-layout">

            {/* Top Header: Title, Base Model Badge, Live Status, and Global Actions */}
            <header className="dashboard-header">
                <div>
                    <h1>Intelligence Agent Dashboard</h1>
                    <span className="badge-model">Base Model : <strong>{stats.defaultModel}</strong></span>
                </div>
                <div className="header-actions">
                    <span className="live-indicator">
                        <span className="pulse-dot"></span> Live
                    </span>
                    {/* Render bulk close button only when active sessions exist */}
                    {stats.sessions?.length > 0 && (
                        <button
                            className={`btn-close-all ${confirmCloseAll ? 'confirming' : ''}`}
                            onClick={handleCloseAllClick}
                            disabled={closingAll || loading}
                        >
                            {closingAll
                                ? 'Closing All...'
                                : confirmCloseAll
                                    ? `Confirm Close All (${stats.sessions.length})?`
                                    : `Close All (${stats.sessions.length})`}
                        </button>
                    )}
                    <button className="btn-refresh" onClick={fetchStats} disabled={loading}>
                        {loading ? 'Synchronizing...' : 'Refresh'}
                    </button>
                </div>
            </header>

            {/* KPI Summary Cards */}
            <section className="kpi-grid">
                <div className="kpi-card">
                    <span className="kpi-title">Active Sessions</span>
                    <span className="kpi-value text-green">{stats.sessions?.filter((session) => session.isActive).length || 0}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-title">Total in Memory</span>
                    <span className="kpi-value">{stats.sessions?.length || 0}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-title">Expired Sessions</span>
                    <span className="kpi-value text-muted">{stats.expiredSessions?.length || 0}</span>
                </div>
            </section>

            {/* Main Workspace: Split View (Session List on Left, Inspector on Right) */}
            <div className="main-workspace">

                {/* Left Panel: Sessions List & Tab Switcher */}
                <div className="sessions-panel">
                    <div className="tabs">
                        <button 
                            className={`tab ${activeTab === 'active' ? 'active' : ''}`}
                            onClick={() => { setActiveTab('active'); setSelectedSessionId(null); }}
                        >
                            In Memory ({stats.sessions.length})
                        </button>
                        <button 
                            className={`tab ${activeTab === 'expired' ? 'active' : ''}`}
                            onClick={() => { setActiveTab('expired'); setSelectedSessionId(null); }}
                        >
                            Expired ({stats.expiredSessions.length})
                        </button>
                    </div>

                    {/* Conditional Session List Rendering based on Active Tab */}
                    {activeTab === 'active' ? (
                        <div className="session-list">
                            {stats.sessions.length === 0 && (
                                <p className="empty-state">There are no sessions in memory.</p>
                            )}
                            {stats.sessions.map(session => (
                                <div 
                                    key={session.id} 
                                    className={`session-item ${selectedSessionId === session.id ? 'selected' : ''}`}
                                    onClick={() => setSelectedSessionId(session.id)}
                                >
                                    {/* Card Header: Session ID, Status Pill, and Individual Close Button */}
                                    <div className="session-item-header">
                                        <span className="session-id">#{session.id}</span>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <span className={`status-pill ${session.isActive ? 'status-active' : 'status-idle'}`}>
                                                {session.isActive ? 'Active' : 'Inactive'}
                                            </span>
                                            <button
                                                className="btn-close-session"
                                                onClick={(e) => handleCloseSession(e, session.id)}
                                                disabled={closingId === session.id || closingAll}
                                                title="Close session"
                                            >
                                                {closingId === session.id ? 'Closing...' : 'Close'}
                                            </button>
                                        </div>
                                    </div>

                                    {/* App Name & Formatted Creation Timestamp */}
                                    <div className="session-item-app-info">
                                        <span className="app-badge">📱 {session.appName}</span>
                                        {session.creationDate && (
                                            <span className="creation-date">
                                                🕒 {new Date(session.creationDate).toLocaleString('es-ES', {
                                                    day: '2-digit',
                                                    month: '2-digit',
                                                    year: 'numeric',
                                                    hour: '2-digit',
                                                    minute: '2-digit'
                                                })}
                                            </span>
                                        )}
                                    </div>

                                    {/* Model & Message Count Metadata */}
                                    <div className="session-item-meta">
                                        <span>🤖 {session.model}</span>
                                        <span>💬 {session.messageCount} msgs</span>
                                    </div>

                                    {/* Model Type & Mode Tags */}
                                    <div className="session-item-tags">
                                        <span className="tag">{session.modelType}</span>
                                        <span className="tag">{session.mode}</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="session-list">
                            {stats.expiredSessions.length === 0 && (
                                <p className="empty-state">There is no history of expired sessions.</p>
                            )}
                            {stats.expiredSessions.map((exp, idx) => (
                                <div 
                                    key={exp.id || idx} 
                                    className={`session-item expired-item ${selectedSessionId === exp.id ? 'selected' : ''}`}
                                    onClick={() => handleSelectSession(exp.id)}
                                >
                                    {/* Expired Card Header */}
                                    <div className="session-item-header">
                                        <span className="session-id">#{exp.id}</span>
                                        <span className="status-pill status-expired">Expired</span>
                                    </div>

                                    {/* App Name Badge */}
                                    <div className="session-item-app-info">
                                        <span className="app-badge">📱 {exp.appName || 'unknown'}</span>
                                    </div>

                                    {/* Creation & Expiration Timestamps */}
                                    {(exp.creationDate || exp.expirationDate) && (
                                        <div className="session-item-meta">
                                            {exp.creationDate && (
                                                <span className="creation-date" title="Creation Date">
                                                    🕒 {new Date(exp.creationDate).toLocaleString('es-ES', {
                                                        day: '2-digit',
                                                        month: '2-digit',
                                                        year: 'numeric',
                                                        hour: '2-digit',
                                                        minute: '2-digit'
                                                    })}
                                                </span>
                                            )}

                                            {exp.expirationDate && (
                                                <span className="creation-date" title="Expiration date">
                                                    ⌛ {new Date(exp.expirationDate).toLocaleString('es-ES', {
                                                        day: '2-digit',
                                                        month: '2-digit',
                                                        year: 'numeric',
                                                        hour: '2-digit',
                                                        minute: '2-digit'
                                                    })}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Right Panel: Session Inspector */}
                <div className="chat-inspector">
                    {selectedSession ? (
                        <>
                            {/* Inspector Header: Session Details & Action Controls */}
                            <div className="inspector-header">
                                <div>
                                    <h2>Sesión: #{selectedSession.id}</h2>
                                    <p className="inspector-subtitle">
                                        App: <strong>{selectedSession.appName || 'unknown'}</strong>
                                        {activeTab === 'expired' && expiredMeta.closureReason && (
                                            <> | Reason: <strong>{expiredMeta.closureReason}</strong></>
                                        )}
                                        {activeTab === 'expired' && expiredMeta.dbErrorReason && (
                                            <span style={{ color: '#ef4444', display: 'block', marginTop: '4px' }}>
                                            ⚠️ DB Backup Warning: {expiredMeta.dbErrorReason}
                                            </span>
                                        )}                                    
                                    </p>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    {activeTab === 'active' && (
                                        <button
                                            className="btn-close-session"
                                            onClick={(e) => handleCloseSession(e, selectedSession.id)}
                                            disabled={closingId === selectedSession.id || closingAll}
                                        >
                                            {closingId === selectedSession.id ? 'Closing...' : 'Close'}
                                        </button>
                                    )}
                                    <button className="btn-close" onClick={() => setSelectedSessionId(null)}>✕</button>
                                </div>
                            </div>

                            {/* Inspector Sub-tabs (Chat, Summaries, Parameters) */}
                            <div className="inspector-tabs">
                                <button 
                                    className={`inspector-tab ${inspectorTab === 'chat' ? 'active' : ''}`}
                                    onClick={() => setInspectorTab('chat')}
                                >
                                    💬 Chat ({activeChatHistory?.length || 0})
                                </button>
                                {activeTab === 'active' && (
                                    <>
                                        <button 
                                            className={`inspector-tab ${inspectorTab === 'summary' ? 'active' : ''}`}
                                            onClick={() => setInspectorTab('summary')}
                                        >
                                            📝 Summaries
                                        </button>
                                        <button 
                                            className={`inspector-tab ${inspectorTab === 'params' ? 'active' : ''}`}
                                            onClick={() => setInspectorTab('params')}
                                        >
                                            ⚙️ Parameters
                                        </button>
                                    </>
                                )}
                            </div>

                            {/* Chat Tab Content: System Prompt & Message Bubbles */}
                            {inspectorTab === 'chat' && (
                                <>
                                    {selectedSession.systemPrompt && (
                                        <div className="system-prompt-box">
                                            <strong>System Prompt ({selectedSession.modelType}):</strong>
                                            <p>{selectedSession.systemPrompt}</p>
                                        </div>
                                    )}

                                    <div className="chat-messages">
                                        {loadingExpired ? (
                                            <p className="empty-state">Loading conversation...</p>
                                        ) : activeChatHistory.length > 0 ? (
                                            activeChatHistory.map((msg, index) => (
                                                <div key={index} className={`message-bubble ${msg.role}`}>
                                                    <span className="message-role">
                                                        {msg.role === 'user' ? '👤 User' : msg.role === 'system' ? '⚙️ System' : '🤖 Assistant'}
                                                    </span>
                                                    <div className="message-content">{msg.content}</div>
                                                </div>
                                            ))
                                        ) : (
                                            <p className="empty-state">This session does not yet have any recorded messages.</p>
                                        )}
                                    </div>
                                </>
                            )}

                            {/* Summaries Tab Content: Supports Object ({ text, count }), Array, and String formats */}
                            {inspectorTab === 'summary' && (
                                <div className="inspector-tab-content">
                                    {selectedSession.summary?.text && selectedSession.summary.text.trim() !== '' ? (
                                        <div className="summary-card">
                                            <span className="summary-badge">
                                                Cumulative Summary ({selectedSession.summary.count || 0} msgs condensed)
                                            </span>
                                            <p>{selectedSession.summary.text}</p>
                                        </div>
                                    ) : Array.isArray(selectedSession.summary) && selectedSession.summary.length > 0 ? (
                                        <div className="summary-list">
                                            {selectedSession.summary.map((item, idx) => (
                                                <div key={idx} className="summary-card">
                                                    <span className="summary-badge">Summary #{idx + 1}</span>
                                                    <p>{typeof item === 'string' ? item : JSON.stringify(item, null, 2)}</p>
                                                </div>
                                            ))}
                                        </div>
                                    ) : typeof selectedSession.summary === 'string' && selectedSession.summary.trim() !== '' ? (
                                        <div className="summary-card">
                                            <span className="summary-badge">Cumulative Summary</span>
                                            <p>{selectedSession.summary}</p>
                                        </div>
                                    ) : (
                                        <p className="empty-state">No summaries have been generated for this conversation yet.</p>
                                    )}
                                </div>  
                            )}

                            {/* Parameters Tab Content: Formatted JSON Viewer for Model Overrides */}
                            {inspectorTab === 'params' && (
                                <div className="inspector-tab-content">
                                    <div className="params-header">
                                        <span>Active model configuration (<code>this.parameters</code>)</span>
                                    </div>
                                    {selectedSession.parameters && Object.keys(selectedSession.parameters).length > 0 ? (
                                        <pre className="json-viewer">
                                            {JSON.stringify(selectedSession.parameters, null, 2)}
                                        </pre>
                                    ) : (
                                        <p className="empty-state">This session uses the model's default parameters (without overrides).</p>
                                    )}
                                </div>
                            )}
                        </>
                    ) : (
                        /* Placeholder when no session is selected */
                        <div className="inspector-placeholder">
                            <p>👈 Select a session to inspect its chat and optionally summaries and parameters.</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}