import { useState, useEffect } from 'react';
import {
  getSeguridadRiesgos, crearSeguridadRiesgo, actualizarSeguridadRiesgo, borrarSeguridadRiesgo,
  getSeguridadControles, crearSeguridadControl, actualizarSeguridadControl, borrarSeguridadControl,
  getSeguridadActivos, crearSeguridadActivo, actualizarSeguridadActivo, borrarSeguridadActivo,
  getSeguridadAcciones, crearSeguridadAccion, actualizarSeguridadAccion, borrarSeguridadAccion,
  getSeguridadProcedimientos,
} from '../api';
import { ShieldCheck, PlusCircle, Trash2, FileText, X } from 'lucide-react';
import ConfirmModal from './ConfirmModal';
import './Seguridad.css';

const NIVEL_LABEL = { alto: '🔴 Alto', medio: '🟡 Medio', bajo: '🟢 Bajo' };
const EST_RIESGO_LABEL = { pendiente: '⬜ Pendiente', en_curso: '🔄 En curso', resuelto: '✅ Resuelto' };
const EST_CTRL_LABEL = { implementado: '✅ Implementado', parcial: '🟡 Parcial', no_implementado: '🔴 No implementado' };
const CLASIF_LABEL = { interna: '🟢 Interna', confidencial: '🟡 Confidencial', restringida: '🔴 Restringida' };
const FASE_LABEL = { ahora: 'Ahora', '30_60': '30-60 días', '60_90': '60-90 días' };

const TABS = [
  { key: 'riesgos', label: 'Riesgos' },
  { key: 'controles', label: 'Controles' },
  { key: 'activos', label: 'Activos' },
  { key: 'plan', label: 'Plan de acción' },
  { key: 'procedimientos', label: 'Procedimientos' },
];

export default function Seguridad({ showToast }) {
  const [tab, setTab] = useState('riesgos');

  return (
    <div className="seguridad-page">
      <div className="seguridad-header">
        <div>
          <h2 className="seguridad-title"><ShieldCheck size={20} /> Seguridad</h2>
          <p className="seguridad-sub">Riesgos, controles, activos y plan de acción de la empresa</p>
        </div>
      </div>

      <ResumenCards />

      <div className="seguridad-tabs">
        {TABS.map(t => (
          <button
            key={t.key}
            className={`seguridad-tab ${tab === t.key ? 'active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'riesgos' && <RiesgosTab showToast={showToast} />}
      {tab === 'controles' && <ControlesTab showToast={showToast} />}
      {tab === 'activos' && <ActivosTab showToast={showToast} />}
      {tab === 'plan' && <PlanTab showToast={showToast} />}
      {tab === 'procedimientos' && <ProcedimientosTab />}
    </div>
  );
}

// ── Resumen ──────────────────────────────────────────────────────────────────
function ResumenCards() {
  const [datos, setDatos] = useState(null);

  useEffect(() => {
    Promise.all([getSeguridadRiesgos(), getSeguridadControles(), getSeguridadAcciones()])
      .then(([riesgos, controles, acciones]) => setDatos({ riesgos, controles, acciones }));
  }, []);

  if (!datos) return null;

  const { riesgos, controles, acciones } = datos;
  const abiertos = riesgos.filter(r => r.estado !== 'resuelto');
  const altos = abiertos.filter(r => r.nivel === 'alto').length;
  const medios = abiertos.filter(r => r.nivel === 'medio').length;
  const implementados = controles.filter(c => c.estado === 'implementado').length;
  const pctControles = controles.length ? Math.round((implementados / controles.length) * 100) : 0;
  const pendientes = acciones.filter(a => !a.completado).length;

  return (
    <div className="seguridad-resumen">
      <div className="card seguridad-resumen-card">
        <span className="seguridad-resumen-num">{altos}</span>
        <span className="seguridad-resumen-label">🔴 Riesgos altos abiertos</span>
      </div>
      <div className="card seguridad-resumen-card">
        <span className="seguridad-resumen-num">{medios}</span>
        <span className="seguridad-resumen-label">🟡 Riesgos medios abiertos</span>
      </div>
      <div className="card seguridad-resumen-card">
        <span className="seguridad-resumen-num">{pctControles}%</span>
        <span className="seguridad-resumen-label">Controles implementados</span>
      </div>
      <div className="card seguridad-resumen-card">
        <span className="seguridad-resumen-num">{pendientes}</span>
        <span className="seguridad-resumen-label">Acciones pendientes</span>
      </div>
    </div>
  );
}

// ── Riesgos ──────────────────────────────────────────────────────────────────
function RiesgosTab({ showToast }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [nuevo, setNuevo] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const cargar = () => { setLoading(true); getSeguridadRiesgos().then(d => { setItems(d); setLoading(false); }); };
  useEffect(cargar, []);

  const handleCambio = async (id, campo, valor) => {
    setItems(prev => prev.map(r => r.id === id ? { ...r, [campo]: valor } : r));
    try {
      await actualizarSeguridadRiesgo(id, { [campo]: valor });
    } catch {
      showToast?.('No se pudo guardar el cambio', 'error');
      cargar();
    }
  };

  const handleCrear = async (e) => {
    e.preventDefault();
    try {
      await crearSeguridadRiesgo(nuevo);
      setNuevo(null);
      cargar();
    } catch (err) {
      showToast?.(err.response?.data?.error || 'No se pudo crear', 'error');
    }
  };

  const handleDelete = async () => {
    await borrarSeguridadRiesgo(confirmDelete.id);
    setItems(prev => prev.filter(r => r.id !== confirmDelete.id));
    setConfirmDelete(null);
  };

  return (
    <div>
      <div className="seguridad-toolbar">
        <button className="btn btn-primary" onClick={() => setNuevo({ id: '', titulo: '', nivel: 'medio', accion: '', responsable: '', estado: 'pendiente' })}>
          <PlusCircle size={14} /> Nuevo riesgo
        </button>
      </div>

      {nuevo && (
        <form className="card seguridad-form-nueva" onSubmit={handleCrear}>
          <input className="form-input" placeholder="ID (ej: R-21)" style={{ maxWidth: 110 }}
            value={nuevo.id} onChange={e => setNuevo({ ...nuevo, id: e.target.value })} />
          <input className="form-input" placeholder="Título del riesgo" style={{ flex: 1, minWidth: 200 }}
            value={nuevo.titulo} onChange={e => setNuevo({ ...nuevo, titulo: e.target.value })} />
          <select className="form-input" style={{ maxWidth: 130 }} value={nuevo.nivel} onChange={e => setNuevo({ ...nuevo, nivel: e.target.value })}>
            {Object.entries(NIVEL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input className="form-input" placeholder="Responsable" style={{ maxWidth: 160 }}
            value={nuevo.responsable} onChange={e => setNuevo({ ...nuevo, responsable: e.target.value })} />
          <button type="submit" className="btn btn-primary">Guardar</button>
          <button type="button" className="btn btn-ghost" onClick={() => setNuevo(null)}><X size={14} /></button>
        </form>
      )}

      <div className="table-wrapper card">
        {loading ? <div className="table-loading">Cargando...</div> : (
          <table className="equip-table">
            <thead><tr><th>ID</th><th>Riesgo</th><th>Nivel</th><th>Acción</th><th>Responsable</th><th>Estado</th><th></th></tr></thead>
            <tbody>
              {items.map(r => (
                <tr key={r.id} className="equip-row">
                  <td className="mono text-muted">{r.id}</td>
                  <td>{r.titulo}</td>
                  <td>
                    <select className="form-input seguridad-select" value={r.nivel} onChange={e => handleCambio(r.id, 'nivel', e.target.value)}>
                      {Object.entries(NIVEL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </td>
                  <td className="text-muted">{r.accion}</td>
                  <td className="text-muted">{r.responsable}</td>
                  <td>
                    <select className="form-input seguridad-select" value={r.estado} onChange={e => handleCambio(r.id, 'estado', e.target.value)}>
                      {Object.entries(EST_RIESGO_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </td>
                  <td className="actions-cell">
                    <button className="btn btn-ghost btn-sm danger-btn" title="Eliminar" onClick={() => setConfirmDelete(r)}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmDelete && (
        <ConfirmModal
          title="Eliminar riesgo"
          message={`¿Eliminar el riesgo "${confirmDelete.id}"? Esta acción no se puede deshacer.`}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

// ── Controles ────────────────────────────────────────────────────────────────
function ControlesTab({ showToast }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [nuevo, setNuevo] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const cargar = () => { setLoading(true); getSeguridadControles().then(d => { setItems(d); setLoading(false); }); };
  useEffect(cargar, []);

  const handleCambio = async (id, campo, valor) => {
    setItems(prev => prev.map(c => c.id === id ? { ...c, [campo]: valor } : c));
    try {
      await actualizarSeguridadControl(id, { [campo]: valor });
    } catch {
      showToast?.('No se pudo guardar el cambio', 'error');
      cargar();
    }
  };

  const handleCrear = async (e) => {
    e.preventDefault();
    try {
      await crearSeguridadControl(nuevo);
      setNuevo(null);
      cargar();
    } catch (err) {
      showToast?.(err.response?.data?.error || 'No se pudo crear', 'error');
    }
  };

  const handleDelete = async () => {
    await borrarSeguridadControl(confirmDelete.id);
    setItems(prev => prev.filter(c => c.id !== confirmDelete.id));
    setConfirmDelete(null);
  };

  const porCategoria = items.reduce((acc, c) => {
    (acc[c.categoria] ||= []).push(c);
    return acc;
  }, {});

  return (
    <div>
      <div className="seguridad-toolbar">
        <button className="btn btn-primary" onClick={() => setNuevo({ id: '', nombre: '', categoria: '', estado: 'no_implementado', riesgo_relacionado: '' })}>
          <PlusCircle size={14} /> Nuevo control
        </button>
      </div>

      {nuevo && (
        <form className="card seguridad-form-nueva" onSubmit={handleCrear}>
          <input className="form-input" placeholder="ID (ej: C-31)" style={{ maxWidth: 110 }}
            value={nuevo.id} onChange={e => setNuevo({ ...nuevo, id: e.target.value })} />
          <input className="form-input" placeholder="Nombre del control" style={{ flex: 1, minWidth: 200 }}
            value={nuevo.nombre} onChange={e => setNuevo({ ...nuevo, nombre: e.target.value })} />
          <input className="form-input" placeholder="Categoría" style={{ maxWidth: 160 }}
            value={nuevo.categoria} onChange={e => setNuevo({ ...nuevo, categoria: e.target.value })} />
          <select className="form-input" style={{ maxWidth: 170 }} value={nuevo.estado} onChange={e => setNuevo({ ...nuevo, estado: e.target.value })}>
            {Object.entries(EST_CTRL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input className="form-input" placeholder="Riesgo relacionado (ej: R-04)" style={{ maxWidth: 170 }}
            value={nuevo.riesgo_relacionado} onChange={e => setNuevo({ ...nuevo, riesgo_relacionado: e.target.value })} />
          <button type="submit" className="btn btn-primary">Guardar</button>
          <button type="button" className="btn btn-ghost" onClick={() => setNuevo(null)}><X size={14} /></button>
        </form>
      )}

      {loading ? <div className="table-loading">Cargando...</div> : (
        Object.entries(porCategoria).map(([categoria, lista]) => (
          <div key={categoria} className="seguridad-categoria">
            <h3 className="seguridad-categoria-titulo">{categoria}</h3>
            <div className="table-wrapper card">
              <table className="equip-table">
                <thead><tr><th>ID</th><th>Control</th><th>Estado</th><th>Riesgo</th><th></th></tr></thead>
                <tbody>
                  {lista.map(c => (
                    <tr key={c.id} className="equip-row">
                      <td className="mono text-muted">{c.id}</td>
                      <td>{c.nombre}</td>
                      <td>
                        <select className="form-input seguridad-select" value={c.estado} onChange={e => handleCambio(c.id, 'estado', e.target.value)}>
                          {Object.entries(EST_CTRL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      </td>
                      <td className="mono text-muted">{c.riesgo_relacionado || '—'}</td>
                      <td className="actions-cell">
                        <button className="btn btn-ghost btn-sm danger-btn" title="Eliminar" onClick={() => setConfirmDelete(c)}>
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      {confirmDelete && (
        <ConfirmModal
          title="Eliminar control"
          message={`¿Eliminar el control "${confirmDelete.id}"? Esta acción no se puede deshacer.`}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

// ── Activos ──────────────────────────────────────────────────────────────────
function ActivosTab({ showToast }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [nuevo, setNuevo] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const cargar = () => { setLoading(true); getSeguridadActivos().then(d => { setItems(d); setLoading(false); }); };
  useEffect(cargar, []);

  const handleCambio = async (id, campo, valor) => {
    setItems(prev => prev.map(a => a.id === id ? { ...a, [campo]: valor } : a));
    try {
      await actualizarSeguridadActivo(id, { [campo]: valor });
    } catch {
      showToast?.('No se pudo guardar el cambio', 'error');
      cargar();
    }
  };

  const handleCrear = async (e) => {
    e.preventDefault();
    try {
      await crearSeguridadActivo(nuevo);
      setNuevo(null);
      cargar();
    } catch (err) {
      showToast?.(err.response?.data?.error || 'No se pudo crear', 'error');
    }
  };

  const handleDelete = async () => {
    await borrarSeguridadActivo(confirmDelete.id);
    setItems(prev => prev.filter(a => a.id !== confirmDelete.id));
    setConfirmDelete(null);
  };

  return (
    <div>
      <div className="seguridad-toolbar">
        <button className="btn btn-primary" onClick={() => setNuevo({ id: '', nombre: '', tipo: '', ubicacion: '', dueno: '', clasificacion: 'confidencial' })}>
          <PlusCircle size={14} /> Nuevo activo
        </button>
      </div>

      {nuevo && (
        <form className="card seguridad-form-nueva" onSubmit={handleCrear}>
          <input className="form-input" placeholder="ID (ej: A-12)" style={{ maxWidth: 110 }}
            value={nuevo.id} onChange={e => setNuevo({ ...nuevo, id: e.target.value })} />
          <input className="form-input" placeholder="Nombre del activo" style={{ flex: 1, minWidth: 180 }}
            value={nuevo.nombre} onChange={e => setNuevo({ ...nuevo, nombre: e.target.value })} />
          <input className="form-input" placeholder="Tipo" style={{ maxWidth: 130 }}
            value={nuevo.tipo} onChange={e => setNuevo({ ...nuevo, tipo: e.target.value })} />
          <input className="form-input" placeholder="Dónde vive" style={{ maxWidth: 170 }}
            value={nuevo.ubicacion} onChange={e => setNuevo({ ...nuevo, ubicacion: e.target.value })} />
          <input className="form-input" placeholder="Dueño" style={{ maxWidth: 140 }}
            value={nuevo.dueno} onChange={e => setNuevo({ ...nuevo, dueno: e.target.value })} />
          <select className="form-input" style={{ maxWidth: 150 }} value={nuevo.clasificacion} onChange={e => setNuevo({ ...nuevo, clasificacion: e.target.value })}>
            {Object.entries(CLASIF_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button type="submit" className="btn btn-primary">Guardar</button>
          <button type="button" className="btn btn-ghost" onClick={() => setNuevo(null)}><X size={14} /></button>
        </form>
      )}

      <div className="table-wrapper card">
        {loading ? <div className="table-loading">Cargando...</div> : (
          <table className="equip-table">
            <thead><tr><th>ID</th><th>Activo</th><th>Dónde vive</th><th>Dueño</th><th>Nivel</th><th></th></tr></thead>
            <tbody>
              {items.map(a => (
                <tr key={a.id} className="equip-row">
                  <td className="mono text-muted">{a.id}</td>
                  <td>{a.nombre}</td>
                  <td className="text-muted">{a.ubicacion}</td>
                  <td className="text-muted">{a.dueno}</td>
                  <td>
                    <select className="form-input seguridad-select" value={a.clasificacion} onChange={e => handleCambio(a.id, 'clasificacion', e.target.value)}>
                      {Object.entries(CLASIF_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </td>
                  <td className="actions-cell">
                    <button className="btn btn-ghost btn-sm danger-btn" title="Eliminar" onClick={() => setConfirmDelete(a)}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmDelete && (
        <ConfirmModal
          title="Eliminar activo"
          message={`¿Eliminar el activo "${confirmDelete.id}"? Esta acción no se puede deshacer.`}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

// ── Plan de acción ───────────────────────────────────────────────────────────
function PlanTab({ showToast }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const cargar = () => { setLoading(true); getSeguridadAcciones().then(d => { setItems(d); setLoading(false); }); };
  useEffect(cargar, []);

  const toggle = async (accion) => {
    const completado = !accion.completado;
    setItems(prev => prev.map(a => a.id === accion.id ? { ...a, completado } : a));
    try {
      await actualizarSeguridadAccion(accion.id, { completado });
    } catch {
      showToast?.('No se pudo guardar el cambio', 'error');
      cargar();
    }
  };

  const porFase = items.reduce((acc, a) => { (acc[a.fase] ||= []).push(a); return acc; }, {});

  return (
    <div>
      {loading ? <div className="table-loading">Cargando...</div> : (
        ['ahora', '30_60', '60_90'].map(fase => (
          <div key={fase} className="seguridad-categoria">
            <h3 className="seguridad-categoria-titulo">{FASE_LABEL[fase]}</h3>
            <div className="seguridad-plan-lista">
              {(porFase[fase] || []).map(a => (
                <label key={a.id} className={`card seguridad-plan-item ${a.completado ? 'completado' : ''}`}>
                  <input type="checkbox" checked={a.completado} onChange={() => toggle(a)} />
                  <div className="seguridad-plan-cuerpo">
                    <span className="seguridad-plan-desc">{a.descripcion}</span>
                    <span className="seguridad-plan-meta">{a.referencia} · {a.responsable}</span>
                  </div>
                </label>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

// ── Procedimientos (referencia) ─────────────────────────────────────────────
function ProcedimientosTab() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [abierto, setAbierto] = useState(null);

  useEffect(() => { getSeguridadProcedimientos().then(d => { setItems(d); setLoading(false); }); }, []);

  return (
    <div>
      {loading ? <div className="table-loading">Cargando...</div> : (
        <div className="seguridad-plan-lista">
          {items.map(p => (
            <button key={p.id} className="card seguridad-plan-item seguridad-proc-item" onClick={() => setAbierto(p)}>
              <FileText size={16} />
              <span className="seguridad-plan-desc">{p.titulo}</span>
            </button>
          ))}
        </div>
      )}

      {abierto && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setAbierto(null)}>
          <div className="modal-box seguridad-proc-modal">
            <div className="modal-header">
              <h2>{abierto.titulo}</h2>
              <button className="modal-close" onClick={() => setAbierto(null)} aria-label="Cerrar">✕</button>
            </div>
            <div className="modal-body">
              <pre className="seguridad-proc-contenido">{abierto.contenido}</pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
