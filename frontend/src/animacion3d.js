// Desarme 3D: cada bloque visible se voltea hacia atrás y cae, uno tras otro.
// Devuelve una función que cancela las animaciones (para bloques que siguen
// en pantalla después del cambio).
const sinMovimiento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function desarmar(selector) {
  if (sinMovimiento() || document.hidden) return Promise.resolve(() => {});
  const els = [...document.querySelectorAll(selector)]
    .filter(el => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > 0 && r.top < innerHeight; })
    .slice(0, 14);
  // Holograma que se apaga: glitch lateral, colapsa a una línea cian y se va
  const anims = els.map((el, i) => el.animate([
    { transform: 'none', opacity: 1, filter: 'none' },
    { transform: 'translateX(5px) skewX(-10deg)', filter: 'hue-rotate(80deg) brightness(1.7)', offset: 0.2 },
    { transform: 'translateX(-4px) skewX(6deg)', opacity: 0.6, offset: 0.35 },
    { transform: 'scaleY(0.03)', opacity: 1, filter: 'brightness(3) drop-shadow(0 0 10px #00f5ff)', offset: 0.7 },
    { transform: 'scaleY(0.03) scaleX(0)', opacity: 0, filter: 'brightness(3) drop-shadow(0 0 10px #00f5ff)' },
  ], { duration: 260, delay: i * 30, easing: 'linear', fill: 'forwards' }));
  els.forEach(el => { el.style.transformOrigin = '50% 50%'; });
  const cancelar = () => { anims.forEach(a => a.cancel()); els.forEach(el => { el.style.transformOrigin = ''; }); };
  const tope = new Promise(r => setTimeout(r, 650));
  return Promise.race([Promise.all(anims.map(a => a.finished.catch(() => {}))), tope]).then(() => cancelar);
}

export const PIEZAS_PAGINA = '.tab-fade > * > *:not(.modal-overlay):not(.edp-overlay):not(.bulk-bar):not(.toast)';
