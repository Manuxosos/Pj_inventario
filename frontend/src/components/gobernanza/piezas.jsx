// Piezas pequeñas de pantalla que usan Gobernanza y Sistema además del kit
// común: chips de filtro y el estado "cargando / error".
import './gobernanza.css';

// opciones: [{ valor, label, n }]; valor '' = todos
export function Filtros({ etiqueta, opciones, valor, onCambiar }) {
  return (
    <div className="gob-filtros" role="group" aria-label={etiqueta}>
      {etiqueta && <span className="gob-filtros-etq">{etiqueta}</span>}
      {opciones.map(o => (
        <button key={o.valor || 'todos'} type="button" className={`gob-chip ${valor === o.valor ? 'activo' : ''}`}
          aria-pressed={valor === o.valor} onClick={() => onCambiar(o.valor)}>
          {o.label}{o.n != null && <b>{o.n}</b>}
        </button>
      ))}
    </div>
  );
}

export function Cargando({ error, texto = 'Cargando…' }) {
  return <p className="tab-suspense-fallback">{error || texto}</p>;
}
