import React from 'react';
import ReactDOM from 'react-dom/client';

import '../public/css/IA_dashboard.css';
import '../public/js/IA_dashboard.js';

function IADashBoard() {

    const data = window.__INITIAL_DATA__ || {};
    if (data.title) document.title = data.title;

    return (
        <IADashBoardPage />
    );
}

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <IADashBoard />
    </React.StrictMode>
);