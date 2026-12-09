import React from 'react';
import ReactDOM from 'react-dom/client';
import 'bootstrap/dist/css/bootstrap.min.css';
import './App.css';
import './motion.css';
import App from './App';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('The app root element was not found.');
}

ReactDOM.createRoot(rootElement).render(<App />);
