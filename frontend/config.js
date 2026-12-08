/* ===========================================================
   ELDERCARE — Production, Cloud & Local API Configuration
   Dynamically adapts to:
   1. Cloud Unified Deployment (Render / Railway / VPS)
   2. Decoupled Static Host (via window.ELDERCARE_API_URL or localStorage)
   3. Local LAN Wi-Fi testing (e.g. http://10.x.x.x:10000)
   4. Localhost testing (http://localhost:10000)
   =========================================================== */

const API_BASE_URL = (() => {
  // Connect the deployed Vercel frontend to the Render API.
if (
  typeof window !== 'undefined' &&
  window.location.hostname === 'eldercare2-frontend.vercel.app'
) {
  window.ELDERCARE_API_URL = 'https://eldercare-api-spbd.onrender.com/api';
}
  if (typeof window !== 'undefined' && window.location) {
    // 1. Explicit runtime override if configured in HTML
    if (window.ELDERCARE_API_URL) {
      const clean = window.ELDERCARE_API_URL.replace(/\/+$/, '');
      return clean.endsWith('/api') ? clean : `${clean}/api`;
    }

    // 2. Storage override (useful when testing against remote cloud API from local browser)
    try {
      const stored = localStorage.getItem('ELDERCARE_API_URL');
      if (stored) {
        const clean = stored.replace(/\/+$/, '');
        return clean.endsWith('/api') ? clean : `${clean}/api`;
      }
    } catch (_) {}

    // 3. Direct disk file:// access
    if (window.location.protocol === 'file:') {
      return 'http://localhost:10000/api';
    }

    // 4. Standalone static dev server (VS Code Live Server on 5500/5501/5502, Vite on 5173/4173)
    if (['5500', '5501', '5502', '5173', '4173'].includes(window.location.port)) {
      return `${window.location.protocol}//${window.location.hostname}:10000/api`;
    }

    // 5. Default: same origin (Unified cloud deployment or localhost:10000 or LAN IP:10000)
    return `${window.location.origin}/api`;
  }
  return 'http://localhost:10000/api';
})();

