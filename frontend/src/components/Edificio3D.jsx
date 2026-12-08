import './Edificio3D.css';

// Edificio isométrico con un bloque por piso. Cada piso es un botón: muestra
// su nombre y cuántas personas tiene, y a la derecha sus alertas (rojo = sin
// correo, ámbar = le falta algo). El piso elegido sobresale y se ilumina.
// `pisos` va de arriba hacia abajo: [{ key, nombre, n, sin, falta }].

const W = 150, D = 86, H = 17, GAP = 9;
const COS = 0.866, SIN = 0.5;
const iso = (x, y, z) => [(x - y) * COS, (x + y) * SIN - z];
const pts = (...ps) => ps.map(p => p.join(',')).join(' ');

export default function Edificio3D({ pisos, activo, onElegir }) {
  const n = pisos.length;
  const alto = n * (H + GAP);
  const minX = -D * COS - 6, maxX = W * COS + 70;
  const minY = -alto - 18, maxY = (W + D) * SIN + 8;
  // Se dibuja de abajo hacia arriba para que cada piso tape al de abajo
  const deAbajo = [...pisos].reverse();
  return (
    <svg className="e3d" viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} role="group" aria-label="Pisos del edificio">
      <polygon className="e3d-suelo" points={pts(iso(-10, -10, 0), iso(W + 12, -10, 0), iso(W + 12, D + 12, 0), iso(-10, D + 12, 0))} />
      {deAbajo.map((p, b) => {
        const elegido = p.key === activo;
        const z0 = b * (H + GAP) + (elegido ? 5 : 0), z1 = z0 + H;
        const [lx, ly] = iso(W / 2, D, (z0 + z1) / 2);
        const [bx, by] = iso(W, 0, z1 - 4);
        return (
          <g key={p.key} className={`e3d-piso ${elegido ? 'activo' : ''} ${p.sin ? 'con-sin' : p.falta ? 'con-falta' : ''}`}
            role="button" tabIndex={0} aria-pressed={elegido} aria-label={`${p.nombre}: ${p.n} personas${p.sin ? `, ${p.sin} sin correo` : ''}${p.falta ? `, ${p.falta} con datos pendientes` : ''}`}
            onClick={() => onElegir(p.key)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onElegir(p.key))}>
            <polygon className="e3d-izq" points={pts(iso(0, D, z0), iso(W, D, z0), iso(W, D, z1), iso(0, D, z1))} />
            <polygon className="e3d-der" points={pts(iso(W, 0, z0), iso(W, D, z0), iso(W, D, z1), iso(W, 0, z1))} />
            <polygon className="e3d-sup" points={pts(iso(0, 0, z1), iso(W, 0, z1), iso(W, D, z1), iso(0, D, z1))} />
            <text className="e3d-txt" x={lx} y={ly + 4} transform={`translate(0 ${-lx * 0.577}) skewY(30)`}>{p.nombre} · {p.n}</text>
            {(p.sin > 0 || p.falta > 0) && (
              <g className="e3d-alertas" transform={`translate(${bx + 10} ${by})`}>
                {p.sin > 0 && <><circle r="9" className="e3d-al-sin" /><text className="e3d-al-n" y="3.5">{p.sin}</text></>}
                {p.falta > 0 && <g transform={`translate(${p.sin > 0 ? 22 : 0} 0)`}><circle r="9" className="e3d-al-falta" /><text className="e3d-al-n" y="3.5">{p.falta}</text></g>}
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
