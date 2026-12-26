import { createRoot } from 'react-dom/client';
import { installDebugLog } from './lib/debugLog.js';
import { App } from './App.jsx';
import { watchTheme } from './lib/prefs.js';
import './styles.css';

// Recording for the debug console starts before anything else can go wrong.
installDebugLog();
watchTheme();

createRoot(document.getElementById('root')).render(<App />);
