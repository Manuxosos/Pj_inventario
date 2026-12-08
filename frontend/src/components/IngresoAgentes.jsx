import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, IdCard } from 'lucide-react';
import { getFichas } from '../api';
import { EstadoAgente } from './EnlaceFicha';
import { fmtFecha, rutaFicha } from '../fichaAgente';
import './FichaAgente.css';

// Personas por etapa del ciclo de vida (candidatos, en ingreso, activos, no
// tomados, bajas). Cada fila lleva a la ficha única del agente.
const GRUPOS = [
  ['candidato,tomado', 'En proceso', ['candidato', 'tomado']],
  ['activo', 'Activos', ['activo']],
  ['no_tomado', 'No tomados', ['no_tomado']],
  ['baja', 'Bajas', ['baja']],
  ['', 'Todos', null],
];

export default function IngresoAgentes({ refresh }) {
  const navigate = useNavigate();
  const [grupo, setGrupo] = useState('candidato,tomado');
  const [q, setQ] = useState('');
  const [datos, setDatos] = useState({ personas: [], conteo: {} });
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(() => getFichas({ estado: grupo || undefined, q: q.trim() || undefined })
    .then(setDatos).catch(() => {}).finally(() => setCargando(false)), [grupo, q]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar, refresh]);

  const contar = (estados) => (estados ? estados.reduce((s, e) => s + (datos.conteo[e] || 0), 0) : Object.values(datos.conteo).reduce((s, n) => s + n, 0));

  return (
    <section className="card fa-seccion fa-ingreso-lista">
      <div className="fa-sec-cab">
        <h3><IdCard size={15} /> Fichas de agentes</h3>
        <label className="fa-buscar"><Search size={14} />
          <input className="form-input" placeholder="Nombre, nombre real, AG-0000 o documento" value={q} onChange={e => setQ(e.target.value)} />
        </label>
      </div>
      <nav className="fa-tabs" role="tablist">
        {GRUPOS.map(([k, txt, estados]) => (
          <button key={k || 'todos'} role="tab" aria-selected={grupo === k} className={`fa-tab ${grupo === k ? 'activa' : ''}`} onClick={() => setGrupo(k)}>
            {txt} <span className="fa-chip">{contar(estados)}</span>
          </button>
        ))}
      </nav>
      {cargando ? <div className="skeleton-bar" style={{ height: 60 }} /> : datos.personas.length === 0 ? (
        <p className="fa-ayuda">{grupo === 'candidato,tomado' && !q ? 'No hay candidatos ni ingresos en curso.' : 'Nadie coincide.'}</p>
      ) : (
        <div className="table-wrapper">
          <table className="equip-table equip-table-compacta fa-tabla">
            <thead><tr><th>Agente</th><th>Estado</th><th>Documento</th><th>Edificio</th><th>Puesto</th><th>Desde</th></tr></thead>
            <tbody>
              {datos.personas.map(x => (
                <tr key={x.id} className="fa-fila" onClick={() => navigate(rutaFicha(x.id))} tabIndex={0}
                  onKeyDown={e => e.key === 'Enter' && navigate(rutaFicha(x.id))}>
                  <td><span className="sa-codigo">{x.codigo}</span> <b>{x.nombre}</b>{x.nombre_real && x.nombre_real !== x.nombre && <small className="text-muted"> · {x.nombre_real}</small>}</td>
                  <td><EstadoAgente estado={x.estado} />{x.estado === 'tomado' && x.pasos > 0 && <small className="text-muted"> {x.pasos_listos}/{x.pasos}</small>}</td>
                  <td className="mono">{x.doc_numero || '—'}</td>
                  <td>{x.edificio || '—'}{x.piso ? ` · ${x.piso}` : ''}</td>
                  <td>{[x.jerarquia, x.area, x.team_leader && `TL ${x.team_leader}`].filter(Boolean).join(' · ')}</td>
                  <td>{fmtFecha(x.estado_fecha || x.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
