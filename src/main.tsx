import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { PrivacyProvider } from './lib/PrivacyContext.tsx';
import { ToastProvider } from './lib/ToastContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <PrivacyProvider>
    <ToastProvider>
      <App />
    </ToastProvider>
  </PrivacyProvider>
);
