// Desarme 3D: cada bloque visible se voltea hacia atrás y cae, uno tras otro.
// Devuelve una función que cancela las animaciones (para bloques que siguen
// en pantalla después del cambio).
const sinMovimiento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function desarmar(selector) {
  if (sinMovimiento() || document.hidden) return Promise.resolve(() => {});
  const els = [...document.querySelectorAll(selector)]
    .filter(el => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > 0 && r.top < innerHeight; })
    .slice(0, 14);
  const anims = els.map((el, i) => el.animate([
    { transform: 'perspective(900px) rotateX(0) translateZ(0)', opacity: 1 },
    { transform: 'perspective(900px) rotateX(85deg) translateY(-24px) translateZ(-120px)', opacity: 0 },
  ], { duration: 170, delay: i * 28, easing: 'cubic-bezier(.55,0,.8,.3)', fill: 'forwards' }));
  anims.forEach((a, i) => { els[i].style.transformOrigin = '50% 0'; });
  const cancelar = () => { anims.forEach(a => a.cancel()); els.forEach(el => { el.style.transformOrigin = ''; }); };
  const tope = new Promise(r => setTimeout(r, 650));
  return Promise.race([Promise.all(anims.map(a => a.finished.catch(() => {}))), tope]).then(() => cancelar);
}

export const PIEZAS_PAGINA = '.tab-fade > * > *:not(.modal-overlay):not(.edp-overlay):not(.bulk-bar):not(.toast)';
