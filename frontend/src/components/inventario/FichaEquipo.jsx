// Ficha del equipo (docs/DISENO_UX.md §3): cabecera, siguiente paso, dónde
// está y a quién está asignado, ciclo Bodega → Asignado → Reparación → Baja,
// datos técnicos, historial y tickets del equipo. Las acciones del ciclo son
// flujos guiados.
import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { UserCheck, Undo2, Wrench, Ban, History, MapPin, Ticket, MessageSquarePlus, MessageSquare, Package, ClipboardCheck, Trash2 } from 'lucide-react';
import { Migas, CabeceraFicha, SiguientePaso, Seccion, Pagina, Indicador } from '../ui';
import { EstadoBadge } from '../Etiquetas';
import ConfirmModal from '../ConfirmModal';
import { getFichaEquipo, updateNota, deleteEquipo } from '../../api';
import { migasDe, rutaAgente } from '../../recorrido';
import { codigoAgente } from '../../agente';
import { CAMPO_LABEL } from '../../campoLabel';
import TicketsDe from '../tickets/TicketsDe';
import FlujoEquipo from './FlujoEquipo';
import DatosEquipo from './DatosEquipo';
import { CICLO, TIPOS_EQUIPO, iconoTipo, tituloEquipo, tieneResponsable, textoDias, fmtFecha, fmtFechaHora, tonoDias } from './equipo';
import './inventario.css';

const ETIQUETA_HIST = { ...CAMPO_LABEL, baja: 'Baja', tipo: 'Tipo de dispositivo' };
const ESTADO_AGENTE = { candidato: 'candidato', tomado: 'en ingreso', no_tomado: 'no tomado', baja: 'de baja' };

// Bodega → Asignado → Reparación → Baja, con la etapa actual marcada
function Ciclo({ actual }) {
  const i = CICLO.findIndex(c => c.key === actual);
  return (
    <ol className="inv-ciclo" aria-label="Ciclo de vida">
      {CICLO.map((c, k) => (
        <li key={c.key} className={k === i ? 'actual' : k < i ? 'pasado' : ''} aria-current={k === i ? 'step' : undefined}>
          <span>{k + 1}</span>{c.label}
        </li>
      ))}
    </ol>
  );
}

function Historial({ items, puedeNota, onNota }) {
  const [editando, setEditando] = useState(null); // { id, nota }
  if (!items.length) return <p className="ui-ayuda">Sin cambios registrados.</p>;
  return (
    <ul className="inv-historial">
      {items.map(h => (
        <li key={h.id}>
          <div className="inv-hist-cab">
            <b>{ETIQUETA_HIST[h.campo] || h.campo}</b>
            <small>{fmtFechaHora(h.created_at)} · {h.usuario_nombre || 'Sistema'}</small>
          </div>
          {['creacion', 'eliminacion', 'restauracion'].includes(h.campo)
            ? <span>{h.valor_nuevo}</span>
            : <span className="inv-hist-cambio"><s>{h.valor_ant || '—'}</s> → <b>{h.valor_nuevo || '—'}</b></span>}
          {editando?.id === h.id ? (
            <div className="inv-hist-nota-edit">
              <input className="form-input" autoFocus value={editando.nota} onChange={e => setEditando({ ...editando, nota: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter') { onNota(h.id, editando.nota); setEditando(null); } if (e.key === 'Escape') setEditando(null); }}
                placeholder="Nota sobre este cambio" />
              <button className="btn btn-primary btn-sm" onClick={() => { onNota(h.id, editando.nota); setEditando(null); }}>Guardar</button>
            </div>
          ) : (
            <div className="inv-hist-pie">
              {h.nota && <em>«{h.nota}»</em>}
              {puedeNota && (
                <button className="btn-link-small" onClick={() => setEditando({ id: h.id, nota: h.nota || '' })}>
                  {h.nota ? <><MessageSquare size={11} /> Editar nota</> : <><MessageSquarePlus size={11} /> Agregar nota</>}
                </button>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

// El próximo paso según la etapa del equipo
function siguientePaso(eq, abrir) {
  const agente = eq.agente || String(eq.responsable || '').trim();
  if (eq.ciclo === 'baja') {
    return { hecho: true, texto: `Dado de baja el ${fmtFecha(eq.baja.fecha)}`, detalle: [eq.baja.motivo, eq.baja.usuario_nombre && `por ${eq.baja.usuario_nombre}`].filter(Boolean).join(' · ') };
  }
  if (eq.ciclo === 'papelera') return { tono: 'rojo', texto: 'Este equipo está en la papelera', detalle: 'Un administrador puede restaurarlo desde Inventario › Papelera.' };
  if (eq.ciclo === 'reparacion') {
    const t = tonoDias(eq.dias_estado);
    return { tono: t === 'rojo' ? 'rojo' : 'ambar', texto: `En revisión desde ${textoDias(eq.dias_estado)}: registrar resultado`,
      detalle: [eq.estado_nota, agente && `Asignado a ${agente}`].filter(Boolean).join(' · '), accion: { label: 'Registrar resultado', onClick: () => abrir('resultado') } };
  }
  if (eq.ciclo === 'bodega') {
    return { tono: 'info', texto: 'Disponible: asignar a un agente', detalle: `En ${eq.piso || 'bodega'} desde ${textoDias(eq.dias_estado)}`, accion: { label: 'Asignar a un agente', onClick: () => abrir('asignar') } };
  }
  // Asignado
  if (!tieneResponsable(eq)) return { tono: 'ambar', texto: 'Figura en uso pero sin agente: asignarlo o devolverlo a bodega', accion: { label: 'Asignar a un agente', onClick: () => abrir('asignar') } };
  if (!eq.persona_id) return { tono: 'ambar', texto: `Lo tiene «${agente}», que no tiene ficha de agente: elegir al agente`, detalle: 'Así el equipo aparece en su ficha y en su mesa.', accion: { label: 'Elegir agente', onClick: () => abrir('asignar') } };
  if (['baja', 'no_tomado'].includes(eq.agente_estado)) {
    return { tono: 'rojo', texto: `${agente} está ${ESTADO_AGENTE[eq.agente_estado]}: recuperar el equipo`, accion: { label: 'Devolver a bodega', onClick: () => abrir('devolver') } };
  }
  return { hecho: true, texto: `En uso por ${agente}`, detalle: `Desde ${textoDias(eq.dias_estado)}` };
}

export default function FichaEquipo({ showToast, rol, refresh }) {
  const { id } = useParams();
  const puedeEditar = rol === 'admin' || rol === 'it';
  const [recarga, setRecarga] = useState(0);
  const clave = [id, refresh, recarga].join('|');
  const [carga, setCarga] = useState({ clave: null, datos: null, error: '' });
  const [flujo, setFlujo] = useState(null);
  const [confirmarEliminar, setConfirmarEliminar] = useState(false);
  const vigente = carga.clave === clave;
  const eq = vigente ? carga.datos : (carga.datos?.id === Number(id) ? carga.datos : null);
  const error = vigente ? carga.error : '';

  useEffect(() => {
    let vivo = true;
    getFichaEquipo(id)
      .then(d => vivo && setCarga({ clave, datos: d, error: '' }))
      .catch(e => vivo && setCarga({ clave, datos: null, error: e?.response?.data?.error || 'No se pudo cargar el equipo' }));
    return () => { vivo = false; };
  }, [clave, id]);

  if (error) return <Pagina><Migas items={[{ label: 'Inventario', to: '/inventario', icono: <Package size={13} /> }, { label: 'Equipo' }]} /><div className="table-empty card"><p>{error}</p></div></Pagina>;
  if (!eq) return <Pagina><div className="skeleton-bar" style={{ height: 140, borderRadius: 14 }} /></Pagina>;

  const recargar = (msg) => { if (msg) showToast?.(msg); setRecarga(r => r + 1); };
  const terminarFlujo = (msg) => { setFlujo(null); recargar(msg); };
  const handleEliminar = async () => {
    try {
      await deleteEquipo(eq.id);
      setConfirmarEliminar(false);
      recargar('Equipo movido a la papelera');
    } catch {
      setConfirmarEliminar(false);
      showToast?.('No se pudo eliminar el equipo', 'error');
    }
  };
  const activo = !eq.eliminado_en;
  const agente = eq.agente || String(eq.responsable || '').trim();

  // Migas: edificio › piso › mesa › agente (si lo tiene) › equipo
  const finalMiga = { label: eq.id_activo || `Equipo #${eq.id}` };
  const migas = eq.persona_id
    ? migasDe({ edificio_id: eq.edificio_id, edificio: eq.edificio, piso: eq.agente_piso || 'SIN PISO', mesa: eq.agente_mesa || 'Sin mesa' },
      { label: eq.agente, to: rutaAgente(eq.persona_id) }, finalMiga)
    : eq.piso === 'BODEGA' || eq.ciclo === 'bodega'
      ? migasDe({ edificio_id: eq.edificio_id, edificio: eq.edificio }, { label: eq.piso === 'BODEGA' ? 'Bodega' : `Sin asignar${eq.piso ? ` · ${eq.piso}` : ''}`, to: '/inventario' }, finalMiga)
      : migasDe({ edificio_id: eq.edificio_id, edificio: eq.edificio, piso: eq.piso || null }, finalMiga);

  const sig = siguientePaso(eq, setFlujo);
  if (!puedeEditar) delete sig.accion;

  const acciones = puedeEditar && activo && (
    <>
      {eq.ciclo !== 'reparacion' && <button className="btn btn-secondary btn-sm" onClick={() => setFlujo('asignar')}><UserCheck size={14} /> {tieneResponsable(eq) ? 'Reasignar' : 'Asignar'}</button>}
      {tieneResponsable(eq) && <button className="btn btn-secondary btn-sm" onClick={() => setFlujo('devolver')}><Undo2 size={14} /> Devolver a bodega</button>}
      {eq.ciclo === 'reparacion'
        ? <button className="btn btn-secondary btn-sm" onClick={() => setFlujo('resultado')}><ClipboardCheck size={14} /> Registrar resultado</button>
        : <button className="btn btn-secondary btn-sm" onClick={() => setFlujo('reparacion')}><Wrench size={14} /> Enviar a reparación</button>}
      <button className="btn btn-ghost btn-sm danger-btn" onClick={() => setFlujo('baja')}><Ban size={14} /> Dar de baja</button>
      {rol === 'admin' && <button className="btn btn-ghost btn-sm danger-btn" onClick={() => setConfirmarEliminar(true)}><Trash2 size={14} /> Eliminar</button>}
    </>
  );

  return (
    <Pagina>
      <Migas items={migas} />
      <CabeceraFicha icono={iconoTipo(eq.tipo)} titulo={tituloEquipo(eq)} codigo={eq.id_activo || 'Sin ID'}
        tono={eq.ciclo === 'baja' ? 'neutro' : undefined}
        chips={eq.ciclo === 'baja' ? <span className="badge badge-estado badge-estado-baja"><Ban size={12} /> De baja</span> : eq.estado && <EstadoBadge estado={eq.estado} />}
        subtitulo={<>
          <span>{[TIPOS_EQUIPO[eq.tipo] || eq.tipo, eq.numero_serie && `S/N ${eq.numero_serie}`, eq.ram, eq.procesador].filter(Boolean).join(' · ')}</span>
          {eq.id_activo_anterior && <span>Antes {eq.id_activo_anterior}</span>}
        </>}
        acciones={acciones} />

      <SiguientePaso {...sig} />

      <Seccion icono={MapPin} titulo="Dónde está y quién lo tiene">
        <Ciclo actual={eq.ciclo === 'papelera' ? null : eq.ciclo} />
        <dl className="inv-datos">
          <div><dt>Edificio</dt><dd>{eq.edificio || '—'}</dd></div>
          <div><dt>Piso</dt><dd>{eq.piso || '—'}</dd></div>
          <div className="inv-dato-ancho"><dt>Asignado a</dt><dd>
            {eq.persona_id
              ? <><Link to={rutaAgente(eq.persona_id)} className="inv-enlace-agente"><span className="ui-codigo">{codigoAgente(eq.persona_id)}</span> {eq.agente}</Link>
                {eq.agente_mesa && <small className="text-muted"> · {[eq.agente_piso, eq.agente_mesa].filter(Boolean).join(' › ')}</small>}
                {eq.agente_estado && eq.agente_estado !== 'activo' && <> <Indicador tono={eq.agente_estado === 'baja' ? 'rojo' : 'ambar'}>Agente {ESTADO_AGENTE[eq.agente_estado] || eq.agente_estado}</Indicador></>}</>
              : agente ? <>{agente} <Indicador tono="ambar">sin ficha de agente</Indicador></> : <span className="text-muted">Nadie</span>}
          </dd></div>
          <div><dt>Estado actual desde</dt><dd>{eq.estado_desde ? `${fmtFecha(eq.estado_desde)} (${textoDias(eq.dias_estado)})` : '—'}</dd></div>
          {eq.estado_nota && <div><dt>Motivo</dt><dd>{eq.estado_nota}</dd></div>}
        </dl>
      </Seccion>

      <DatosEquipo equipo={eq} puedeEditar={puedeEditar} showToast={showToast} onGuardado={recargar} />

      <Seccion id="eq-tickets" icono={Ticket} titulo="Tickets del equipo">
        <TicketsDe equipoId={eq.id} onCambio={() => recargar()} showToast={showToast} />
      </Seccion>

      <Seccion id="eq-historial" icono={History} titulo="Historial" contador={eq.historial.length}>
        <Historial items={eq.historial} puedeNota={puedeEditar}
          onNota={async (hid, nota) => {
            try { await updateNota(hid, nota); recargar('Nota guardada'); } catch { showToast?.('No se pudo guardar la nota', 'error'); }
          }} />
      </Seccion>

      {flujo && <FlujoEquipo tipo={flujo} equipo={eq} onCerrar={() => setFlujo(null)} onHecho={terminarFlujo} showToast={showToast} />}

      {confirmarEliminar && (
        <ConfirmModal
          title="Eliminar equipo"
          message={`"${tituloEquipo(eq)}" se va a mover a la papelera. Un admin puede restaurarlo desde Inventario › Papelera, o borrarlo ahí definitivamente.`}
          confirmLabel="Eliminar"
          onConfirm={handleEliminar}
          onCancel={() => setConfirmarEliminar(false)}
        />
      )}
    </Pagina>
  );
}
