import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, IdCard, UserPlus, Building2, Hourglass, UserCheck, UserX, UserMinus, Users, FileSpreadsheet } from 'lucide-react';
import { getFichas } from '../api';
import { EstadoAgente } from './EnlaceFicha';
import { fmtFecha, rutaFicha } from '../fichaAgente';
import { Pagina, Migas, CabeceraFicha, TarjetasResumen, Seccion } from './ui';
import SubirAgentes from './SubirAgentes';
import './FichaAgente.css';

// Personas por etapa del ciclo de vida (candidatos, en ingreso, activos, no
// tomados, bajas). Cada fila lleva a la ficha única del agente.
const GRUPOS = [
  ['candidato,tomado', 'En proceso', ['candidato', 'tomado'], Hourglass],
  ['activo', 'Activos', ['activo'], UserCheck],
  ['no_tomado', 'No tomados', ['no_tomado'], UserX],
  ['baja', 'Bajas', ['baja'], UserMinus],
  ['', 'Todos', null, Users],
];

export default function IngresoAgentes({ refresh, rol, showToast }) {
  const navigate = useNavigate();
  const [grupo, setGrupo] = useState('candidato,tomado');
  const [q, setQ] = useState('');
  const [datos, setDatos] = useState({ personas: [], conteo: {} });
  const [cargando, setCargando] = useState(true);
  const [subir, setSubir] = useState(false);
  // Subir agentes: admin e IT (el observador no ve el botón)
  const puedeSubir = rol === 'admin' || rol === 'it';

  const cargar = useCallback(() => getFichas({ estado: grupo || undefined, q: q.trim() || undefined })
    .then(setDatos).catch(() => {}).finally(() => setCargando(false)), [grupo, q]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar, refresh]);

  const contar = (estados) => (estados ? estados.reduce((s, e) => s + (datos.conteo[e] || 0), 0) : Object.values(datos.conteo).reduce((s, n) => s + n, 0));

  const actual = GRUPOS.find(g => g[0] === grupo);
  return (
    <Pagina>
      <Migas items={[{ label: 'Edificios', to: '/edificios', icono: <Building2 size={13} /> }, { label: 'Ingresos y bajas' }]} />
      <CabeceraFicha icono={UserPlus} titulo="Ingresos y bajas"
        subtitulo="Cada persona según su etapa: candidatos, en ingreso, activos, no tomados y bajas. Toca una fila para abrir su ficha."
        acciones={puedeSubir && (
          <button type="button" className="btn btn-primary" data-escritura onClick={() => setSubir(true)}>
            <FileSpreadsheet size={15} /> Subir agentes (Excel)
          </button>
        )} />
      {subir && <SubirAgentes onCerrar={() => setSubir(false)} onHecho={cargar} showToast={showToast} />}
      {/* Las tarjetas eligen la etapa (la elegida queda en cian) */}
      <TarjetasResumen items={GRUPOS.map(([k, txt, estados, Icono]) => ({
        key: k || 'todos', icono: Icono, etiqueta: txt, valor: contar(estados), tono: grupo === k ? 'info' : 'neutro', onClick: () => setGrupo(k),
      }))} />
      <Seccion icono={IdCard} titulo={`Fichas · ${actual?.[1] || 'Todos'}`} contador={cargando ? null : datos.personas.length}
        acciones={(
          <label className="fa-buscar ing-buscar"><Search size={14} />
            <input className="form-input" placeholder="Nombre, nombre real, AG-0000 o documento" value={q} onChange={e => setQ(e.target.value)} />
          </label>
        )}>
      {cargando ? <div className="skeleton-bar" style={{ height: 60 }} /> : datos.personas.length === 0 ? (
        <p className="ui-ayuda">{grupo === 'candidato,tomado' && !q ? 'No hay candidatos ni ingresos en curso.' : 'Nadie coincide.'}</p>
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
      </Seccion>
    </Pagina>
  );
}
