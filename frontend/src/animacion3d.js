// Animaciones estilo holograma (HUD). Solo se animan transform y opacity, que
// corren en la GPU; el brillo cian es un box-shadow fijo (.holo-on) que se pone
// mientras dura la animación, así no se repinta cuadro a cuadro.

const sinMovimiento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Bloques que se arman uno por uno
const BLOQUES = [
  '.card', '.stat-card', '.kpi-card', 'section', 'tbody tr', 'header',
  '.cm-area', '.cm-persona', '.rv-sec', '.rv-fila', '.correos-ajuste', '.correos-at',
  '.hoy-item', '.chart-card', '.form-group',
].join(',');
const EXCLUIR = '.modal-overlay, .modal-overlay *, .edp-overlay, .edp-overlay *, .bulk-bar, .toast, .hud-scan, .correos-barra *';

const enPantalla = (el) => {
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.width > 0 && r.bottom > 0 && r.top < innerHeight;
};

const ARMAR = [
  { opacity: 0, transform: 'perspective(800px) rotateX(-70deg) scaleX(0) scaleY(.04)' },
  { opacity: 1, transform: 'perspective(800px) rotateX(-40deg) scaleX(1) scaleY(.04)', offset: 0.28 },
  { opacity: 1, transform: 'perspective(800px) rotateX(0) scaleY(1)', offset: 0.6 },
  { opacity: 0.35, offset: 0.68 },
  { opacity: 1, transform: 'translateX(2px)', offset: 0.78 },
  { opacity: 0.7, transform: 'none', offset: 0.88 },
  { opacity: 1, transform: 'none' },
];
const DESARMAR = [
  { opacity: 1, transform: 'none' },
  { transform: 'translateX(5px) skewX(-10deg)', offset: 0.2 },
  { opacity: 0.5, transform: 'translateX(-4px) skewX(6deg)', offset: 0.35 },
  { opacity: 1, transform: 'scaleY(.03)', offset: 0.7 },
  { opacity: 0, transform: 'scaleX(0) scaleY(.03)' },
];

const animados = new WeakSet();

function armarLista(els) {
  // De arriba hacia abajo y de izquierda a derecha
  const orden = els
    .map(el => ({ el, r: el.getBoundingClientRect() }))
    .sort((a, b) => (Math.abs(a.r.top - b.r.top) > 8 ? a.r.top - b.r.top : a.r.left - b.r.left));
  orden.forEach(({ el }, i) => {
    animados.add(el);
    el.classList.add('holo-on');
    const a = el.animate(ARMAR, { duration: 420, delay: Math.min(i * 32, 650), easing: 'linear', fill: 'backwards' });
    const fin = () => el.classList.remove('holo-on');
    a.finished.then(fin, fin);
  });
}

function candidatos(raiz) {
  const lista = [...(raiz.matches?.(BLOQUES) ? [raiz] : []), ...raiz.querySelectorAll(BLOQUES)];
  const vis = lista.filter(el => !animados.has(el) && !el.matches(EXCLUIR) && enPantalla(el));
  // Solo las piezas más chicas: si un bloque contiene otros, se arman los de
  // adentro (así no se suman giros de un bloque dentro de otro).
  return vis.filter(el => !vis.some(o => o !== el && el.contains(o))).slice(0, 40);
}

// Arma los bloques que ya están y, durante `ms`, los que vayan apareciendo
// (por ejemplo cuando llegan los datos del servidor).
export function vigilarArmado(raiz, ms = 1800) {
  if (!raiz || sinMovimiento() || document.hidden) return () => {};
  armarLista(candidatos(raiz));
  let pendientes = [];
  let programado = false;
  const obs = new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) pendientes.push(n);
    if (programado) return;
    programado = true;
    queueMicrotask(() => {
      programado = false;
      const nuevos = new Set();
      for (const n of pendientes) candidatos(n).forEach(el => nuevos.add(el));
      pendientes = [];
      armarLista([...nuevos].slice(0, 40));
    });
  });
  obs.observe(raiz, { childList: true, subtree: true });
  const t = setTimeout(() => obs.disconnect(), ms);
  return () => { clearTimeout(t); obs.disconnect(); };
}

// Desarma los bloques visibles (glitch y colapso a una línea) y resuelve con
// una función que cancela las animaciones.
export function desarmar(selector) {
  if (sinMovimiento() || document.hidden) return Promise.resolve(() => {});
  const els = [...document.querySelectorAll(selector)]
    .filter(el => !el.matches(EXCLUIR) && enPantalla(el))
    .slice(0, 16);
  els.forEach(el => el.classList.add('holo-on'));
  const anims = els.map((el, i) => el.animate(DESARMAR, { duration: 240, delay: i * 28, easing: 'linear', fill: 'forwards' }));
  const cancelar = () => { anims.forEach(a => a.cancel()); els.forEach(el => el.classList.remove('holo-on')); };
  const tope = new Promise(r => setTimeout(r, 700));
  return Promise.race([Promise.all(anims.map(a => a.finished.catch(() => {}))), tope]).then(() => cancelar);
}

export const PIEZAS_PAGINA = '.tab-fade > * > *';
