import { useState, useEffect } from 'react';

export default function DashBoardPage() {

    const initialPayload = window.__INITIAL_DATA__?.stats || {
        defaultModel: 'N/A',
        totalActive: 0,
        totalSessionsInMemory: 0,
        sessions: [],
        expiredSessions: []
    };

    const [stats, setStats] = useState(initialPayload);
    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('active');
    const [selectedSessionId, setSelectedSessionId] = useState(null);
    const [inspectorTab, setInspectorTab] = useState('chat');
    const [expiredHistory, setExpiredHistory] = useState([]);
    const [loadingExpired, setLoadingExpired] = useState(false);


    const handleSelectSession = async (id) => {

        setSelectedSessionId(id);
        setInspectorTab('chat');
        setExpiredHistory([]);

        if (activeTab === 'expired') {
            setLoadingExpired(true);
            try {
                const response = await fetch(`/dashboard/expired/${id}`);
                if (response.ok) {
                    const data = await response.json();
                    setExpiredHistory(data.history || []);
                }
            } catch (error) {
                console.error('Error cargando historial expirado:', error);
            } finally {
                setLoadingExpired(false);
            }
        }
    };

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

    useEffect(() => {

        const eventSource = new EventSource('/dashboard/stream');

        eventSource.onmessage = (event) => {
            try {
                const liveData = JSON.parse(event.data);
                setStats(liveData);
            } catch (err) {
                console.error('Error parsing SSE event:', err);
            }
        };

        eventSource.onerror = (err) => {
            console.error('Error in the real-time connection:', err);
        };

        return () => {
            eventSource.close();
        };
    }, []);

    const selectedSession = activeTab === 'active'
        ? stats.sessions.find(s => s.id === selectedSessionId)
        : stats.expiredSessions.find(s => s.id === selectedSessionId);

    const activeChatHistory = activeTab === 'active' 
        ? (selectedSession?.history || []) 
        : expiredHistory;

return (
        <div className="dashboard-layout">

            <header className="dashboard-header">
                <div>
                    <h1>Intelligence Agent Dashboard</h1>
                    <span className="badge-model">Base Model : <strong>{stats.defaultModel}</strong></span>
                </div>
                <div className="header-actions">
                    <span className="live-indicator">
                        <span className="pulse-dot"></span> Live
                    </span>
                    <button className="btn-refresh" onClick={fetchStats} disabled={loading}>
                        {loading ? 'Synchronizing...' : 'Refresh'}
                    </button>
                </div>
            </header>

            <section className="kpi-grid">
                <div className="kpi-card">
                    <span className="kpi-title">Active Sessions</span>
                    <span className="kpi-value text-green">{stats.sessions?.length || 0}</span>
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

            <div className="main-workspace">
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
                                    <div className="session-item-header">
                                        <span className="session-id">#{session.id}</span>
                                        <span className={`status-pill ${session.isActive ? 'status-active' : 'status-idle'}`}>
                                            {session.isActive ? 'Activa' : 'Inactiva'}
                                        </span>
                                    </div>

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

                                    <div className="session-item-meta">
                                        <span>🤖 {session.model}</span>
                                        <span>💬 {session.messageCount} msgs</span>
                                    </div>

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
                            <div key={exp.id || idx} 
                            className={`session-item expired-item ${selectedSessionId === exp.id ? 'selected' : ''}`}
                            onClick={() => handleSelectSession(exp.id)}  >
                                <div className="session-item-header">
                                        <span className="session-id">#{exp.id}</span>
                                        <span className="status-pill status-expired">Expired</span>
                                    </div>

                                    <div className="session-item-app-info">
                                        <span className="app-badge">📱 {exp.appName || 'unknown'}</span>
                                    </div>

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
                <div className="chat-inspector">
                    {selectedSession ? (
                        <>
                            <div className="inspector-header">
                                <div>
                                    <h2>Sesión: #{selectedSession.id}</h2>
                                    <p className="inspector-subtitle">
                                        App: <strong>{selectedSession.appName || 'unknown'}</strong>
                                        {activeTab === 'active' && (
                                            <>
                                            {' '}| Model: <strong>{selectedSession.model}</strong> | Mode: <strong>{selectedSession.mode}</strong>
                                            </>
                                        )}
                                    </p>
                                </div>
                                <button className="btn-close" onClick={() => setSelectedSessionId(null)}>✕</button>
                            </div>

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
                                        <p className="empty-state">Cargando conversación...</p>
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

                            {inspectorTab === 'summary' && (
                                <div className="inspector-tab-content">
                                    {Array.isArray(selectedSession.summary) && selectedSession.summary.length > 0 ? (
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
                        <div className="inspector-placeholder">
                            <p>👈 Select a session to inspect its chat and optionally summaries and parameters.</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}