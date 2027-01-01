import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ColorModeProvider } from './ColorMode';
import { AuthProvider } from './auth/AuthContext';
import { NotifyProvider } from './components/Notify';
import App from './App';
import { installEnterToNext } from './components/enterToNext';

installEnterToNext();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ColorModeProvider>
      <NotifyProvider>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </NotifyProvider>
    </ColorModeProvider>
  </React.StrictMode>,
);
