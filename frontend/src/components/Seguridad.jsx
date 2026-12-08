import { useState, Fragment } from 'react';
import {
  Layers, Plus, Trash2, X, ChevronRight, User, Bot,
} from 'lucide-react';
import {
  crearSeguridadRiesgo, actualizarSeguridadRiesgo, borrarSeguridadRiesgo,
  crearSeguridadControl, actualizarSeguridadControl, borrarSeguridadControl,
  crearSeguridadActivo, actualizarSeguridadActivo, borrarSeguridadActivo,
} from '../api';
import ConfirmModal from './ConfirmModal';
import EdificioIso from './EdificioIso';
import './Seguridad.css';

// ── Catálogos de presentación (color + icono + texto, nunca solo color) ────
const NIVEL_META = {
  alto:  { label: '🔴 Alto',  color: 'var(--seg-rojo)' },
  medio: { label: '🟡 Medio', color: 'var(--seg-amarillo)' },
  bajo:  { label: '🟢 Bajo',  color: 'var(--seg-verde)' },
};
const EST_RIESGO_META = {
  pendiente: { label: '⬜ Pendiente', color: 'var(--seg-gris)' },
  en_curso:  { label: '🔄 En curso',  color: 'var(--seg-cian)' },
  resuelto:  { label: '✅ Resuelto',  color: 'var(--seg-verde)' },
};
const EST_CTRL_META = {
  no_implementado: { label: '🔴 No implementado', color: 'var(--seg-rojo)' },
  parcial:         { label: '🟡 Parcial',         color: 'var(--seg-amarillo)' },
  implementado:    { label: '✅ Implementado',    color: 'var(--seg-verde)' },
};
const CLASIF_META = {
  interna:      { label: '🟢 Interna',      color: 'var(--seg-verde)' },
  confidencial: { label: '🟡 Confidencial', color: 'var(--seg-amarillo)' },
  restringida:  { label: '🔴 Restringida',  color: 'var(--seg-rojo)' },
};
const TIPO_ACTIVO = { informacion: 'Información', aplicacion: 'Aplicación' };

export function Badge({ color, label }) {
  return <span className="seg-badge" style={{ '--c': color }}>{label}</span>;
}

function errMsg(err, fallback) { return err?.response?.data?.error || fallback; }

// ── Selector de actores responsables (área u automatización), de a varios ──
function ActorPicker({ actores, value, onChange }) {
  const [abierto, setAbierto] = useState(false);
  const ids = value || [];
  const seleccionados = ids.map(id => actores.find(a => a.id === id)).filter(Boolean);
  const toggle = (id) => onChange(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  return (
    <div className="seg-actor-picker">
      <div className="seg-actor-chips">
        {seleccionados.map(a => (
          <span key={a.id} className={`seg-chip seg-chip-${a.tipo}`}>
            {a.tipo === 'area' ? <User size={11} /> : <Bot size={11} />} {a.nombre}
            <button type="button" onClick={() => toggle(a.id)} aria-label={`Quitar ${a.nombre}`}><X size={10} /></button>
          </span>
        ))}
        <button type="button" className="seg-chip-add" onClick={() => setAbierto(v => !v)}>
          <Plus size={12} /> Responsable
        </button>
      </div>
      {abierto && (
        <div className="seg-actor-lista">
          <div className="seg-actor-grupo-titulo"><User size={12} /> Áreas</div>
          {actores.filter(a => a.tipo === 'area').map(a => (
            <label key={a.id} className="seg-actor-item">
              <input type="checkbox" checked={ids.includes(a.id)} onChange={() => toggle(a.id)} /> {a.nombre}
            </label>
          ))}
          <div className="seg-actor-grupo-titulo"><Bot size={12} /> Automatización</div>
          {actores.filter(a => a.tipo === 'automatizacion').map(a => (
            <label key={a.id} className="seg-actor-item">
              <input type="checkbox" checked={ids.includes(a.id)} onChange={() => toggle(a.id)} /> {a.nombre}
            </label>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(false)}>Listo</button>
        </div>
      )}
    </div>
  );
}

// Selector genérico de varios ítems (riesgos o controles relacionados a una acción).
export function RefPicker({ label, opciones, value, onChange }) {
  const [abierto, setAbierto] = useState(false);
  const ids = value || [];
  const toggle = (id) => onChange(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  return (
    <div className="seg-actor-picker">
      <div className="seg-actor-chips">
        {ids.map(id => (
          <span key={id} className="seg-chip seg-chip-ref">
            {id}
            <button type="button" onClick={() => toggle(id)} aria-label={`Quitar ${id}`}><X size={10} /></button>
          </span>
        ))}
        <button type="button" className="seg-chip-add" onClick={() => setAbierto(v => !v)}><Plus size={12} /> {label}</button>
      </div>
      {abierto && (
        <div className="seg-actor-lista seg-actor-lista-ancha">
          {opciones.map(o => (
            <label key={o.id} className="seg-actor-item">
              <input type="checkbox" checked={ids.includes(o.id)} onChange={() => toggle(o.id)} />
              <strong>{o.id}</strong> {o.label}
            </label>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(false)}>Listo</button>
        </div>
      )}
    </div>
  );
}

function SelectEdificio({ value, edificios, onChange }) {
  return (
    <select className="form-input seguridad-select" value={value ?? ''} onChange={e => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">Toda la empresa</option>
      {edificios.map(ed => <option key={ed.id} value={ed.id}>{ed.nombre}</option>)}
    </select>
  );
}

// ═══════════════════════════════════ Formularios ═══════════════════════════

function RiesgoForm({ cat, inicial, onGuardar, onCancelar }) {
  const [f, setF] = useState(inicial || { id: '', titulo: '', nivel: 'medio', accion: '', estado: 'pendiente', edificio_id: null, actor_ids: [] });
  const esNuevo = !inicial;
  return (
    <form className="card seguridad-form-nueva" onSubmit={e => { e.preventDefault(); if (f.id.trim() && f.titulo.trim()) onGuardar(f); }}>
      {esNuevo && <input className="form-input seguridad-select" placeholder="ID (ej. R-21)" value={f.id} onChange={e => setF({ ...f, id: e.target.value })} style={{ width: 100 }} required />}
      <input className="form-input" placeholder="Título del riesgo" value={f.titulo} onChange={e => setF({ ...f, titulo: e.target.value })} style={{ minWidth: 220, flex: 1 }} required />
      <select className="form-input seguridad-select" value={f.nivel} onChange={e => setF({ ...f, nivel: e.target.value })}>
        {Object.entries(NIVEL_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
      </select>
      <select className="form-input seguridad-select" value={f.estado} onChange={e => setF({ ...f, estado: e.target.value })}>
        {Object.entries(EST_RIESGO_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
      </select>
      <SelectEdificio value={f.edificio_id} edificios={cat.edificios} onChange={v => setF({ ...f, edificio_id: v })} />
      <input className="form-input" placeholder="Acción recomendada" value={f.accion} onChange={e => setF({ ...f, accion: e.target.value })} style={{ minWidth: 200, flex: 1 }} />
      <ActorPicker actores={cat.actores} value={f.actor_ids} onChange={ids => setF({ ...f, actor_ids: ids })} />
      <div className="seg-form-botones">
        <button type="submit" className="btn btn-primary btn-sm">Guardar</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function ControlForm({ cat, riesgos, inicial, onGuardar, onCancelar }) {
  const [f, setF] = useState(inicial || {
    id: '', nombre: '', categoria_id: cat.categorias[0]?.id || '', frecuencia_id: null,
    estado: 'no_implementado', riesgo_relacionado: null, edificio_id: null, actor_ids: [],
  });
  const esNuevo = !inicial;
  return (
    <form className="card seguridad-form-nueva" onSubmit={e => { e.preventDefault(); if (f.id.trim() && f.nombre.trim()) onGuardar(f); }}>
      {esNuevo && <input className="form-input seguridad-select" placeholder="ID (ej. C-31)" value={f.id} onChange={e => setF({ ...f, id: e.target.value })} style={{ width: 100 }} required />}
      <input className="form-input" placeholder="Nombre del control" value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} style={{ minWidth: 220, flex: 1 }} required />
      <select className="form-input seguridad-select" value={f.categoria_id} onChange={e => setF({ ...f, categoria_id: e.target.value })}>
        {cat.categorias.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
      </select>
      <select className="form-input seguridad-select" value={f.estado} onChange={e => setF({ ...f, estado: e.target.value })}>
        {Object.entries(EST_CTRL_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
      </select>
      <select className="form-input seguridad-select" value={f.frecuencia_id ?? ''} onChange={e => setF({ ...f, frecuencia_id: e.target.value || null })}>
        <option value="">Sin frecuencia definida</option>
        {cat.frecuencias.map(fr => <option key={fr.id} value={fr.id}>{fr.nombre}</option>)}
      </select>
      <select className="form-input seguridad-select" value={f.riesgo_relacionado ?? ''} onChange={e => setF({ ...f, riesgo_relacionado: e.target.value || null })}>
        <option value="">Sin riesgo relacionado</option>
        {riesgos.map(r => <option key={r.id} value={r.id}>{r.id} · {r.titulo.slice(0, 40)}</option>)}
      </select>
      <SelectEdificio value={f.edificio_id} edificios={cat.edificios} onChange={v => setF({ ...f, edificio_id: v })} />
      <ActorPicker actores={cat.actores} value={f.actor_ids} onChange={ids => setF({ ...f, actor_ids: ids })} />
      <div className="seg-form-botones">
        <button type="submit" className="btn btn-primary btn-sm">Guardar</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function ActivoForm({ cat, inicial, onGuardar, onCancelar }) {
  const [f, setF] = useState(inicial || {
    id: '', nombre: '', tipo: 'informacion', ubicacion: '', dueno_actor_id: null,
    dueno_nota: '', clasificacion: 'interna', edificio_id: null,
  });
  const esNuevo = !inicial;
  const areas = cat.actores.filter(a => a.tipo === 'area');
  return (
    <form className="card seguridad-form-nueva" onSubmit={e => { e.preventDefault(); if (f.id.trim() && f.nombre.trim()) onGuardar(f); }}>
      {esNuevo && <input className="form-input seguridad-select" placeholder="ID (ej. A-12)" value={f.id} onChange={e => setF({ ...f, id: e.target.value })} style={{ width: 100 }} required />}
      <input className="form-input" placeholder="Nombre del activo" value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} style={{ minWidth: 200, flex: 1 }} required />
      <select className="form-input seguridad-select" value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })}>
        {Object.entries(TIPO_ACTIVO).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      <select className="form-input seguridad-select" value={f.clasificacion} onChange={e => setF({ ...f, clasificacion: e.target.value })}>
        {Object.entries(CLASIF_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
      </select>
      <select className="form-input seguridad-select" value={f.dueno_actor_id ?? ''} onChange={e => setF({ ...f, dueno_actor_id: e.target.value ? Number(e.target.value) : null })}>
        <option value="">Sin dueño asignado</option>
        {areas.map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}
      </select>
      <input className="form-input" placeholder="Nota del dueño (ej. super_admin)" value={f.dueno_nota} onChange={e => setF({ ...f, dueno_nota: e.target.value })} style={{ width: 160 }} />
      <input className="form-input" placeholder="Ubicación" value={f.ubicacion} onChange={e => setF({ ...f, ubicacion: e.target.value })} style={{ minWidth: 160, flex: 1 }} />
      <SelectEdificio value={f.edificio_id} edificios={cat.edificios} onChange={v => setF({ ...f, edificio_id: v })} />
      <div className="seg-form-botones">
        <button type="submit" className="btn btn-primary btn-sm">Guardar</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

// ═══════════════════════════════════ Pestañas de gestión ═══════════════════

export function RiesgosTab({ cat, riesgos, controles, recargar, showToast }) {
  const [nuevo, setNuevo] = useState(false);
  const [editando, setEditando] = useState(null);
  const [borrando, setBorrando] = useState(null);

  const crear = async (f) => {
    try { await crearSeguridadRiesgo(f); setNuevo(false); await recargar(); showToast('Riesgo creado'); }
    catch (err) { showToast(errMsg(err, 'No se pudo crear el riesgo'), 'error'); }
  };
  const actualizar = async (id, f) => {
    try { await actualizarSeguridadRiesgo(id, f); setEditando(null); await recargar(); showToast('Riesgo actualizado'); }
    catch (err) { showToast(errMsg(err, 'No se pudo actualizar'), 'error'); }
  };
  const borrar = async () => {
    await borrarSeguridadRiesgo(borrando); setBorrando(null); await recargar(); showToast('Riesgo eliminado');
  };

  return (
    <div>
      <div className="seguridad-toolbar">
        <button className="btn btn-primary btn-sm" onClick={() => setNuevo(v => !v)}><Plus size={14} /> Nuevo riesgo</button>
      </div>
      {nuevo && <RiesgoForm cat={cat} onGuardar={crear} onCancelar={() => setNuevo(false)} />}
      <div className="table-wrapper">
        <table className="equip-table">
          <thead><tr><th>ID</th><th>Título</th><th>Nivel</th><th>Estado</th><th>Edificio</th><th>Responsables</th><th>Controles</th><th></th></tr></thead>
          <tbody>
            {riesgos.map(rie => (
              <Fragment key={rie.id}>
                <tr className="equip-row">
                  <td>{rie.id}</td>
                  <td>{rie.titulo}</td>
                  <td><Badge color={NIVEL_META[rie.nivel].color} label={NIVEL_META[rie.nivel].label} /></td>
                  <td><Badge color={EST_RIESGO_META[rie.estado].color} label={EST_RIESGO_META[rie.estado].label} /></td>
                  <td>{rie.edificio_nombre || 'Toda la empresa'}</td>
                  <td>{(rie.actores || []).map(a => a.nombre).join(', ') || '—'}</td>
                  <td>{controles.filter(c => c.riesgo_relacionado === rie.id).length}</td>
                  <td className="seg-acciones-col">
                    <button className="btn-ghost btn-sm" onClick={() => setEditando(editando === rie.id ? null : rie.id)}>Editar</button>
                    <button className="btn-ghost btn-sm" onClick={() => setBorrando(rie.id)} aria-label="Eliminar"><Trash2 size={14} /></button>
                  </td>
                </tr>
                {editando === rie.id && (
                  <tr><td colSpan={8} style={{ padding: 0 }}>
                    <RiesgoForm cat={cat} inicial={{ ...rie, actor_ids: (rie.actores || []).map(a => a.id) }}
                      onGuardar={f => actualizar(rie.id, f)} onCancelar={() => setEditando(null)} />
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {borrando && <ConfirmModal title="Eliminar riesgo" message={`¿Eliminar el riesgo ${borrando}? No se puede deshacer.`} onConfirm={borrar} onCancel={() => setBorrando(null)} />}
    </div>
  );
}

export function ControlesTab({ cat, riesgos, controles, recargar, showToast }) {
  const [nuevo, setNuevo] = useState(false);
  const [editando, setEditando] = useState(null);
  const [borrando, setBorrando] = useState(null);

  const crear = async (f) => {
    try { await crearSeguridadControl(f); setNuevo(false); await recargar(); showToast('Control creado'); }
    catch (err) { showToast(errMsg(err, 'No se pudo crear el control'), 'error'); }
  };
  const actualizar = async (id, f) => {
    try { await actualizarSeguridadControl(id, f); setEditando(null); await recargar(); showToast('Control actualizado'); }
    catch (err) { showToast(errMsg(err, 'No se pudo actualizar'), 'error'); }
  };
  const borrar = async () => {
    await borrarSeguridadControl(borrando); setBorrando(null); await recargar(); showToast('Control eliminado');
  };

  return (
    <div>
      <div className="seguridad-toolbar">
        <button className="btn btn-primary btn-sm" onClick={() => setNuevo(v => !v)}><Plus size={14} /> Nuevo control</button>
      </div>
      {nuevo && <ControlForm cat={cat} riesgos={riesgos} onGuardar={crear} onCancelar={() => setNuevo(false)} />}
      {cat.categorias.map(c => {
        const items = controles.filter(ct => ct.categoria_id === c.id);
        if (items.length === 0) return null;
        return (
          <div key={c.id} className="seguridad-categoria">
            <h3 className="seguridad-categoria-titulo">{c.nombre}</h3>
            <div className="table-wrapper">
              <table className="equip-table">
                <thead><tr><th>ID</th><th>Nombre</th><th>Estado</th><th>Frecuencia</th><th>Edificio</th><th>Responsables</th><th></th></tr></thead>
                <tbody>
                  {items.map(ct => (
                    <Fragment key={ct.id}>
                      <tr className="equip-row">
                        <td>{ct.id}</td>
                        <td>{ct.nombre}</td>
                        <td><Badge color={EST_CTRL_META[ct.estado].color} label={EST_CTRL_META[ct.estado].label} /></td>
                        <td>{ct.frecuencia_nombre || '—'}</td>
                        <td>{ct.edificio_nombre || 'Toda la empresa'}</td>
                        <td>{(ct.actores || []).map(a => a.nombre).join(', ') || '—'}</td>
                        <td className="seg-acciones-col">
                          <button className="btn-ghost btn-sm" onClick={() => setEditando(editando === ct.id ? null : ct.id)}>Editar</button>
                          <button className="btn-ghost btn-sm" onClick={() => setBorrando(ct.id)} aria-label="Eliminar"><Trash2 size={14} /></button>
                        </td>
                      </tr>
                      {editando === ct.id && (
                        <tr><td colSpan={7} style={{ padding: 0 }}>
                          <ControlForm cat={cat} riesgos={riesgos}
                            inicial={{ ...ct, actor_ids: (ct.actores || []).map(a => a.id) }}
                            onGuardar={f => actualizar(ct.id, f)} onCancelar={() => setEditando(null)} />
                        </td></tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      {borrando && <ConfirmModal title="Eliminar control" message={`¿Eliminar el control ${borrando}? No se puede deshacer.`} onConfirm={borrar} onCancel={() => setBorrando(null)} />}
    </div>
  );
}

export function ActivosTab({ cat, activos, recargar, showToast }) {
  const [nuevo, setNuevo] = useState(false);
  const [editando, setEditando] = useState(null);
  const [borrando, setBorrando] = useState(null);

  const crear = async (f) => {
    try { await crearSeguridadActivo(f); setNuevo(false); await recargar(); showToast('Activo creado'); }
    catch (err) { showToast(errMsg(err, 'No se pudo crear el activo'), 'error'); }
  };
  const actualizar = async (id, f) => {
    try { await actualizarSeguridadActivo(id, f); setEditando(null); await recargar(); showToast('Activo actualizado'); }
    catch (err) { showToast(errMsg(err, 'No se pudo actualizar'), 'error'); }
  };
  const borrar = async () => {
    await borrarSeguridadActivo(borrando); setBorrando(null); await recargar(); showToast('Activo eliminado');
  };

  return (
    <div>
      <div className="seguridad-toolbar">
        <button className="btn btn-primary btn-sm" onClick={() => setNuevo(v => !v)}><Plus size={14} /> Nuevo activo</button>
      </div>
      {nuevo && <ActivoForm cat={cat} onGuardar={crear} onCancelar={() => setNuevo(false)} />}
      <div className="table-wrapper">
        <table className="equip-table">
          <thead><tr><th>ID</th><th>Nombre</th><th>Tipo</th><th>Clasificación</th><th>Dueño</th><th>Edificio</th><th></th></tr></thead>
          <tbody>
            {activos.map(a => (
              <Fragment key={a.id}>
                <tr className="equip-row">
                  <td>{a.id}</td>
                  <td>{a.nombre}</td>
                  <td>{TIPO_ACTIVO[a.tipo] || a.tipo}</td>
                  <td><Badge color={CLASIF_META[a.clasificacion].color} label={CLASIF_META[a.clasificacion].label} /></td>
                  <td>{a.dueno_actor ? a.dueno_actor.nombre : '—'}{a.dueno_nota && ` (${a.dueno_nota})`}</td>
                  <td>{a.edificio_nombre || 'Toda la empresa'}</td>
                  <td className="seg-acciones-col">
                    <button className="btn-ghost btn-sm" onClick={() => setEditando(editando === a.id ? null : a.id)}>Editar</button>
                    <button className="btn-ghost btn-sm" onClick={() => setBorrando(a.id)} aria-label="Eliminar"><Trash2 size={14} /></button>
                  </td>
                </tr>
                {editando === a.id && (
                  <tr><td colSpan={7} style={{ padding: 0 }}>
                    <ActivoForm cat={cat} inicial={{ ...a, dueno_actor_id: a.dueno_actor?.id ?? null }}
                      onGuardar={f => actualizar(a.id, f)} onCancelar={() => setEditando(null)} />
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {borrando && <ConfirmModal title="Eliminar activo" message={`¿Eliminar el activo ${borrando}? No se puede deshacer.`} onConfirm={borrar} onCancel={() => setBorrando(null)} />}
    </div>
  );
}

// ═══════════════════════════════════ Vistas gráficas ═══════════════════════

function nivelSeguridad(riesgosSubset, controlesSubset) {
  const altoAbierto = riesgosSubset.some(r => r.nivel === 'alto' && r.estado !== 'resuelto');
  const medioAbierto = riesgosSubset.some(r => r.nivel === 'medio' && r.estado !== 'resuelto');
  const pctImpl = controlesSubset.length
    ? controlesSubset.filter(c => c.estado === 'implementado').length / controlesSubset.length
    : null;
  if (altoAbierto || (pctImpl !== null && pctImpl < 0.4)) return 'alto';
  if (medioAbierto || (pctImpl !== null && pctImpl < 0.8)) return 'medio';
  return 'bajo';
}
const NIVEL_SEG_META = {
  alto:  { label: 'Atención requerida', color: 'var(--seg-rojo)' },
  medio: { label: 'En progreso',        color: 'var(--seg-amarillo)' },
  bajo:  { label: 'Bajo control',       color: 'var(--seg-verde)' },
};

export function EdificiosView({ cat, riesgos, controles }) {
  const grupos = [{ id: null, nombre: 'Toda la empresa', global: true }, ...cat.edificios];
  return (
    <div className="seg-edificios-grid">
      {grupos.map(ed => {
        const rs = riesgos.filter(r => ed.global ? r.edificio_id == null : r.edificio_id === ed.id);
        const cs = controles.filter(c => ed.global ? c.edificio_id == null : c.edificio_id === ed.id);
        const nivel = nivelSeguridad(rs, cs);
        const meta = NIVEL_SEG_META[nivel];
        const abiertos = rs.filter(r => r.estado !== 'resuelto').length;
        const pct = cs.length ? Math.round(100 * cs.filter(c => c.estado === 'implementado').length / cs.length) : null;
        return (
          <div key={ed.id ?? 'global'} className="card seg-edificio-card">
            <div className={`seg-edificio-icono seg-nivel-${nivel}`}>
              {ed.global ? <Layers size={56} /> : <EdificioIso nombre={ed.nombre} pisos={2} size={76} activo />}
              <span className="seg-edificio-anillo" />
            </div>
            <div className="seg-edificio-info">
              <h3>{ed.nombre}</h3>
              <Badge color={meta.color} label={meta.label} />
              <p className="seg-edificio-meta">
                {abiertos} {abiertos === 1 ? 'riesgo abierto' : 'riesgos abiertos'}
                {pct != null && <> · {pct}% controles implementados</>}
              </p>
              {!ed.global && rs.length === 0 && cs.length === 0 && (
                <p className="seg-edificio-nota">Sin ítems propios — aplican los de toda la empresa.</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function FlujoView({ riesgos, controles, acciones }) {
  return (
    <div className="seg-flujo">
      {riesgos.map(rie => {
        const cs = controles.filter(c => c.riesgo_relacionado === rie.id);
        const accs = acciones.filter(a => (a.riesgo_ids || []).includes(rie.id));
        return (
          <div key={rie.id} className="seg-flujo-fila">
            <div className="seg-flujo-nodo seg-flujo-riesgo">
              <strong>{rie.id}</strong>
              <span>{rie.titulo}</span>
              <Badge color={EST_RIESGO_META[rie.estado].color} label={EST_RIESGO_META[rie.estado].label} />
            </div>
            <ChevronRight className="seg-flujo-flecha" size={18} />
            <div className="seg-flujo-grupo">
              {cs.length === 0 && <span className="seg-flujo-vacio">Sin control asociado</span>}
              {cs.map(c => (
                <div key={c.id} className="seg-flujo-nodo seg-flujo-control">
                  <strong>{c.id}</strong><span>{c.nombre}</span>
                  <Badge color={EST_CTRL_META[c.estado].color} label={EST_CTRL_META[c.estado].label} />
                </div>
              ))}
            </div>
            <ChevronRight className="seg-flujo-flecha" size={18} />
            <div className="seg-flujo-grupo">
              {accs.length === 0 && <span className="seg-flujo-vacio">Sin acción asociada</span>}
              {accs.map(a => (
                <div key={a.id} className={`seg-flujo-nodo seg-flujo-accion ${a.completado ? 'completado' : ''}`}>
                  <span>{a.descripcion}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
