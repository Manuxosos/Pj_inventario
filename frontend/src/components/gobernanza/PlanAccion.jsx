// Gobernanza › Plan de acción: lo que hay que hacer para cerrar riesgos y
// poner controles, cada acción con un rol responsable y una fecha límite.
// Son las mismas acciones del "Plan de acción" de Seguridad (que solo tenían
// fase); el responsable y la fecha se guardan con /api/gobernanza.
import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ListChecks, Plus, AlarmClock, CalendarClock, UserX, CalendarX, CheckCircle2, ClipboardList, X, Trash2, Undo2 } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador, FlujoGuiado } from '../ui';
import { RefPicker } from '../Seguridad';
import ConfirmModal from '../ConfirmModal';
import {
  getPlanAcciones, actualizarPlanAccion, getRolesSgsi, getSeguridadRiesgos, getSeguridadControles,
  crearSeguridadAccion, actualizarSeguridadAccion, borrarSeguridadAccion,
} from '../../api';
import { Filtros, Cargando } from './piezas';
import { RUTAS_GOB, FASES, useFiltros, errorDe, fmtFecha, hoyISO, sumarDias, diasHasta } from './comun';

const pendiente = (a) => !a.completado;
const FILTROS = {
  vencidas: { label: 'Vencidas', prueba: a => pendiente(a) && a.fecha_limite && diasHasta(a.fecha_limite) < 0 },
  proximas: { label: 'Próximos 7 días', prueba: a => pendiente(a) && a.fecha_limite && diasHasta(a.fecha_limite) >= 0 && diasHasta(a.fecha_limite) <= 7 },
  sin_responsable: { label: 'Sin responsable', prueba: a => pendiente(a) && !a.responsable_rol_id },
  sin_fecha: { label: 'Sin fecha', prueba: a => pendiente(a) && !a.fecha_limite },
  completadas: { label: 'Hechas', prueba: a => a.completado },
};
// La fase del plan original sale sola de la fecha
const faseDe = (fecha) => { const d = diasHasta(fecha); return d == null ? null : d <= 30 ? 'ahora' : d <= 60 ? '30_60' : '60_90'; };
const textoPlazo = (a) => {
  if (a.completado) return <Indicador tono="ok">Hecha</Indicador>;
  if (!a.fecha_limite) return <Indicador tono="neutro">Sin fecha</Indicador>;
  const d = diasHasta(a.fecha_limite);
  if (d < 0) return <Indicador tono="rojo">Vencida hace {-d} {d === -1 ? 'día' : 'días'}</Indicador>;
  if (d === 0) return <Indicador tono="ambar">Vence hoy</Indicador>;
  return <Indicador tono={d <= 7 ? 'ambar' : 'info'}>{d <= 7 ? `En ${d} ${d === 1 ? 'día' : 'días'}` : fmtFecha(a.fecha_limite)}</Indicador>;
};

export default function PlanAccion({ showToast }) {
  const toast = showToast || (() => {});
  const [acciones, setAcciones] = useState(null);
  const [roles, setRoles] = useState([]);
  const [riesgos, setRiesgos] = useState([]);
  const [controles, setControles] = useState([]);
  const [error, setError] = useState('');
  const [nueva, setNueva] = useState(false);
  const [f, poner] = useFiltros();

  const cargar = useCallback(() => {
    getPlanAcciones().then(setAcciones).catch(() => setError('No se pudo cargar el plan de acción.'));
    getRolesSgsi().then(setRoles).catch(() => {});
    getSeguridadRiesgos().then(setRiesgos).catch(() => {});
    getSeguridadControles().then(setControles).catch(() => {});
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  if (!acciones) return <Cargando error={error} />;

  const n = (k) => acciones.filter(FILTROS[k].prueba).length;
  const rolSel = f.rol ? roles.find(r => r.id === Number(f.rol)) : null;
  const filtro = FILTROS[f.filtro];
  const visibles = acciones.filter(a => (filtro ? filtro.prueba(a) : !a.completado) && (!rolSel || a.responsable_rol_id === rolSel.id));
  const abierta = f.accion ? acciones.find(a => a.id === Number(f.accion)) : null;

  const vencidas = acciones.filter(FILTROS.vencidas.prueba);
  const pendientes = [
    ...vencidas.slice(0, 4).map(a => ({ key: `v${a.id}`, tono: 'rojo', titulo: `Vencida: ${a.descripcion}`, accion: 'Abrir', accionId: a.id })),
    ...(vencidas.length > 4 ? [{ key: 'vmas', tono: 'rojo', titulo: `…y ${vencidas.length - 4} acciones vencidas más`, accion: 'Ver todas', filtro: 'vencidas' }] : []),
    ...(n('sin_responsable') ? [{ key: 'sr', tono: 'ambar', titulo: `${n('sin_responsable')} acciones sin responsable`, accion: 'Asignar', filtro: 'sin_responsable' }] : []),
    ...(n('sin_fecha') ? [{ key: 'sf', tono: 'ambar', titulo: `${n('sin_fecha')} acciones sin fecha límite`, accion: 'Poner fecha', filtro: 'sin_fecha' }] : []),
  ];

  // Grupos por plazo (sin filtro); con filtro, lista plana
  const grupos = filtro ? [{ k: 'f', titulo: filtro.label, items: visibles }] : [
    { k: 'v', titulo: 'Vencidas', items: visibles.filter(FILTROS.vencidas.prueba) },
    { k: 'p', titulo: 'Próximos 7 días', items: visibles.filter(FILTROS.proximas.prueba) },
    { k: 'm', titulo: 'Más adelante', items: visibles.filter(a => a.fecha_limite && diasHasta(a.fecha_limite) > 7) },
    { k: 's', titulo: 'Sin fecha', items: visibles.filter(a => !a.fecha_limite) },
  ];

  const crear = async (datos) => {
    try {
      const fila = await crearSeguridadAccion({
        descripcion: datos.descripcion, fase: faseDe(datos.fecha_limite) || 'ahora', orden: 0, edificio_id: null,
        actor_ids: [], riesgo_ids: datos.riesgo_ids, control_ids: datos.control_ids,
      });
      await actualizarPlanAccion(fila.id, { responsable_rol_id: datos.responsable_rol_id || null, fecha_limite: datos.fecha_limite || null });
      toast('Acción agregada al plan');
      setNueva(false);
      cargar();
    } catch (e) { toast(errorDe(e, 'No se pudo crear la acción'), 'error'); }
  };

  return (
    <Pagina>
      <CabeceraFicha icono={ListChecks} titulo="Plan de acción"
        subtitulo={<><span>Lo que hay que hacer para cerrar riesgos y poner controles, con quién lo hace y para cuándo.</span>
          <span>Los riesgos y controles están en <Link className="gob-enlace" to={RUTAS_GOB.riesgos}>Riesgos y controles</Link>.</span></>}
        acciones={<button className="btn btn-primary btn-sm" onClick={() => setNueva(true)}><Plus size={14} /> Nueva acción</button>} />

      <TarjetasResumen items={[
        { key: 'pen', icono: ListChecks, etiqueta: 'Pendientes', valor: acciones.filter(pendiente).length, onClick: () => poner({ filtro: null, rol: null }) },
        { key: 'ven', icono: AlarmClock, etiqueta: 'Vencidas', valor: n('vencidas'), tono: n('vencidas') ? 'rojo' : 'ok', onClick: () => poner({ filtro: 'vencidas' }) },
        { key: 'pro', icono: CalendarClock, etiqueta: 'Vencen en 7 días', valor: n('proximas'), tono: n('proximas') ? 'ambar' : 'neutro', onClick: () => poner({ filtro: 'proximas' }) },
        { key: 'sr', icono: UserX, etiqueta: 'Sin responsable', valor: n('sin_responsable'), tono: n('sin_responsable') ? 'ambar' : 'ok', onClick: () => poner({ filtro: 'sin_responsable' }) },
        { key: 'sf', icono: CalendarX, etiqueta: 'Sin fecha', valor: n('sin_fecha'), tono: n('sin_fecha') ? 'ambar' : 'ok', onClick: () => poner({ filtro: 'sin_fecha' }) },
        { key: 'ok', icono: CheckCircle2, etiqueta: 'Hechas', valor: n('completadas'), tono: 'ok', onClick: () => poner({ filtro: 'completadas' }) },
      ]} />

      <Seccion icono={ClipboardList} titulo="Qué falta aquí" contador={pendientes.length || null}>
        <ListaPendientes items={pendientes} onElegir={p => (p.accionId ? poner({ accion: p.accionId }) : poner({ filtro: p.filtro }))}
          vacio="Nada vencido; todas las acciones tienen responsable y fecha." />
      </Seccion>

      <Seccion icono={ListChecks} titulo="Acciones" contador={visibles.length} ayuda="Toca una acción para asignarla, ponerle fecha o marcarla como hecha.">
        <Filtros etiqueta="Mostrar" valor={f.filtro || ''} onCambiar={v => poner({ filtro: v })}
          opciones={[{ valor: '', label: 'Pendientes', n: acciones.filter(pendiente).length }, ...Object.entries(FILTROS).map(([k, x]) => ({ valor: k, label: x.label, n: n(k) }))]} />
        <Filtros etiqueta="Responsable" valor={f.rol || ''} onCambiar={v => poner({ rol: v })}
          opciones={[{ valor: '', label: 'Todos' }, ...roles.filter(r => acciones.some(a => a.responsable_rol_id === r.id)).map(r => ({ valor: String(r.id), label: r.nombre, n: acciones.filter(a => pendiente(a) && a.responsable_rol_id === r.id).length }))]} />
        {visibles.length === 0 && <p className="gob-vacio">No hay acciones con este filtro.</p>}
        {grupos.filter(g => g.items.length).map(g => (
          <div key={g.k} className="gob-grupo">
            {!filtro && <div className="gob-grupo-titulo">{g.titulo} <span className="ui-contador">{g.items.length}</span></div>}
            {g.items.map(a => (
              <FilaFicha key={a.id} onClick={() => poner({ accion: a.id })} icono={<ListChecks size={16} />} titulo={a.descripcion}
                detalle={[a.responsable_nombre || 'Sin responsable', [...a.riesgo_ids, ...a.control_ids].join(', '), a.edificio_nombre].filter(Boolean).join(' · ')}
                estado={textoPlazo(a)} />
            ))}
          </div>
        ))}
      </Seccion>

      {nueva && <NuevaAccion roles={roles} riesgos={riesgos} controles={controles} onCerrar={() => setNueva(false)} onCrear={crear} />}
      {abierta && <FichaAccion key={abierta.id} accion={abierta} roles={roles} riesgos={riesgos} controles={controles} toast={toast}
        onCerrar={() => poner({ accion: null })} onCambio={cargar} />}
    </Pagina>
  );
}

// Responsable y fecha, con atajos de plazo
function CamposQuienCuando({ v, set, roles }) {
  return (
    <div className="gob-form">
      <label>Responsable (rol de la Organización)
        <select className="form-input" value={v.responsable_rol_id || ''} onChange={e => set({ responsable_rol_id: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Sin responsable</option>
          {roles.map(r => <option key={r.id} value={r.id}>{r.nombre}{r.titulares ? ` (${r.titulares})` : ''}</option>)}
        </select>
      </label>
      <label>Fecha límite
        <input type="date" className="form-input" value={v.fecha_limite || ''} onChange={e => set({ fecha_limite: e.target.value || null })} />
      </label>
      <div className="gob-atajos">
        {[[7, 'En una semana'], [30, 'En 30 días'], [60, 'En 60 días'], [90, 'En 90 días']].map(([d, t]) => (
          <button key={d} type="button" className="gob-chip" onClick={() => set({ fecha_limite: sumarDias(hoyISO(), d) })}>{t}</button>
        ))}
        {v.fecha_limite && <button type="button" className="gob-chip" onClick={() => set({ fecha_limite: null })}>Quitar fecha</button>}
      </div>
    </div>
  );
}

function CamposRelacion({ v, set, riesgos, controles }) {
  return (
    <div className="gob-form">
      <label>Riesgos que ataca
        <RefPicker label="Riesgos" opciones={riesgos.map(r => ({ id: r.id, label: r.titulo.slice(0, 50) }))} value={v.riesgo_ids} onChange={ids => set({ riesgo_ids: ids })} />
      </label>
      <label>Controles que implementa
        <RefPicker label="Controles" opciones={controles.map(c => ({ id: c.id, label: c.nombre.slice(0, 50) }))} value={v.control_ids} onChange={ids => set({ control_ids: ids })} />
      </label>
    </div>
  );
}

function NuevaAccion({ roles, riesgos, controles, onCerrar, onCrear }) {
  const [v, setV] = useState({ descripcion: '', responsable_rol_id: null, fecha_limite: sumarDias(hoyISO(), 30), riesgo_ids: [], control_ids: [] });
  const set = (c) => setV(x => ({ ...x, ...c }));
  const rol = roles.find(r => r.id === v.responsable_rol_id);
  return (
    <FlujoGuiado titulo="Nueva acción del plan" onCerrar={onCerrar} onFinalizar={() => onCrear(v)} textoFinal="Agregar al plan"
      pasos={[
        { titulo: 'Qué hay que hacer', valido: !!v.descripcion.trim(), render: () => (
          <div className="gob-form">
            <label>Acción
              <textarea className="form-input" rows={3} autoFocus value={v.descripcion} onChange={e => set({ descripcion: e.target.value })}
                placeholder="Ej.: Activar doble factor en las cuentas de administrador de Zoho" />
            </label>
          </div>
        ) },
        { titulo: 'Quién y para cuándo', render: () => <CamposQuienCuando v={v} set={set} roles={roles} /> },
        { titulo: 'Riesgos y controles', render: () => <CamposRelacion v={v} set={set} riesgos={riesgos} controles={controles} /> },
      ]}
      resumen={() => (
        <dl className="gob-doc-datos">
          <dt>Acción</dt><dd>{v.descripcion}</dd>
          <dt>Responsable</dt><dd>{rol ? rol.nombre : 'Sin responsable'}</dd>
          <dt>Fecha límite</dt><dd>{v.fecha_limite ? `${fmtFecha(v.fecha_limite)} (fase ${FASES[faseDe(v.fecha_limite)]})` : 'Sin fecha'}</dd>
          <dt>Riesgos</dt><dd>{v.riesgo_ids.join(', ') || '—'}</dd>
          <dt>Controles</dt><dd>{v.control_ids.join(', ') || '—'}</dd>
        </dl>
      )} />
  );
}

function FichaAccion({ accion: a, roles, riesgos, controles, toast, onCerrar, onCambio }) {
  const [v, setV] = useState({
    descripcion: a.descripcion, responsable_rol_id: a.responsable_rol_id, fecha_limite: a.fecha_limite,
    riesgo_ids: a.riesgo_ids || [], control_ids: a.control_ids || [],
  });
  const [guardando, setGuardando] = useState(false);
  const [borrar, setBorrar] = useState(false);
  const set = (c) => setV(x => ({ ...x, ...c }));

  const guardar = async () => {
    if (!v.descripcion.trim()) return;
    setGuardando(true);
    try {
      // Se manda edificio_id para que el servidor no lo borre
      await actualizarSeguridadAccion(a.id, { descripcion: v.descripcion.trim(), fase: faseDe(v.fecha_limite) || a.fase, edificio_id: a.edificio_id, riesgo_ids: v.riesgo_ids, control_ids: v.control_ids });
      await actualizarPlanAccion(a.id, { responsable_rol_id: v.responsable_rol_id || null, fecha_limite: v.fecha_limite || null });
      toast('Acción guardada');
      onCambio(); onCerrar();
    } catch (e) { toast(errorDe(e, 'No se pudo guardar'), 'error'); }
    finally { setGuardando(false); }
  };
  const hecha = async (completado) => {
    try { await actualizarPlanAccion(a.id, { completado }); toast(completado ? 'Marcada como hecha' : 'Vuelve a pendientes'); onCambio(); onCerrar(); }
    catch (e) { toast(errorDe(e, 'No se pudo cambiar'), 'error'); }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onCerrar()}>
      <div className="modal-box" style={{ width: 'min(640px, 94vw)' }} role="dialog" aria-label="Acción del plan">
        <div className="modal-header">
          <h2>Acción del plan</h2>
          <button className="modal-close" onClick={onCerrar} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="modal-body gob-form">
          <div className="gob-filtros">{textoPlazo(a)}{a.edificio_nombre && <Indicador tono="neutro">{a.edificio_nombre}</Indicador>}
            {a.completado_en && <span className="gob-nota">Hecha el {fmtFecha(String(a.completado_en).slice(0, 10))}</span>}</div>
          <label>Acción
            <textarea className="form-input" rows={2} value={v.descripcion} onChange={e => set({ descripcion: e.target.value })} />
          </label>
          <CamposQuienCuando v={v} set={set} roles={roles} />
          <CamposRelacion v={v} set={set} riesgos={riesgos} controles={controles} />
          {a.responsable_rol_id && <Link className="gob-enlace" to={`${RUTAS_GOB.organizacion}?rol=${a.responsable_rol_id}`}>Ver el rol responsable en Organización</Link>}
        </div>
        <div className="modal-footer">
          <button className="btn btn-danger btn-sm" onClick={() => setBorrar(true)}><Trash2 size={14} /> Eliminar</button>
          {a.completado
            ? <button className="btn btn-ghost" onClick={() => hecha(false)}><Undo2 size={14} /> Volver a pendiente</button>
            : <button className="btn btn-ghost" onClick={() => hecha(true)}><CheckCircle2 size={14} /> Marcar como hecha</button>}
          <button className="btn btn-primary" disabled={guardando || !v.descripcion.trim()} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </div>
      {borrar && <ConfirmModal title="Eliminar acción" message="¿Eliminar esta acción del plan? No se puede deshacer."
        onCancel={() => setBorrar(false)}
        onConfirm={async () => {
          try { await borrarSeguridadAccion(a.id); toast('Acción eliminada'); onCambio(); onCerrar(); }
          catch (e) { toast(errorDe(e, 'No se pudo eliminar'), 'error'); }
        }} />}
    </div>
  );
}
