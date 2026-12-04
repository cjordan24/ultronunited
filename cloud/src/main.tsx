import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
// The local Mission Control's stylesheet, reused as-is (theme, orb, one workspace), then the few cloud additions.
import '../../src/styles.css';
import './cloud.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
