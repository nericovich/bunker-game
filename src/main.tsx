import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import RoomsApp from './rooms/RoomsApp';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.pathname === '/play' ? <RoomsApp /> : <App />}
  </StrictMode>,
);
