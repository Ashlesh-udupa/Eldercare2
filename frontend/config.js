
/* ===========================================================
   ELDERCARE — Production, Cloud & Local API Configuration
   Dynamically adapts to:
   1. Cloud Unified Deployment (Render / Railway / VPS)
   2. Decoupled Static Host (via window.ELDERCARE_API_URL or localStorage)
   3. Local LAN Wi-Fi testing
   4. Localhost testing
   =========================================================== */

// Connect production and preview Vercel deployments to Render.
if (
  typeof window !== 'undefined' &&
  window.location &&
  (
    window.location.hostname === 'eldercare2-frontend.vercel.app' ||
    (
      window.location.hostname.startsWith('eldercare2-frontend-') &&
      window.location.hostname.endsWith('.vercel.app')
    )
  )
) {
  window.ELDERCARE_API_URL = 'https://eldercare-api-spbd.onrender.com/api';
}

const API_BASE_URL = (() => {
  if (typeof window !== 'undefined' && window.location) {

    // 1. Explicit runtime override
    if (window.ELDERCARE_API_URL) {
      const clean = window.ELDERCARE_API_URL.replace(/\/+$/, '');
      return clean.endsWith('/api') ? clean : `${clean}/api`;
    }

    // 2. Storage override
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

    // 4. Local development servers
    if (['5500', '5501', '5502', '5173', '4173'].includes(window.location.port)) {
      return `${window.location.protocol}//${window.location.hostname}:10000/api`;
    }

    // 5. Default: same origin
    return `${window.location.origin}/api`;
  }

  return 'http://localhost:10000/api';
})();
