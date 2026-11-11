import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import styles from './style.css';
const style = document.createElement('style');
style.textContent = styles;
document.head.appendChild(style);
createRoot(document.getElementById('root')).render(<App />);
