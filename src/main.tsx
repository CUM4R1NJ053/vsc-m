import { render } from 'preact';
import { App } from './app.js';
import './styles.css';

const root = document.getElementById('app');

if (!root) {
  throw new Error('No se encontró #app en index.html');
}

const missing: string[] = [];
if (typeof WebSocket === 'undefined') missing.push('WebSocket');
try {
  if (typeof localStorage === 'undefined') missing.push('localStorage');
} catch {
  missing.push('localStorage');
}

if (missing.length > 0) {
  root.innerHTML = `<div style="padding:16px;font-family:sans-serif;color:#eef3f7;background:#101418;min-height:100vh">
    <h2>WebView incompatible</h2>
    <p>Faltan capacidades del navegador (${missing.join(', ')}). Actualiza <strong>Android System WebView</strong> desde Google Play e inténtalo de nuevo.</p>
  </div>`;
} else {
  render(<App />, root);
}
