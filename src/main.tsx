import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    try {
      registerSW({immediate: true});
    } catch {
      // Service worker registration optional in restricted iframe previews
    }
  } else {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const registration of registrations) {
          const scriptUrl =
            registration.active?.scriptURL ||
            registration.installing?.scriptURL ||
            registration.waiting?.scriptURL ||
            '';
          if (scriptUrl.includes('dev-sw.js')) {
            void registration.unregister();
          }
        }
      })
      .catch(() => {
        // Ignore in restricted iframe contexts
      });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
