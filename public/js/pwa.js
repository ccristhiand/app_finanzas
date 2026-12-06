// Registra el service worker para que la app se pueda instalar
// (Chrome/Edge: icono "Instalar" en la barra de direcciones).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('No se pudo registrar el service worker:', err);
    });
  });
}
