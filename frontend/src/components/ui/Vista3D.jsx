// Modelos 3D (isométricos, en SVG) para recorrer los edificios como si se
// caminara por ellos: la torre con sus pisos y el plano de un piso con sus
// mesas y puestos. Son quietos (sin animaciones en bucle) y cada pieza se
// puede tocar o elegir con el teclado. El color dice el estado:
// verde = listo, ámbar = a medias, rojo = falta, gris = candidato/vacío.
import { Indicador } from './index';
import './vista3d.css';

const COS = 0.866, SIN = 0.5;
const iso = (x, y, z) => [(x - y) * COS, (x + y) * SIN - z];
const pts = (...ps) => ps.map(q => q.map(n => n.toFixed(1)).join(',')).join(' ');

// Caja isométrica (tres caras visibles) con su tono
function Caja({ x, y, z = 0, w, d, h, className = '' }) {
  const z1 = z + h;
  return (
    <g className={className}>
      <polygon className="v3d-izq" points={pts(iso(x, y + d, z), iso(x + w, y + d, z), iso(x + w, y + d, z1), iso(x, y + d, z1))} />
      <polygon className="v3d-der" points={pts(iso(x + w, y, z), iso(x + w, y + d, z), iso(x + w, y + d, z1), iso(x + w, y, z1))} />
      <polygon className="v3d-sup" points={pts(iso(x, y, z1), iso(x + w, y, z1), iso(x + w, y + d, z1), iso(x, y + d, z1))} />
    </g>
  );
}

// `parar`: un puesto dentro de una mesa no debe activar también la mesa
const elegible = (fn, parar) => fn ? {
  role: 'button', tabIndex: 0,
  onClick: (e) => { if (parar) e.stopPropagation(); fn(); },
  onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (parar) e.stopPropagation(); fn(); } },
} : {};
// Inspector: pasar el cursor o llegar con el teclado muestra el detalle antes de entrar
const inspeccionable = (fn) => fn ? {
  onMouseEnter: fn, onFocus: fn,
} : {};

function caja2d(puntos, margen = 14) {
  const xs = puntos.map(p => p[0]), ys = puntos.map(p => p[1]);
  const x0 = Math.min(...xs) - margen, y0 = Math.min(...ys) - margen;
  return `${x0} ${y0} ${Math.max(...xs) - x0 + margen} ${Math.max(...ys) - y0 + margen}`;
}

// ── Torre: un bloque por piso, de abajo hacia arriba ────────────────────────
// pisos (de arriba hacia abajo): [{ key, nombre, tono, detalle, alertas, alertaTono }]
// onVer(key): al pasar el cursor o enfocar; `activo`: el piso que se está mirando
export function TorrePisos({ pisos, onElegir, onVer, activo }) {
  const W = 150, D = 80, H = 24, GAP = 14;
  const deAbajo = [...pisos].reverse();
  const alto = deAbajo.length * (H + GAP);
  const viewBox = caja2d([iso(-12, -12, 0), iso(W + 12, -12, 0), iso(W + 12, D + 12, 0), iso(-12, D + 12, 0), iso(0, 0, alto + 10), iso(W + 120, -120, alto)]);
  return (
    <svg className="v3d" viewBox={viewBox} role="group" aria-label="Pisos del edificio">
      <polygon className="v3d-suelo" points={pts(iso(-12, -12, 0), iso(W + 12, -12, 0), iso(W + 12, D + 12, 0), iso(-12, D + 12, 0))} />
      {deAbajo.map((p, i) => {
        const z = i * (H + GAP);
        // Etiqueta a la derecha de la esquina más saliente, sin pisar el bloque
        const [tx, ty] = iso(W, 0, z + H / 2);
        return (
          <g key={p.key} className={`v3d-pieza ui-tono-${p.tono} ${activo === p.key ? 'v3d-activo' : ''}`} {...elegible(onElegir && (() => onElegir(p.key)))}
            {...inspeccionable(onVer && (() => onVer(p.key)))}
            aria-label={`${p.nombre}: ${p.detalle}${p.alertas ? ` · ${p.alertas} pendientes` : ''}`}>
            <title>{`${p.nombre} · ${p.detalle}`}</title>
            <Caja x={0} y={0} z={z} w={W} d={D} h={H} />
            <text className="v3d-etq" x={tx + 14} y={ty - 1}>{p.nombre}</text>
            <text className="v3d-etq-sub" x={tx + 14} y={ty + 13}>{p.detalle}</text>
            {/* Pin con lo que falta en ese piso, pegado al bloque */}
            {p.alertas > 0 && (() => {
              const [bx, by] = iso(0, D, z + H / 2);
              const txt = `${p.alertas}`;
              return (
                <g className={`v3d-pin ui-tono-${p.alertaTono || 'ambar'}`}>
                  <rect x={bx - 30 - txt.length * 6} y={by - 10} width={22 + txt.length * 6} height={20} rx={10} />
                  <text x={bx - 19 - txt.length * 3} y={by + 4}>{txt}</text>
                </g>
              );
            })()}
          </g>
        );
      })}
    </svg>
  );
}

// ── Planta: mesas (islas) con sus puestos alrededor ─────────────────────────
// grupos: [{ key, nombre, tono, puestos: [{ key, tono, titulo, sigla, salida, atenuado }] }]
// Con un solo grupo (una mesa) los puestos se ven grandes y con su sigla.
// `salida`: agente en baja (borde punteado); `atenuado`: no coincide con el modo foco.
// onVerGrupo / onVerPuesto: inspector al pasar el cursor o enfocar.
export function PlantaIso({ grupos, onGrupo, onPuesto, onVerGrupo, onVerPuesto, activo }) {
  const sola = grupos.length === 1;
  const S = sola ? 22 : 11;                 // tamaño del puesto
  const PASO = S + (sola ? 12 : 5);         // separación entre puestos
  const islas = grupos.map(g => {
    const porLado = Math.max(2, Math.ceil(g.puestos.length / 2));
    return { ...g, porLado, w: porLado * PASO + 10, d: sola ? 40 : 22 };
  });
  const cols = sola ? 1 : Math.min(4, Math.ceil(Math.sqrt(islas.length)));
  const celdaW = Math.max(...islas.map(i => i.w)) + (sola ? 40 : 34);
  const celdaD = (sola ? 40 : 22) + 2 * (S + 10) + (sola ? 30 : 26);
  islas.forEach((isla, k) => {
    isla.x = (k % cols) * celdaW;
    isla.y = Math.floor(k / cols) * celdaD + S + 10;
  });
  const filas = Math.ceil(islas.length / cols);
  const anchoPiso = cols * celdaW, fondoPiso = filas * celdaD;
  const esquinas = [iso(-20, -20, 0), iso(anchoPiso, -20, 0), iso(anchoPiso, fondoPiso, 0), iso(-20, fondoPiso, 0)];
  const viewBox = caja2d([...esquinas, iso(0, 0, 40)], 20);
  // Se dibuja de atrás hacia adelante para que lo de adelante tape
  const orden = [...islas].sort((a, b) => (a.x + a.y) - (b.x + b.y));
  return (
    <svg className={`v3d ${sola ? 'v3d-mesa' : ''}`} viewBox={viewBox} role="group" aria-label={sola ? 'Puestos de la mesa' : 'Mesas del piso'}>
      <polygon className="v3d-suelo" points={pts(...esquinas)} />
      {orden.map(isla => {
        const asiento = (p, i) => {
          const atras = i % 2 === 0, col = Math.floor(i / 2);
          const x = isla.x + 6 + col * PASO, y = atras ? isla.y - S - 6 : isla.y + isla.d + 6;
          const [sx, sy] = iso(x + S / 2, y + S / 2, S * 0.8 + 4);
          return { p, x, y, sx, sy, atras };
        };
        const asientos = isla.puestos.map(asiento);
        const pintar = (a) => (
          <g key={a.p.key} className={`v3d-puesto ui-tono-${a.p.tono} ${a.p.salida ? 'v3d-salida' : ''} ${a.p.atenuado ? 'v3d-atenuado' : ''} ${activo === a.p.key ? 'v3d-activo' : ''}`}
            {...elegible(onPuesto && (() => onPuesto(a.p.key)), true)} {...inspeccionable(onVerPuesto && ((e) => { e?.stopPropagation?.(); onVerPuesto(a.p.key); }))}
            aria-label={a.p.titulo}>
            <title>{a.p.titulo}</title>
            <Caja x={a.x} y={a.y} w={S} d={S} h={S * 0.8} />
            {sola && <text className="v3d-sigla" x={a.sx} y={a.sy}>{a.p.sigla}</text>}
          </g>
        );
        return (
          <g key={isla.key} className={`v3d-isla ${onGrupo ? 'v3d-pieza' : ''} ui-tono-${isla.tono} ${activo === isla.key ? 'v3d-activo' : ''}`}
            {...elegible(onGrupo && (() => onGrupo(isla.key)))} {...inspeccionable(onVerGrupo && (() => onVerGrupo(isla.key)))}
            aria-label={`${isla.nombre}: ${isla.puestos.length} puestos`}>
            {onGrupo && <title>{`${isla.nombre} · ${isla.puestos.length} puestos`}</title>}
            {asientos.filter(a => a.atras).map(pintar)}
            <Caja className="v3d-escritorio" x={isla.x} y={isla.y} z={sola ? 10 : 6} w={isla.w} d={isla.d} h={4} />
            {asientos.filter(a => !a.atras).map(pintar)}
          </g>
        );
      })}
      {/* Nombres de las mesas al final, para que ningún puesto los tape */}
      {!sola && orden.map(isla => {
        const [lx, ly] = iso(isla.x + isla.w / 2, isla.y + isla.d + S + 18, 0);
        return <text key={isla.key} className="v3d-etq v3d-etq-centro" x={lx} y={ly}>{isla.nombre}</text>;
      })}
    </svg>
  );
}

// ── Escenario 3D + panel de acción (60/40) ──────────────────────────────────
// A la izquierda el modelo con sus filtros de foco y la leyenda en una línea;
// a la derecha la acción principal, "Atención ahora" y el inspector. En
// pantallas angostas, el modelo arriba y el panel debajo.
// filtros: [[clave, etiqueta, contador]] · leyenda: [[tono, texto]] (tono 'salida' = en baja)
export function Escenario3D({ icono: Icono, titulo, filtros, filtro, onFiltro, leyenda, escena, panel }) {
  return (
    <div className="v3d-escenario">
      <section className="card v3d-marco" aria-label={titulo}>
        <div className="v3d-marco-cab">
          <h3>{Icono && <Icono size={16} />} {titulo}</h3>
          {filtros && (
            <div className="ui-pestanas v3d-filtros" role="group" aria-label="Modo foco">
              {filtros.map(([k, label, n]) => (
                <button key={k} type="button" aria-pressed={filtro === k} className={`ui-pestana ${filtro === k ? 'activa' : ''}`} onClick={() => onFiltro(k)}>
                  {label}{n > 0 && <span className="ui-contador">{n}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        {escena}
        {leyenda && (
          <div className="v3d-leyenda">
            {leyenda.map(([tono, txt]) => <span key={txt} className={tono === 'salida' ? 'v3d-ley-salida' : `ui-tono-${tono}`}><i />{txt}</span>)}
          </div>
        )}
      </section>
      <div className="v3d-panel">{panel}</div>
    </div>
  );
}

// "Atención ahora": hasta 3 avisos, los rojos primero. Sin nada: un chip verde.
const PESO = { rojo: 0, ambar: 1, info: 2, neutro: 3, ok: 4 };
export function AtencionAhora({ items, onElegir, activo }) {
  if (!items?.length) return <Indicador tono="ok">Todo en orden</Indicador>;
  const top = [...items].sort((a, b) => (PESO[a.tono] ?? 5) - (PESO[b.tono] ?? 5)).slice(0, 3);
  return (
    <section className="card v3d-inspector" aria-label="Atención ahora">
      <h4>Atención ahora{items.length > 3 && <span className="ui-contador">+{items.length - 3}</span>}</h4>
      <div className="ui-pendientes">
        {top.map(it => (
          <button key={it.key} type="button" className={`ui-pendiente ui-tono-${it.tono} ${activo === it.key ? 'activo' : ''}`} onClick={() => onElegir?.(it)}>
            <span>{it.titulo}</span>{it.accion && <em>{it.accion}</em>}
          </button>
        ))}
      </div>
    </section>
  );
}
