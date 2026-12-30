import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import RoomsApp from './rooms/RoomsApp';
import './index.css';
import { initializeAppearance } from './appearance';

// Apply the selected surface palette before React renders either entry point.
initializeAppearance();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.pathname === '/play' ? <RoomsApp /> : <App />}
  </StrictMode>,
);
