// Visor de procedimientos: el mismo procedimiento en tres vistas sincronizadas.
//  · Escena 3D (isométrica): cada paso es una estación; un marcador recorre el proceso.
//  · Diagrama de flujo: inicio, pasos, decisiones Sí/No y fin.
//  · Texto: el detalle del paso activo y, abajo, el procedimiento completo.
// Todo se arma desde el texto del procedimiento ("## N. Título" + viñetas), así
// que un procedimiento nuevo escrito con ese formato se dibuja solo.
import { useState, useEffect, useMemo, Fragment, createElement } from 'react';
import {
  Inbox, Bell, Package, Settings, ShieldCheck, Handshake, Search, RotateCcw, GitBranch,
  Wrench, Download, HardDrive, ShieldAlert, Gauge, RefreshCw, Flag, Phone, Mic, Users,
  CircleDot, Play, Pause, ChevronLeft, ChevronRight, FileText, ListOrdered, ArrowRight,
} from 'lucide-react';
import './ProcedimientoVisor.css';

import { parseProcedimiento, siguiente, slug } from './procedimiento';

// ── Presentación por tipo y por palabra clave ──────────────────────────────
const TIPO = {
  inicio:   { color: 'var(--estado-uso)',        label: 'Inicio' },
  paso:     { color: 'var(--neon-cyan)',         label: 'Paso' },
  decision: { color: 'var(--neon-amber)',        label: 'Decisión' },
  fin:      { color: 'var(--estado-disponible)', label: 'Fin' },
};
const ICONOS = [
  [/decision|persiste/, GitBranch], [/^fin|cierre|lecciones/, Flag], [/notific/, Bell],
  [/solicitud|reporte|deteccion/, Inbox], [/inventario|registro|recepcion/, Package],
  [/medios/, HardDrive], [/despliegue|instalacion/, Download], [/preparacion|configuracion/, Settings],
  [/telefonia/, Phone], [/captura|audio/, Mic], [/diagnostico/, Search], [/reinicio/, RotateCcw],
  [/reparacion|correctiva|hardware/, Wrench], [/contencion/, ShieldAlert], [/clasificacion|severidad/, Gauge],
  [/erradicacion|recuperacion/, RefreshCw], [/entrega/, Handshake], [/usuario/, Users],
  [/calidad|qa|verificacion|validacion|prueba/, ShieldCheck],
];
const iconoDe = (p) => ICONOS.find(([re]) => re.test(slug(p.corto)))?.[1] || CircleDot;

// Texto con **negrita**, *cursiva* y `código`
function Inline({ texto }) {
  return String(texto || '').split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/).map((t, i) =>
    t.startsWith('**') ? <b key={i}>{t.slice(2, -2)}</b>
      : t.startsWith('`') ? <code key={i}>{t.slice(1, -1)}</code>
      : t.startsWith('*') && t.length > 2 ? <em key={i}>{t.slice(1, -1)}</em>
      : <Fragment key={i}>{t}</Fragment>);
}

// ── Escena 3D isométrica ───────────────────────────────────────────────────
const S = 30;                                   // escala
const iso = (x, y, z = 0) => [(x - y) * S * 0.866, (x + y) * S * 0.5 - z * S];
const pts = (arr) => arr.map(p => iso(...p).join(',')).join(' ');

function Escena({ nodos, activo, onElegir }) {
  const COLS = 4, PASO = 2.6, W = 1.5;
  const est = nodos.map((p, i) => {
    const fila = Math.floor(i / COLS);
    const col = fila % 2 ? COLS - 1 - (i % COLS) : i % COLS;   // recorrido en zigzag
    return { p, i, x: col * PASO, y: fila * PASO };
  });
  const centro = (e, z = 0) => iso(e.x + W / 2, e.y + W / 2, z);
  const alto = (e) => (e.i === activo ? 1.1 : e.p.tipo === 'decision' ? 0.75 : 0.5);

  // Caminos: principal (secuencia) y ramas de decisión que saltan
  const lineas = [];
  est.forEach(e => {
    const j = siguiente(nodos, e.i);
    if (j != null) lineas.push({ a: e, b: est[j], rama: false });
    if (e.p.tipo === 'decision') (e.p.ramas || []).forEach(r => {
      const k = nodos.findIndex(x => x.n === r.destino);
      if (k >= 0 && k !== j) lineas.push({ a: e, b: est[k], rama: true, etiqueta: r.etiqueta });
    });
  });

  const todos = est.flatMap(e => [iso(e.x, e.y), iso(e.x + W, e.y + W), iso(e.x + W, e.y), iso(e.x, e.y + W), iso(e.x + W / 2, e.y + W / 2, 2.4)]);
  const xs = todos.map(p => p[0]), ys = todos.map(p => p[1]);
  const vb = [Math.min(...xs) - 40, Math.min(...ys) - 30, Math.max(...xs) - Math.min(...xs) + 80, Math.max(...ys) - Math.min(...ys) + 60];
  const orden = [...est].sort((a, b) => (a.x + a.y) - (b.x + b.y));     // de atrás hacia adelante
  const act = est[activo];
  const [tx, ty] = act ? centro(act, alto(act) + 1.35) : [0, 0];

  return (
    <svg className="pv-escena" viewBox={vb.join(' ')} role="img" aria-label="Reconstrucción 3D del procedimiento">
      <defs>
        <radialGradient id="pv-orbe"><stop offset="0%" stopColor="#fff" /><stop offset="45%" stopColor="var(--neon-cyan)" /><stop offset="100%" stopColor="var(--neon-cyan)" stopOpacity="0" /></radialGradient>
      </defs>
      {/* Piso */}
      {est.map(e => (
        <polygon key={`piso${e.i}`} className="pv-piso" points={pts([[e.x - 0.5, e.y - 0.5, 0], [e.x + W + 0.5, e.y - 0.5, 0], [e.x + W + 0.5, e.y + W + 0.5, 0], [e.x - 0.5, e.y + W + 0.5, 0]])} />
      ))}
      {lineas.map((l, k) => {
        const [x1, y1] = centro(l.a), [x2, y2] = centro(l.b);
        const hecho = !l.rama && l.b.i <= activo;
        return (
          <g key={`l${k}`}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} className={`pv-camino ${l.rama ? 'rama' : ''} ${hecho ? 'hecho' : ''}`} />
            {l.etiqueta && <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} className="pv-camino-etq">{l.etiqueta}</text>}
          </g>
        );
      })}
      {/* Estaciones */}
      {orden.map(e => {
        const h = alto(e), x = e.x, y = e.y, c = TIPO[e.p.tipo].color;
        const [ix, iy] = centro(e, h + 0.6);
        const estado = e.i === activo ? 'activo' : e.i < activo ? 'hecho' : '';
        return (
          <g key={`e${e.i}`} className={`pv-estacion ${estado}`} style={{ '--c': c }} onClick={() => onElegir(e.i)}
             role="button" tabIndex={0} aria-label={`Paso ${e.p.n}: ${e.p.corto}`}
             onKeyDown={ev => (ev.key === 'Enter' || ev.key === ' ') && onElegir(e.i)}>
            <polygon className="cara-izq" points={pts([[x, y + W, 0], [x + W, y + W, 0], [x + W, y + W, h], [x, y + W, h]])} />
            <polygon className="cara-der" points={pts([[x + W, y, 0], [x + W, y + W, 0], [x + W, y + W, h], [x + W, y, h]])} />
            <polygon className="cara-sup" points={pts([[x, y, h], [x + W, y, h], [x + W, y + W, h], [x, y + W, h]])} />
            <g className="pv-icono" transform={`translate(${ix - 15} ${iy - 15})`}>
              <circle cx="15" cy="15" r="15" />
              {createElement(iconoDe(e.p), { x: 7, y: 7, width: 16, height: 16 })}
            </g>
            <text className="pv-num" x={ix} y={iy + 30}>{e.p.n === 'fin' ? 'FIN' : e.p.n}</text>
          </g>
        );
      })}
      {/* Marcador que recorre el proceso */}
      {act && (
        <g className="pv-orbe" style={{ transform: `translate(${tx}px, ${ty}px)` }}>
          <circle r="16" fill="url(#pv-orbe)" />
          <circle r="4.5" fill="#fff" />
        </g>
      )}
    </svg>
  );
}

// ── Diagrama de flujo ──────────────────────────────────────────────────────
function Flujo({ nodos, activo, onElegir }) {
  const CX = 150, ANCHO = 220, ESP = 92, CARRIL = 300;
  const alto = (p) => (p.tipo === 'decision' ? 76 : p.tipo === 'paso' ? 52 : 44);
  const ys = nodos.map((_, i) => 34 + i * ESP);
  const idx = (n) => nodos.findIndex(x => x.n === n);
  const flechas = [];
  nodos.forEach((p, i) => {
    const j = siguiente(nodos, i);
    if (p.tipo === 'decision') {
      (p.ramas || []).forEach(r => {
        const k = idx(r.destino);
        if (k < 0) return;
        if (k === i + 1) flechas.push({ d: `M${CX},${ys[i] + alto(p) / 2} L${CX},${ys[k] - alto(nodos[k]) / 2 - 4}`, etq: r.etiqueta, ex: CX + 8, ey: ys[i] + alto(p) / 2 + 16, de: i });
        else flechas.push({ d: `M${CX + ANCHO / 2},${ys[i]} L${CARRIL},${ys[i]} L${CARRIL},${ys[k]} L${CX + (nodos[k].tipo === 'decision' ? ANCHO / 2 : ANCHO / 2) + 4},${ys[k]}`, etq: r.etiqueta, ex: CX + ANCHO / 2 + 10, ey: ys[i] - 8, de: i, rama: true });
      });
    } else if (j != null) {
      flechas.push({ d: `M${CX},${ys[i] + alto(p) / 2} L${CX},${ys[j] - alto(nodos[j]) / 2 - 4}`, de: i });
    }
  });
  const H = ys.at(-1) + 50;
  return (
    <svg className="pv-flujo" viewBox={`0 0 ${CARRIL + 24} ${H}`} role="img" aria-label="Diagrama de flujo del procedimiento">
      <defs>
        <marker id="pv-punta" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="pv-punta" />
        </marker>
      </defs>
      {flechas.map((f, k) => (
        <g key={k} className={`pv-flecha ${f.rama ? 'rama' : ''} ${f.de < activo ? 'hecho' : ''}`}>
          <path d={f.d} markerEnd="url(#pv-punta)" />
          {f.etq && <text x={f.ex} y={f.ey}>{f.etq}</text>}
        </g>
      ))}
      {nodos.map((p, i) => {
        const y = ys[i], h = alto(p), c = TIPO[p.tipo].color;
        const forma = p.tipo === 'decision'
          ? <polygon points={`${CX},${y - h / 2} ${CX + ANCHO / 2},${y} ${CX},${y + h / 2} ${CX - ANCHO / 2},${y}`} />
          : <rect x={CX - ANCHO / 2} y={y - h / 2} width={ANCHO} height={h} rx={p.tipo === 'paso' ? 10 : h / 2} />;
        const tw = p.tipo === 'decision' ? ANCHO * 0.62 : ANCHO - 20;
        return (
          <g key={i} className={`pv-nodo ${i === activo ? 'activo' : i < activo ? 'hecho' : ''}`} style={{ '--c': c }}
             onClick={() => onElegir(i)} role="button" tabIndex={0} aria-label={`${TIPO[p.tipo].label}: ${p.corto}`}
             onKeyDown={ev => (ev.key === 'Enter' || ev.key === ' ') && onElegir(i)}>
            {forma}
            <foreignObject x={CX - tw / 2} y={y - h / 2} width={tw} height={h}>
              <div className="pv-nodo-txt">
                {p.n !== 'fin' && p.tipo !== 'fin' && <span>{p.n}.</span>} {p.corto}
              </div>
            </foreignObject>
          </g>
        );
      })}
    </svg>
  );
}

// ── Visor ──────────────────────────────────────────────────────────────────
export default function ProcedimientoVisor({ procedimiento }) {
  const { intro, nodos } = useMemo(() => parseProcedimiento(procedimiento.contenido), [procedimiento.contenido]);
  const [activo, setActivo] = useState(0);
  const [reproduciendo, setReproduciendo] = useState(false);
  const p = nodos[activo];

  useEffect(() => {
    if (!reproduciendo) return undefined;
    const t = setTimeout(() => {
      const j = siguiente(nodos, activo);
      if (j == null) setReproduciendo(false); else setActivo(j);
    }, 3200);
    return () => clearTimeout(t);
  }, [reproduciendo, activo, nodos]);

  const elegir = (i) => { setReproduciendo(false); setActivo(i); };
  const anterior = () => elegir(Math.max(0, activo - 1));
  const proximo = () => { const j = siguiente(nodos, activo); if (j != null) elegir(j); };
  const reproducir = () => {
    if (!reproduciendo && siguiente(nodos, activo) == null) setActivo(0);
    setReproduciendo(!reproduciendo);
  };

  if (!nodos.length) {
    return <pre className="pv-crudo">{procedimiento.contenido}</pre>;
  }
  return (
    <div className="pv">
      <header className="pv-cabecera">
        <div>
          <h3>{procedimiento.titulo.replace(/^Procedimiento:\s*/i, '')}</h3>
          {intro && <p>{intro}</p>}
        </div>
        <div className="pv-controles" role="group" aria-label="Recorrer el procedimiento">
          <button className="btn btn-secondary btn-sm" onClick={anterior} disabled={activo === 0} aria-label="Paso anterior"><ChevronLeft size={15} /></button>
          <button className="btn btn-primary btn-sm" onClick={reproducir}>
            {reproduciendo ? <><Pause size={14} /> Pausar</> : <><Play size={14} /> Reproducir</>}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={proximo} disabled={siguiente(nodos, activo) == null} aria-label="Paso siguiente"><ChevronRight size={15} /></button>
          <span className="pv-contador">{activo + 1} / {nodos.length}</span>
        </div>
      </header>
      <div className="pv-progreso"><span style={{ width: `${((activo + 1) / nodos.length) * 100}%` }} /></div>

      <div className="pv-grid">
        <section className="pv-panel pv-panel-flujo card">
          <h4><ListOrdered size={14} /> Diagrama de flujo</h4>
          <Flujo nodos={nodos} activo={activo} onElegir={elegir} />
        </section>

        <div className="pv-col">
          <section className="pv-panel card">
            <h4><Package size={14} /> Reconstrucción 3D</h4>
            <Escena nodos={nodos} activo={activo} onElegir={elegir} />
            <ul className="pv-leyenda">
              {Object.entries(TIPO).map(([k, t]) => <li key={k} style={{ '--c': t.color }}>{t.label}</li>)}
            </ul>
          </section>

          <section className="pv-panel pv-paso card" style={{ '--c': TIPO[p.tipo].color }} aria-live="polite">
            <div className="pv-paso-top">
              <span className="pv-paso-icono">{createElement(iconoDe(p), { size: 18 })}</span>
              <div>
                <small>{TIPO[p.tipo].label}{p.n !== 'fin' ? ` · Paso ${p.n}` : ''}</small>
                <h4>{p.corto}</h4>
              </div>
            </div>
            {p.tipo === 'decision' && p.ramas?.length ? (
              <div className="pv-ramas">
                {p.ramas.map(r => {
                  const k = nodos.findIndex(x => x.n === r.destino);
                  return (
                    <button key={r.etiqueta} className="pv-rama" onClick={() => k >= 0 && elegir(k)}>
                      <b>{r.etiqueta}</b>{r.detalle && <em> ({r.detalle})</em>}
                      <span><Inline texto={r.texto} /></span>
                      <small><ArrowRight size={12} /> {k >= 0 ? (nodos[k].n === 'fin' || nodos[k].tipo === 'fin' ? 'Ir al cierre' : `Ir al paso ${nodos[k].n}`) : ''}</small>
                    </button>
                  );
                })}
              </div>
            ) : p.items.length ? (
              <ul className="pv-items">
                {p.items.map((it, k) => (
                  <li key={k}>{it.label && <b>{it.label}: </b>}<Inline texto={it.texto} /></li>
                ))}
              </ul>
            ) : <p className="pv-vacio">El procedimiento termina aquí.</p>}
          </section>
        </div>
      </div>

      <details className="pv-completo card">
        <summary><FileText size={14} /> Ver el procedimiento completo</summary>
        <ol>
          {nodos.filter(x => !x.virtual).map((x) => (
            <li key={x.n}>
              <button className="pv-completo-titulo" onClick={() => elegir(nodos.indexOf(x))}>{x.n}. {x.titulo}</button>
              <ul>{x.items.map((it, k) => <li key={k}>{it.label && <b>{it.label}: </b>}<Inline texto={it.texto} /></li>)}</ul>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
