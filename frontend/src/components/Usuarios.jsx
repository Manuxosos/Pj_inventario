import { useState, useEffect } from 'react';
import { getUsuarios, createUsuario, updateUsuario, deleteUsuario, getEdificios, createEdificio, getPermisosUsuarios, setMarcaEdificio } from '../api';
import { UserPlus, Pencil, Trash2, ShieldCheck, Wrench, Eye, Building2, Plus, KeyRound, History, Users, Settings, Zap } from 'lucide-react';
import ConfirmModal from './ConfirmModal';
import { GrupoChip } from './Etiquetas';
import { Pagina, Migas, CabeceraFicha, Seccion } from './ui';
import './Usuarios.css';

const ROL_LABEL = { admin: 'Admin', it: 'IT', observador: 'Observador', credenciales: 'Credenciales' };
const ROL_CLASS = { admin: 'rol-admin', it: 'rol-it', observador: 'rol-obs', credenciales: 'rol-cred' };

const emptyForm = { nombre: '', usuario: '', password: '', rol: 'it', activo: true, edificio_id: '', permisos: [], puede_wipe: false };
// Permisos de área que ya no corresponden al rol elegido se quitan solos
const permisosParaRol = (permisos, rol, catalogo) => (permisos || []).filter(id => catalogo.find(p => p.id === id)?.roles.includes(rol));

export default function Usuarios({ miId, refresh }) {
  const [usuarios, setUsuarios] = useState([]);
  const [edificios, setEdificios] = useState([]);
  const [modal, setModal]         = useState(null);
  const [loading, setLoading]     = useState(true);
  const [deleting, setDeleting]   = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null); // { id, nombre }
  const [nuevoEdificio, setNuevoEdificio] = useState('');
  const [creandoEdificio, setCreandoEdificio] = useState(false);
  const [errorEdificio, setErrorEdificio] = useState('');
  const [permisos, setPermisos] = useState({ catalogo: [], puedeCambiar: [], historial: [] });
  const [verHistorial, setVerHistorial] = useState(false);

  const cargar = () => {
    setLoading(true);
    getUsuarios().then(d => { setUsuarios(d); setLoading(false); });
    getPermisosUsuarios().then(setPermisos).catch(() => {});
  };
  const nombrePermiso = (id) => permisos.catalogo.find(p => p.id === id)?.nombre || id;

  const cargarEdificios = () => getEdificios().then(setEdificios).catch(() => {});

  // Carga inicial y al recibir un refresh; los setState van en las promesas
  // (no en el cuerpo del efecto) y se ignoran si la pantalla ya se desmontó
  useEffect(() => {
    let vivo = true;
    getUsuarios().then(d => { if (vivo) { setUsuarios(d); setLoading(false); } });
    getPermisosUsuarios().then(p => { if (vivo) setPermisos(p); }).catch(() => {});
    getEdificios().then(e => { if (vivo) setEdificios(e); }).catch(() => {});
    return () => { vivo = false; };
  }, [refresh]);

  const nombreEdificio = (id) => edificios.find(e => e.id === id)?.nombre || '—';

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(confirmDelete.id);
    setConfirmDelete(null);
    await deleteUsuario(confirmDelete.id);
    setUsuarios(prev => prev.filter(x => x.id !== confirmDelete.id));
    setDeleting(null);
  };

  const handleCrearEdificio = async (e) => {
    e.preventDefault();
    if (!nuevoEdificio.trim()) return;
    setCreandoEdificio(true);
    setErrorEdificio('');
    try {
      await createEdificio({ nombre: nuevoEdificio.trim() });
      setNuevoEdificio('');
      await cargarEdificios();
    } catch (err) {
      setErrorEdificio(err.response?.data?.error || 'Error al crear el edificio.');
    } finally {
      setCreandoEdificio(false);
    }
  };

  return (
    <Pagina>
      <Migas items={[
        { label: 'Usuarios y sistema', icono: <Settings size={13} /> },
        { label: 'Usuarios' },
      ]} />

      <CabeceraFicha
        icono={Users}
        titulo="Usuarios"
        subtitulo="Crea y administra los accesos al sistema"
        acciones={(
          <button className="btn btn-primary" onClick={() => setModal({ mode: 'create', data: { ...emptyForm } })}>
            <UserPlus size={14} /> Nuevo usuario
          </button>
        )}
      />

      <Seccion icono={Users} titulo="Cuentas" contador={loading ? null : usuarios.length}
        ayuda="Rol, edificio y permisos de área de cada persona. Las cuentas inactivas no pueden iniciar sesión.">
        <div className="table-wrapper">
          {loading ? (
            <div className="table-loading">Cargando...</div>
          ) : (
            <table className="equip-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>Edificio</th>
                  <th>Permisos</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map(u => (
                  <tr key={u.id} className="equip-row">
                    <td className="usr-nombre">{u.nombre}</td>
                    <td className="mono text-muted">{u.usuario}</td>
                    <td>
                      <span className={`rol-badge ${ROL_CLASS[u.rol]}`}>
                        {u.rol === 'admin' && <ShieldCheck size={11} />}
                        {u.rol === 'it'    && <Wrench size={11} />}
                        {u.rol === 'observador' && <Eye size={11} />}
                        {u.rol === 'credenciales' && <KeyRound size={11} />}
                        {ROL_LABEL[u.rol]}
                      </span>
                      {u.puede_wipe && <span className="rol-badge" title="Puede usar el Botón Mágico (wipe remoto)"><Zap size={11} /> Wipe</span>}
                    </td>
                    <td className="text-muted">
                      {u.edificio_id == null ? 'Todos (global)' : nombreEdificio(u.edificio_id)}
                    </td>
                    <td>
                      {(u.permisos || []).length
                        ? <span className="permisos-chips">{u.permisos.map(id => <span key={id} className="permiso-chip"><KeyRound size={10} /> {nombrePermiso(id)}</span>)}</span>
                        : <span className="text-muted">—</span>}
                    </td>
                    <td>
                      <span className={u.activo ? 'badge badge-green' : 'badge badge-red'}>
                        {u.activo ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>
                    <td className="actions-cell">
                      <button
                        className="btn btn-ghost btn-sm"
                        title="Editar"
                        aria-label={`Editar a ${u.nombre}`}
                        onClick={() => setModal({ mode: 'edit', data: { ...u, password: '', edificio_id: u.edificio_id ?? '', permisos: u.permisos || [], puede_wipe: !!u.puede_wipe } })}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        className="btn btn-ghost btn-sm danger-btn"
                        title="Eliminar"
                        aria-label={`Eliminar a ${u.nombre}`}
                        disabled={u.id === miId || deleting === u.id}
                        onClick={() => setConfirmDelete({ id: u.id, nombre: u.nombre })}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Seccion>

      <Seccion icono={Building2} titulo="Edificios" contador={edificios.length}
        ayuda="Las cuentas IT quedan asociadas a un edificio y solo ven lo suyo. La marca del proyecto es la que lleva el CRM de sus agentes y el nombre de su grupo de Telegram.">
        <div className="usr-edificios-marca">
          {edificios.map(ed => <FilaMarca key={ed.id} ed={ed} onGuardado={cargarEdificios} />)}
          {edificios.length === 0 && <span className="text-muted">Sin edificios registrados todavía.</span>}
        </div>
        <form onSubmit={handleCrearEdificio} className="usr-edificio-form">
          <input
            className="form-input"
            placeholder="Nombre del edificio nuevo"
            aria-label="Nombre del edificio nuevo"
            value={nuevoEdificio}
            onChange={e => setNuevoEdificio(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary" disabled={creandoEdificio}>
            <Plus size={14} /> Agregar
          </button>
          {errorEdificio && <span className="form-error usr-edificio-error">{errorEdificio}</span>}
        </form>
      </Seccion>

      <Seccion icono={History} titulo="Cambios de permisos" contador={permisos.historial.length}
        acciones={(
          <button className="btn btn-ghost btn-sm" aria-expanded={verHistorial} onClick={() => setVerHistorial(v => !v)}>
            {verHistorial ? 'Ocultar' : 'Ver cambios'}
          </button>
        )}>
        {verHistorial && (
          permisos.historial.length === 0 ? <p className="ui-ayuda">Todavía no hay cambios de permisos.</p> : (
            <ul className="permisos-historial">
              {permisos.historial.map(h => (
                <li key={h.id}>
                  <span className="text-muted mono">{new Date(h.created_at).toLocaleString('es-CL')}</span>
                  <span><b>{h.por_nombre}</b> {h.accion === 'otorgado' ? 'otorgó' : 'quitó'} <b>{nombrePermiso(h.permiso)}</b> {h.accion === 'otorgado' ? 'a' : 'de'} {h.usuario_nombre}</span>
                </li>
              ))}
            </ul>
          )
        )}
      </Seccion>

      {modal && (
        <UsuarioModal
          mode={modal.mode}
          data={modal.data}
          edificios={edificios}
          permisos={permisos}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); cargar(); }}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title="Eliminar usuario"
          message={`¿Estás seguro de que quieres eliminar al usuario "${confirmDelete.nombre}"? Esta acción no se puede deshacer.`}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </Pagina>
  );
}

function UsuarioModal({ mode, data, edificios, permisos, onClose, onSaved }) {
  const [form, setForm]   = useState(data);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');
  const isEdit = mode === 'edit';

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = async e => {
    e.preventDefault();
    if (!form.nombre || !form.usuario || !form.rol) {
      setError('Nombre, usuario y rol son obligatorios.');
      return;
    }
    if (!isEdit && !form.password) {
      setError('La contraseña es obligatoria.');
      return;
    }
    if (form.password && form.password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (form.rol === 'it' && !form.edificio_id) {
      setError('Las cuentas IT deben tener un edificio asignado.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = { ...form, edificio_id: form.rol === 'admin' ? null : (form.edificio_id || null),
        permisos: permisosParaRol(form.permisos, form.rol, permisos.catalogo) };
      if (isEdit) {
        await updateUsuario(form.id, payload);
      } else {
        await createUsuario(payload);
      }
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Error al guardar.');
      setSaving(false);
    }
  };

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const cambiarRol = (rol) => setForm(f => ({ ...f, rol, permisos: permisosParaRol(f.permisos, rol, permisos.catalogo) }));
  const alternarPermiso = (id, on) => setForm(f => ({ ...f, permisos: on ? [...new Set([...(f.permisos || []), id])] : (f.permisos || []).filter(x => x !== id) }));
  const areas = [...new Set(permisos.catalogo.map(p => p.areaNombre))];

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth: 520 }}>
        <div className="modal-header">
          <h2>{isEdit ? 'Editar usuario' : 'Nuevo usuario'}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>

        <form className="modal-body" onSubmit={handleSubmit}>
          <section className="form-section">
            <div className="form-grid">

              <div className="form-group">
                <label className="form-label">Nombre completo</label>
                <input className="form-input" value={form.nombre}
                  onChange={e => set('nombre', e.target.value)} placeholder="Ej: Carlos Pérez" />
              </div>

              <div className="form-group">
                <label className="form-label">Usuario (login)</label>
                <input className="form-input" value={form.usuario}
                  onChange={e => set('usuario', e.target.value)} placeholder="Ej: cperez" />
              </div>

              <div className="form-group">
                <label className="form-label">
                  {isEdit ? 'Nueva contraseña (dejar vacío para no cambiar)' : 'Contraseña'}
                </label>
                <input className="form-input" type="password" value={form.password}
                  onChange={e => set('password', e.target.value)}
                  placeholder={isEdit ? 'Dejar vacío para mantener' : 'Contraseña'} />
                <span className="usr-hint">Mínimo 8 caracteres.</span>
              </div>

              <div className="form-group">
                <label className="form-label">Rol</label>
                <select className="form-input" value={form.rol} onChange={e => cambiarRol(e.target.value)}>
                  <option value="admin">Admin — acceso total + gestión de usuarios</option>
                  <option value="it">IT — crea agentes en su edificio y atiende tickets</option>
                  <option value="credenciales">Credenciales — solo carga usuarios de CRM, CROCO y VOISO</option>
                  <option value="observador">Observador — solo lectura</option>
                </select>
              </div>

              {form.rol !== 'admin' && (
                <div className="form-group">
                  <label className="form-label">
                    Edificio{form.rol === 'it' ? '' : ' (dejar en "Todos" para ver todos los edificios)'}
                  </label>
                  <select className="form-input" value={form.edificio_id ?? ''} onChange={e => set('edificio_id', e.target.value)}>
                    {(form.rol === 'observador' || form.rol === 'credenciales') && <option value="">Todos los edificios (global)</option>}
                    {form.rol === 'it' && <option value="" disabled>Selecciona un edificio</option>}
                    {edificios.map(ed => (
                      <option key={ed.id} value={ed.id}>{ed.nombre}</option>
                    ))}
                  </select>
                </div>
              )}

              {form.rol !== 'admin' && (
                <div className="form-group">
                  <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input type="checkbox" checked={!!form.puede_wipe} onChange={e => set('puede_wipe', e.target.checked)} />
                    <Zap size={13} /> Puede usar el Botón Mágico (wipe remoto)
                  </label>
                  <span className="usr-hint">Reservado a quien de verdad deba poder formatear equipos de forma remota.</span>
                </div>
              )}

              {isEdit && (
                <div className="form-group">
                  <label className="form-label">Estado</label>
                  <select className="form-input" value={form.activo ? 'true' : 'false'}
                    onChange={e => set('activo', e.target.value === 'true')}>
                    <option value="true">Activo</option>
                    <option value="false">Inactivo</option>
                  </select>
                </div>
              )}

            </div>
          </section>

          {permisos.catalogo.length > 0 && (
            <section className="form-section permisos-form">
              <span className="form-label"><KeyRound size={13} /> Permisos de área</span>
              {areas.map(area => (
                <fieldset key={area}>
                  <legend>{area}</legend>
                  {permisos.catalogo.filter(p => p.areaNombre === area).map(p => {
                    const compatible = p.roles.includes(form.rol);
                    const puede = permisos.puedeCambiar.includes(p.id);
                    return (
                      <label key={p.id} className={`permiso-op ${!compatible || !puede ? 'deshabilitado' : ''}`}>
                        <input type="checkbox" checked={(form.permisos || []).includes(p.id)} disabled={!compatible || !puede}
                          onChange={e => alternarPermiso(p.id, e.target.checked)} />
                        <span>
                          <b>{p.nombre}</b>
                          <small>{p.descripcion}</small>
                          {!compatible && <small className="permiso-aviso">Requiere rol {p.roles.map(r => ROL_LABEL[r]).join(' o ')}.</small>}
                          {compatible && !puede && <small className="permiso-aviso">Solo el gerente del área puede cambiarlo.</small>}
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              ))}
              <small className="text-muted">Los cambios de permisos quedan registrados. La persona ve el menú nuevo al volver a iniciar sesión; el servidor aplica el cambio de inmediato.</small>
            </section>
          )}

          {error && <div className="form-error">{error}</div>}

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Guardando...' : isEdit ? 'Guardar cambios' : 'Crear usuario'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Un edificio con su marca del proyecto: se escribe y se guarda al salir del campo
function FilaMarca({ ed, onGuardado }) {
  const [marca, setMarca] = useState(ed.marca || '');
  const [estado, setEstado] = useState('');
  const guardar = async () => {
    if (marca.trim() === (ed.marca || '')) return;
    setEstado('Guardando…');
    try { await setMarcaEdificio(ed.id, marca); setEstado('Guardado'); onGuardado?.(); }
    catch { setEstado('No se pudo guardar'); }
  };
  return (
    <label className="usr-marca">
      <span className="usr-marca-ed"><GrupoChip edificio={ed.nombre} /></span>
      <input className="form-input" value={marca} placeholder="Marca del proyecto / grupo de Telegram" aria-label={`Marca de ${ed.nombre}`}
        onChange={e => { setMarca(e.target.value); setEstado(''); }} onBlur={guardar} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
      {estado && <small className="usr-marca-estado">{estado}</small>}
    </label>
  );
}
