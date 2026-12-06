import { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { UserPlus, Search, X, IdCard } from 'lucide-react';
import { getFichas, getFichaCatalogos, crearCandidato, buscarAntecedente } from '../api';
import { EstadoAgente, Antecedente } from './EnlaceFicha';
import { fmtFecha, hoyInput, rutaFicha, errorDe } from '../fichaAgente';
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

export default function IngresoAgentes({ rol, refresh, showToast }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [grupo, setGrupo] = useState('candidato,tomado');
  const [q, setQ] = useState('');
  const [datos, setDatos] = useState({ personas: [], conteo: {} });
  const [cargando, setCargando] = useState(true);
  const [nuevo, setNuevo] = useState(!!location.state?.nuevo);
  const puedeEditar = rol === 'admin' || rol === 'it';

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
        {puedeEditar && <button className="btn btn-primary btn-sm" onClick={() => setNuevo(true)}><UserPlus size={14} /> Nuevo candidato</button>}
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
      {nuevo && <NuevoCandidato onClose={() => setNuevo(false)} showToast={showToast} onCreado={(id) => navigate(rutaFicha(id))} />}
    </section>
  );
}

function NuevoCandidato({ onClose, onCreado, showToast }) {
  const [cat, setCat] = useState(null);
  const [f, setF] = useState({ nombre_real: '', nombre: '', doc_tipo: 'cedula', doc_numero: '', oficina_id: '', piso: '', area: '', jerarquia: 'Agente', fecha: hoyInput(), nota: '' });
  const [antecedente, setAntecedente] = useState(null);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    getFichaCatalogos().then(c => {
      setCat(c);
      const propias = c.oficinas.filter(o => o.propia);
      if (propias.length === 1) setF(x => ({ ...x, oficina_id: String(propias[0].id) }));
    }).catch(() => setError('No se pudieron cargar las opciones'));
  }, []);
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }));
  const revisar = async () => {
    if (f.doc_numero.replace(/[^0-9a-z]/gi, '').length < 4) { setAntecedente(null); return; }
    try { setAntecedente((await buscarAntecedente(f.doc_numero)).antecedente); } catch { setAntecedente(null); }
  };
  const enviar = async () => {
    setEnviando(true); setError('');
    try {
      const r = await crearCandidato(f);
      showToast?.(`Candidato ${r.codigo} registrado`);
      onClose(); onCreado(r.id);
    } catch (e) {
      setError(errorDe(e, 'No se pudo registrar'));
      if (e.response?.data?.antecedente) setAntecedente(e.response.data.antecedente);
    } finally { setEnviando(false); }
  };
  const oficina = cat?.oficinas.find(o => o.id === Number(f.oficina_id));
  const pisos = (oficina && cat.pisos[oficina.edificio_id]) || [];
  const listo = f.nombre_real.trim() && f.doc_tipo && f.doc_numero.trim() && f.oficina_id;

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box fa-dialogo fa-dialogo-ancho">
        <div className="modal-header"><h2>Nuevo candidato</h2><button className="modal-close" onClick={onClose} aria-label="Cerrar"><X size={16} /></button></div>
        <div className="modal-body">
          {!cat ? <div className="skeleton-bar" style={{ height: 120 }} /> : (
            <div className="fa-form">
              <label className="form-group"><span className="form-label">Nombre real (como en el documento)</span><input className="form-input" autoFocus value={f.nombre_real} onChange={set('nombre_real')} /></label>
              <label className="form-group"><span className="form-label">Nombre de uso (opcional)</span><input className="form-input" value={f.nombre} onChange={set('nombre')} placeholder="Si se deja vacío, el nombre real" /></label>
              <label className="form-group"><span className="form-label">Tipo de documento</span>
                <select className="form-input" value={f.doc_tipo} onChange={set('doc_tipo')}>{cat.tiposDocumento.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select>
              </label>
              <label className="form-group"><span className="form-label">Número de documento</span><input className="form-input" value={f.doc_numero} onChange={set('doc_numero')} onBlur={revisar} /></label>
              {antecedente && <Antecedente a={antecedente} />}
              <label className="form-group"><span className="form-label">Edificio</span>
                <select className="form-input" value={f.oficina_id} onChange={e => setF(x => ({ ...x, oficina_id: e.target.value, piso: '' }))}>
                  <option value="">Elegir…</option>
                  {cat.oficinas.filter(o => o.propia).map(o => <option key={o.id} value={o.id}>{o.edificio || o.nombre}</option>)}
                </select>
              </label>
              <label className="form-group"><span className="form-label">Piso</span>
                <select className="form-input" value={f.piso} onChange={set('piso')}><option value="">Sin piso</option>{pisos.map(x => <option key={x} value={x}>{x}</option>)}</select>
              </label>
              <label className="form-group"><span className="form-label">Área</span>
                <select className="form-input" value={f.area} onChange={set('area')}><option value="">Sin área</option>{cat.areas.map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}</select>
              </label>
              <label className="form-group"><span className="form-label">Jerarquía</span>
                <select className="form-input" value={f.jerarquia} onChange={set('jerarquia')}>{cat.jerarquias.map(j => <option key={j.id} value={j.id}>{j.nombre}</option>)}</select>
              </label>
              <label className="form-group"><span className="form-label">Fecha de postulación</span><input type="date" className="form-input" max={hoyInput()} value={f.fecha} onChange={set('fecha')} /></label>
              <label className="form-group full-width"><span className="form-label">Nota (opcional)</span><textarea className="form-input" rows={2} value={f.nota} onChange={set('nota')} /></label>
              <p className="fa-ayuda full-width">La foto del documento se carga después, en su ficha.</p>
            </div>
          )}
          {error && <p className="form-error">{error}</p>}
        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={!listo || enviando} onClick={enviar}><UserPlus size={14} /> {enviando ? 'Registrando…' : 'Registrar candidato'}</button>
        </div>
      </div>
    </div>
  );
}
