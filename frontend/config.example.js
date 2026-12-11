const isLocalEnvironment =
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1';

window.APP_CONFIG = {
  API_BASE_URL: isLocalEnvironment
    ? 'http://127.0.0.1:3000'
    : 'https://your-render-backend.onrender.com'
};
