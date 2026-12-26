import React from 'react';
import ReactDOM from 'react-dom/client';

// Import legacy or external CSS and JS assets for the dashboard
import '../public/css/dashboard.css';
import '../public/js/dashboard.js';

// Import the main dashboard page component
import DashBoardPage from './components/DashBoardPage';

/**
 * Main entry view component for the Dashboard.
 * Reads initial server-injected data and updates the page title if provided.
 */
export default function DashBoardView() {
    
  // Retrieve initial data injected by the backend (Node.js) into the global window object
  const data = window.__INITIAL_DATA__ || {};
  
  // Dynamically set the browser tab title if specified in the initial payload
  if (data.title) document.title = data.title;

  return (
    <DashBoardPage />
  );
}

// Mount the React application into the DOM element with the ID 'root'
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <DashBoardView />
  </React.StrictMode>
);
