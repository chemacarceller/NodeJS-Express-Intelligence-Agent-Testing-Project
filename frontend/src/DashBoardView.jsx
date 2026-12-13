import React from 'react';
import ReactDOM from 'react-dom/client';

import '../public/css/dashboard.css';
import '../public/js/dashboard.js';

import DashBoardPage from './components/DashBoardPage'

export default function DashBoardView() {

    const data = window.__INITIAL_DATA__ || {};
    if (data.title) document.title = data.title;

    return (
        <DashBoardPage />
    );
}

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <DashBoardView />
    </React.StrictMode>
);