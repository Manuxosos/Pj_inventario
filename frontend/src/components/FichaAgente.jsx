import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  IdCard, UserCheck, UserX, UserMinus, RotateCcw, History, Building2, KeyRound, Mail, Laptop, Ticket,
  CheckCircle2, Circle, MinusCircle, Plus, Pencil, Save, X, AlertTriangle, Upload, Eye, Trash2, Users, Headphones, Lock, Flag,
} from 'lucide-react';
import {
  getFicha, getFichaCatalogos, editarFicha, cambiarEstadoFicha, marcarPasoIngreso, crearEventoFicha, borrarEventoFicha,
  crearPertenencia, editarPertenencia, borrarPertenencia, crearPerfil, editarPerfil, borrarPerfil,
  subirDocumentoFicha, verDocumentoFicha, borrarDocumentoFicha, buscarAntecedente, getUbicacionAgente, verClavePerfil,
} from '../api';
import { CamposPerfil, ClaveGuardada } from './tickets/CargarCredenciales';
import { AVISO_CLAVE, limpiarPerfil } from './tickets/comun';
import EnlaceFicha, { EstadoAgente, Antecedente } from './EnlaceFicha';
import { Migas, CabeceraFicha, SiguientePaso, Checks, Pagina, FlujoAgente } from './ui';
import { migasDe } from '../recorrido';
import PedirCorreo from './PedirCorreo';
import TicketsDe from './tickets/TicketsDe';
import EquiposDelAgente from './inventario/EquiposDelAgente';
import { nombreDe, fmtFecha, fmtFechaHora, aFechaInput, hoyInput, errorDe } from '../fichaAgente';
import './FichaAgente.css';

const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const MAX_DOC = 5 * 1024 * 1024;
const CORREO_OK = ['Activo', 'Creado'];
const CORREO_PEDIDO = ['Pendiente', 'Solicitado'];
// Los habituales; cada agente usa los suyos (perfiles sin revocar)
const SISTEMAS_INGRESO = ['crm', 'voiso', 'croco'];
const SISTEMAS_TICKET = ['crm', 'croco', 'voiso', 'theatlant'];
const TONO_ESTADO = { candidato: 'neutro', tomado: 'ambar', activo: 'ok', no_tomado: 'neutro', baja: 'rojo' };

const irA = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
const SLA_MIN = 60;
const minutosDesde = (iso) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)) : null);
const haceTxt = (min) => (min == null ? '' : min < 60 ? `${min} min` : min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`);
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Los 4 pasos del agente como un solo camino: alta (equipo › correo ›
// credenciales › listo) o, si está de baja, el offboarding
function nodosDelAgente({ d, p, r, accesorios, puedeCorreos, navigate, onPedirCorreo }) {
  const editar = d.permisos.editar;
  const verTicket = (t) => t && t.resultado !== 'resuelto' && { label: `Ver ticket #${t.id}`, onClick: () => navigate(`/tickets/${t.id}`) };
  if (p.estado === 'baja' && d.pendientesBaja) {
    const pb = d.pendientesBaja;
    const ticketBaja = d.tickets.find(t => t.categoria === 'revocacion');
    const definitiva = p.estado_nombre === 'Baja definitiva';
    return { titulo: 'Offboarding: cerrar la baja', nodos: [
      { key: 'eq', titulo: 'Devolver equipo', responsable: 'IT', icono: Laptop, tono: pb.equipos.length ? 'rojo' : 'ok',
        estado: pb.equipos.length ? `${plural(pb.equipos.length, 'equipo', 'equipos')} por recuperar` : 'Devuelto',
        detalle: pb.equipos.map(e => e.id_activo || e.numero_serie).filter(Boolean).join(', '),
        accion: pb.equipos.length && editar ? { label: 'Ver qué recuperar', onClick: () => irA('sec-baja') } : null },
      { key: 'co', titulo: 'Suspender correo', responsable: 'IT', icono: Mail, tono: pb.correos.length ? 'rojo' : 'ok',
        estado: pb.correos.length ? `${plural(pb.correos.length, 'correo', 'correos')} por suspender` : 'Suspendido',
        detalle: pb.correos.map(c => c.direccion).filter(Boolean).join(', '),
        accion: pb.correos.length && puedeCorreos ? { label: 'Ir a Correos', onClick: () => navigate('/correos') } : null },
      { key: 'si', titulo: 'Revocar 3 sistemas', responsable: 'Credenciales', icono: KeyRound, tono: pb.perfiles.length ? 'rojo' : 'ok',
        estado: pb.perfiles.length ? `${plural(pb.perfiles.length, 'acceso', 'accesos')} por revocar` : 'Revocados',
        detalle: ticketBaja ? `Ticket #${ticketBaja.id}` : '', accion: pb.perfiles.length ? verTicket(ticketBaja) : null },
      { key: 'fin', titulo: 'Baja definitiva', icono: Flag, tono: definitiva ? 'ok' : 'neutro',
        estado: definitiva ? 'Cerrada' : 'Esperando los pasos 1 a 3', detalle: definitiva ? 'No le quedan equipos, correos ni accesos.' : '' },
    ] };
  }
  const ticketAlta = d.tickets.find(t => t.categoria === 'credenciales');
  const correoTxt = r.correos.map(c => c.direccion).filter(Boolean).join(', ');
  const minCred = ticketAlta && ticketAlta.resultado !== 'resuelto' && ticketAlta.estado !== 'esperando_correo' ? minutosDesde(ticketAlta.activado_en || ticketAlta.cuando) : null;
  const listo = d.equipos.length > 0 && r.correo === 'ok' && r.sistemas >= r.nSistemas;
  const faltan = [!d.equipos.length && 'equipo', r.correo !== 'ok' && 'correo', r.sistemas < r.nSistemas && 'credenciales'].filter(Boolean);
  return { titulo: 'Camino del alta', nodos: [
    { key: 'eq', titulo: 'Puesto y equipo', responsable: 'IT', icono: Laptop, tono: d.equipos.length ? 'ok' : r.trabajando ? 'rojo' : 'neutro',
      estado: d.equipos.length ? 'Asignado' : 'Sin equipo',
      detalle: [d.equipos.map(e => [e.id_activo || e.numero_serie, e.marca_modelo].filter(Boolean).join(' ')).join(', '),
        accesorios.length ? `Accesorios: ${accesorios.join(', ')}` : null, p.equipo ? `Mesa ${p.equipo}` : null].filter(Boolean).join(' · '),
      accion: !d.equipos.length && editar ? { label: 'Asignar equipo', onClick: () => irA('sec-equipos') } : null },
    { key: 'co', titulo: 'Correo (Zoho/Google)', responsable: 'IT', icono: Mail,
      tono: { ok: 'ok', pedido: 'ambar', falta: r.trabajando ? 'rojo' : 'neutro' }[r.correo],
      estado: { ok: 'Creado', pedido: 'Pedido, falta crearlo', falta: 'Sin correo' }[r.correo], detalle: correoTxt,
      accion: r.correo === 'pedido' && puedeCorreos ? { label: 'Cargar correo aquí', onClick: () => irA('sec-correo') }
        : r.correo === 'falta' && editar ? { label: 'Pedir correo', onClick: onPedirCorreo } : null },
    r.sistemas >= r.nSistemas
      ? { key: 'si', titulo: 'Credenciales', responsable: 'Credenciales', icono: KeyRound, tono: 'ok', estado: `${r.nombresSis} listos` }
      : r.correo !== 'ok'
        ? { key: 'si', titulo: 'Credenciales', responsable: 'Credenciales', icono: Lock, tono: 'neutro', estado: 'Esperando correo',
            detalle: 'Se activa solo cuando el correo esté creado.' }
        : { key: 'si', titulo: 'Credenciales', responsable: 'Credenciales', icono: KeyRound, tono: minCred > SLA_MIN ? 'rojo' : 'ambar',
            estado: `${r.sistemas} de ${r.nSistemas} sistemas`,
            detalle: ticketAlta ? `Ticket #${ticketAlta.id}${minCred != null ? ` · con correo hace ${haceTxt(minCred)}${minCred > SLA_MIN ? ' (vencido)' : ''}` : ''}` : 'Sin ticket abierto',
            accion: verTicket(ticketAlta) },
    { key: 'fin', titulo: 'Listo para trabajar', icono: Flag, tono: listo ? 'ok' : 'neutro', estado: listo ? 'Listo' : 'Todavía no',
      detalle: listo ? '' : `Falta: ${faltan.join(', ')}` },
  ] };
}

// Estado del agente en 2–4 palabras por tema (para tarjetas y siguiente paso)
function resumenDe(d, cat) {
  const p = d.persona;
  const correos = d.correos.filter(c => c.estado !== 'Dado de baja');
  const correo = correos.some(c => CORREO_OK.includes(c.estado)) ? 'ok' : correos.some(c => CORREO_PEDIDO.includes(c.estado)) ? 'pedido' : 'falta';
  const pedidos = SISTEMAS_TICKET.filter(s => d.perfiles.some(x => x.sistema === s && x.estado !== 'revocado'));
  const usa = pedidos.length ? pedidos : SISTEMAS_INGRESO;
  const sistemas = usa.filter(s => d.perfiles.some(x => x.sistema === s && x.estado === 'activo')).length;
  const nombresSis = usa.map(s => cat.sistemas.find(x => x.id === s)?.nombre || s.toUpperCase()).join(', ');
  const ticketsAbiertos = d.tickets.filter(t => t.resultado !== 'resuelto').length;
  const trabajando = p.estado === 'activo' || p.estado === 'tomado';
  return { p, correo, correos, sistemas, ticketsAbiertos, trabajando, nSistemas: usa.length, nombresSis, cat };
}

// Ficha única del agente (docs/DISENO_UX.md §3): migas de su ubicación,
// cabecera, el siguiente paso, resumen en tarjetas y secciones apiladas.
export default function FichaAgente({ showToast, onOpenEquipo, puedeCorreos }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [carga, setCarga] = useState({ id: null, d: null, cat: null, ubic: null, error: '' });
  const [dialogo, setDialogo] = useState(null); // acción de estado
  const [pedirCorreo, setPedirCorreo] = useState(false);

  const cargar = useCallback(() => Promise.all([getFicha(id), getFichaCatalogos(), getUbicacionAgente(id).catch(() => null)])
    .then(([f, c, u]) => setCarga({ id, d: f, cat: c, ubic: u, error: '' }))
    .catch(e => setCarga({ id, d: null, cat: null, ubic: null, error: errorDe(e, 'No se pudo cargar la ficha') })), [id]);
  useEffect(() => { cargar(); }, [cargar]);
  const vigente = carga.id === id;
  const { d, cat, ubic, error } = vigente ? carga : {};
  // Llegar con #sec-… (ej. desde un ticket o un pendiente) lleva a esa sección
  const listaFicha = !!(d && cat);
  useEffect(() => {
    const sec = window.location.hash.slice(1);
    if (listaFicha && sec) document.getElementById(sec)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [listaFicha, id]);

  // Ejecuta una acción, avisa y recarga. Devuelve true si salió bien.
  const guardar = async (promesa, msg = 'Guardado') => {
    try { await promesa; showToast?.(msg); await cargar(); return true; }
    catch (e) { showToast?.(errorDe(e), 'error'); return false; }
  };

  if (error) {
    return <Pagina><Migas items={migasDe(null, { label: 'Agente' })} /><div className="table-empty card"><p>{error}</p></div></Pagina>;
  }
  if (!d || !cat) return <Pagina><div className="skeleton-bar" style={{ height: 160, borderRadius: 12 }} /></Pagina>;

  const p = d.persona;
  const r = resumenDe(d, cat);
  const ctx = { d, p, cat, r, guardar, permisos: d.permisos, showToast, onOpenEquipo, puedeCorreos, navigate, onPedirCorreo: () => setPedirCorreo(true) };
  const acciones = {
    candidato: [['tomar', 'Tomar', UserCheck, 'btn-primary'], ['no_tomar', 'No tomar', UserX, 'btn-secondary']],
    tomado: [['baja', 'Dar de baja', UserMinus, 'btn-ghost']],
    activo: [['baja', 'Dar de baja', UserMinus, 'btn-ghost']],
    no_tomado: [['repostular', 'Volver a postular', RotateCcw, 'btn-secondary']],
    baja: [['reingreso', 'Reingreso', UserCheck, 'btn-primary'], ['repostular', 'Volver a postular', RotateCcw, 'btn-secondary']],
  }[p.estado] || [];

  // Accesorios entregados con sus equipos (cargador, mouse, audífonos)
  const accesorios = [['cargador', 'Cargador'], ['mouse', 'Mouse'], ['audifonos', 'Audífonos']]
    .filter(([k]) => d.equipos.some(e => /^s[ií]/i.test(String(e[k] || '')))).map(([, l]) => l);
  // Estado de un vistazo (en el orden del alta: equipo › accesorios › correo ›
  // credenciales): ícono + color + 2 palabras; se toca para ir a la sección
  const estadoVisual = [
    { key: 'id', icono: IdCard, label: 'Identidad', onClick: () => irA('sec-identidad'),
      detalle: p.doc_numero ? 'Cédula registrada' : 'Falta la cédula', tono: p.doc_numero ? 'ok' : 'ambar' },
    { key: 'eq', icono: Laptop, label: 'Equipo', onClick: () => irA('sec-equipos'),
      detalle: d.equipos.length ? `${d.equipos.length} ${d.equipos.length === 1 ? 'asignado' : 'asignados'}` : 'Sin equipo',
      tono: d.equipos.length ? 'ok' : r.trabajando ? 'rojo' : 'neutro' },
    { key: 'ac', icono: Headphones, label: 'Accesorios', onClick: () => irA('sec-equipos'),
      detalle: accesorios.length ? accesorios.join(', ') : 'Ninguno', tono: accesorios.length ? 'ok' : d.equipos.length && r.trabajando ? 'ambar' : 'neutro' },
    { key: 'co', icono: Mail, label: 'Correo', onClick: () => irA('sec-correo'),
      detalle: { ok: 'Activo', pedido: 'Pedido', falta: 'Sin correo' }[r.correo],
      tono: { ok: 'ok', pedido: 'ambar', falta: r.trabajando ? 'rojo' : 'neutro' }[r.correo] },
    { key: 'si', icono: KeyRound, label: 'Credenciales', onClick: () => irA('sec-sistemas'),
      detalle: `${r.sistemas} de ${r.nSistemas} activos`, tono: r.sistemas >= r.nSistemas ? 'ok' : r.trabajando ? 'ambar' : 'neutro' },
    { key: 'ti', icono: Ticket, label: 'Tickets', onClick: () => irA('sec-tickets'),
      detalle: r.ticketsAbiertos ? `${r.ticketsAbiertos} abiertos` : 'Nada abierto', tono: r.ticketsAbiertos ? 'ambar' : 'ok' },
    { key: 'hi', icono: History, label: 'Historia', onClick: () => irA('sec-historia'),
      detalle: `${d.linea.length} registros`, tono: 'info' },
  ];

  return (
    <Pagina>
      <Migas items={migasDe(ubic, { label: p.nombre })} />

      <CabeceraFicha avatar={iniciales(p.nombre)} tono={TONO_ESTADO[p.estado]} titulo={p.nombre} codigo={p.codigo}
        chips={<EstadoAgente estado={p.estado} nombre={p.estado_nombre} />}
        subtitulo={<>
          <span>{[p.nombre_real && p.nombre_real !== p.nombre ? `Nombre real: ${p.nombre_real}` : null, p.jerarquia, p.area,
            p.equipo ? `Mesa ${p.equipo}` : null].filter(Boolean).join(' · ') || 'Sin puesto registrado'}</span>
          {p.team_leader && <span>Team Leader: <EnlaceFicha id={p.team_leader.id}>{p.team_leader.codigo} {p.team_leader.nombre}</EnlaceFicha></span>}
        </>}
        acciones={d.permisos.editar && acciones.length > 0 && acciones.map(([acc, txt, Ico, cls]) => (
          <button key={acc} className={`btn btn-sm ${cls}`} onClick={() => setDialogo(acc)}><Ico size={14} /> {txt}</button>
        ))} />

      {(p.estado === 'no_tomado' || p.estado === 'baja') && (
        <div className={`fa-aviso ${p.estado === 'baja' ? 'fa-aviso-baja' : ''}`}>
          <AlertTriangle size={15} />
          <span>
            <b>{p.estado === 'baja' ? 'De baja' : 'No tomado'}</b> el {fmtFecha(p.estado_fecha)}
            {p.estado_motivo_nombre && <> · {p.estado_motivo_nombre}</>}
            {p.estado_usuario && <> · decidió {p.estado_usuario}</>}
            {p.estado_nota && <><br /><small>{p.estado_nota}</small></>}
          </span>
        </div>
      )}

      <Siguiente d={d} r={r} puedeEditar={d.permisos.editar} puedeCorreos={puedeCorreos} onAccion={setDialogo} navigate={navigate} onPedirCorreo={ctx.onPedirCorreo} />

      {/* Pipeline conectado: de quién es el turno y la acción ahí mismo */}
      {(r.trabajando || (p.estado === 'baja' && d.pendientesBaja)) ? (() => {
        const flujo = nodosDelAgente({ d, p, r, accesorios, puedeCorreos, navigate, onPedirCorreo: ctx.onPedirCorreo });
        return (
          <FlujoAgente titulo={flujo.titulo} nodos={flujo.nodos}
            pie={<Checks items={estadoVisual.filter(x => ['id', 'ti', 'hi'].includes(x.key))} grande />} />
        );
      })() : (
        <section className="card ui-listo">
          <div className="ui-listo-cab">
            <h3>Su estado</h3>
          </div>
          <Checks grande items={estadoVisual} />
        </section>
      )}

      {d.pendientesBaja && <div id="sec-baja" className="fa-ancla"><PendientesBaja ctx={ctx} /></div>}
      {p.estado === 'tomado' && <div id="sec-ingreso" className="fa-ancla"><ChecklistIngreso ctx={ctx} /></div>}
      <div id="sec-identidad" className="fa-ancla"><Identidad ctx={ctx} /></div>
      <div id="sec-equipos" className="fa-ancla"><EquiposDelAgente personaId={p.id} puedeEditar={d.permisos.editar} onCambio={cargar} showToast={showToast} /></div>
      <div id="sec-correo" className="fa-ancla"><SeccionCorreo ctx={ctx} /></div>
      <div id="sec-sistemas" className="fa-ancla"><Sistemas ctx={ctx} /></div>
      <div id="sec-tickets" className="fa-ancla"><TicketsDe personaId={p.id} onCambio={cargar} showToast={showToast} /></div>
      <div id="sec-historia" className="fa-ancla"><LineaTiempo ctx={ctx} /></div>
      <div id="sec-oficinas" className="fa-ancla"><Oficinas ctx={ctx} /></div>

      {dialogo && <DialogoEstado accion={dialogo} ctx={ctx} onClose={() => setDialogo(null)} />}
      {pedirCorreo && <PedirCorreo persona={p} showToast={showToast} onCerrar={() => setPedirCorreo(false)} onHecho={() => { setPedirCorreo(false); cargar(); }} />}
    </Pagina>
  );
}

// ── Siguiente paso: lo próximo que hay que hacer con este agente ────────────
function Siguiente({ d, r, puedeEditar, puedeCorreos, onAccion, navigate, onPedirCorreo }) {
  const p = d.persona;
  if (p.estado === 'candidato') {
    return <SiguientePaso tono="info" texto="Decidir si se toma"
      detalle={`Candidato desde el ${fmtFecha(p.estado_fecha || p.created_at)}. Al tomarlo empieza su ingreso (PRO-01); mientras tanto no se le pide correo, accesos ni equipos.`}
      accion={puedeEditar ? { label: 'Tomar', onClick: () => onAccion('tomar') } : null} />;
  }
  if (p.estado === 'tomado') {
    const total = d.ingreso.length;
    const i = d.ingreso.findIndex(x => x.estado === 'pendiente');
    if (i >= 0) {
      const x = d.ingreso[i];
      return <SiguientePaso etiqueta="Ingreso · siguiente paso" paso={total - d.ingreso.filter(y => y.estado === 'pendiente').length + 1} total={total}
        texto={x.nombre} detalle={x.ayuda} accion={{ label: 'Resolver', onClick: () => irA('sec-ingreso') }} />;
    }
  }
  if (p.estado === 'baja' && d.pendientesBaja) {
    const { correos, perfiles, equipos } = d.pendientesBaja;
    const n = correos.length + perfiles.length + equipos.length;
    if (n) {
      return <SiguientePaso tono="rojo" texto={`Recuperar o revocar ${n} ${n === 1 ? 'cosa' : 'cosas'}`}
        detalle={[equipos.length && `${equipos.length} equipos`, correos.length && `${correos.length} correos`, perfiles.length && `${perfiles.length} accesos`].filter(Boolean).join(' · ')}
        accion={{ label: 'Ver qué falta', onClick: () => irA('sec-baja') }} />;
    }
    return <SiguientePaso hecho texto="Baja cerrada" detalle="No le quedan correos, accesos ni equipos." />;
  }
  if (p.estado === 'no_tomado') return null;
  // Activo (o ingreso completo): lo que le falta para trabajar
  if (!d.equipos.length) {
    return <SiguientePaso tono="rojo" texto="Asignarle un equipo" detalle="No tiene ningún equipo a su nombre."
      accion={{ label: 'Asignar equipo', onClick: () => irA('sec-equipos') }} />;
  }
  if (r.correo !== 'ok') {
    return <SiguientePaso tono="ambar" texto={r.correo === 'pedido' ? 'Crear el correo pedido' : 'Pedirle un correo'}
      detalle={r.correo === 'pedido' ? 'El correo está pedido pero todavía no se creó.' : 'No tiene correo de trabajo.'}
      accion={puedeCorreos ? (r.correo === 'pedido' ? { label: 'Ver en Correos', onClick: () => navigate('/correos') } : { label: 'Pedir correo', onClick: onPedirCorreo }) : null} />;
  }
  if (r.sistemas < r.nSistemas) {
    return <SiguientePaso tono="ambar" texto="Completar sus accesos" detalle={`Tiene ${r.sistemas} de ${r.nSistemas} sistemas activos (${r.nombresSis}).`}
      accion={{ label: 'Ver sistemas', onClick: () => irA('sec-sistemas') }} />;
  }
  if (r.ticketsAbiertos) {
    return <SiguientePaso tono="ambar" texto={`Atender ${r.ticketsAbiertos} ${r.ticketsAbiertos === 1 ? 'ticket abierto' : 'tickets abiertos'}`}
      accion={{ label: 'Ver tickets', onClick: () => irA('sec-tickets') }} />;
  }
  return <SiguientePaso hecho texto="Todo en orden" detalle="Tiene equipo, correo y sus accesos activos." />;
}

// ── Cambio de estado (tomar, no tomar, baja, reingreso, volver a postular) ──
// Se usa también desde el recorrido (dar de baja sin salir del plano)
export function DialogoEstado({ accion, ctx, onClose }) {
  const { p, cat, guardar } = ctx;
  const motivos = accion === 'no_tomar' ? cat.motivosNoTomado : accion === 'baja' ? cat.motivosBaja : null;
  const [motivo, setMotivo] = useState('');
  const [fecha, setFecha] = useState(hoyInput());
  const [nota, setNota] = useState('');
  const [enviando, setEnviando] = useState(false);
  // Dar de baja pide confirmar una segunda vez: no se deshace con un clic
  const [confirmando, setConfirmando] = useState(false);
  const titulos = {
    tomar: `Tomar a ${p.nombre}`, no_tomar: `No tomar a ${p.nombre}`, baja: `Dar de baja a ${p.nombre}`,
    reingreso: `Reingreso de ${p.nombre}`, repostular: `${p.nombre} vuelve a postular`,
  };
  const ayudas = {
    tomar: 'Empieza su ingreso: se crea el checklist de PRO-01 (nombre interno, Team Leader, correo, CRM, CROCO, VOISO, equipos, capacitación y verificación final).',
    no_tomar: 'Queda el registro con su documento, nombre real, la fecha, quién decidió y el motivo. No se le crea correo, CRM, VOISO ni equipo. Si vuelve a postular, el sistema lo avisa.',
    baja: 'Después de la baja, la ficha muestra lo que falta revocar o recuperar: correos, perfiles en sistemas y equipos.',
    reingreso: 'Vuelve a la empresa: empieza un ingreso nuevo con su checklist.',
    repostular: 'Vuelve a quedar como candidato. Su historial anterior se conserva en la línea de tiempo.',
  };
  const enviar = async () => {
    if (accion === 'baja' && !confirmando) { setConfirmando(true); return; }
    setEnviando(true);
    const ok = await guardar(cambiarEstadoFicha(p.id, { accion, motivo: motivo || undefined, fecha, nota }), 'Estado actualizado');
    setEnviando(false);
    if (ok) onClose();
  };
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box fa-dialogo">
        <div className="modal-header"><h2>{titulos[accion]}</h2><button className="modal-close" onClick={onClose} aria-label="Cerrar"><X size={16} /></button></div>
        <div className="modal-body">
          <p className="fa-ayuda">{ayudas[accion]}</p>
          {motivos && (
            <label className="form-group"><span className="form-label">Motivo</span>
              <select className="form-input" value={motivo} onChange={e => setMotivo(e.target.value)}>
                <option value="">Elegir…</option>
                {motivos.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}
              </select>
            </label>
          )}
          <label className="form-group"><span className="form-label">Fecha</span>
            <input type="date" className="form-input" value={fecha} max={hoyInput()} onChange={e => setFecha(e.target.value)} />
          </label>
          <label className="form-group"><span className="form-label">Nota {motivo === 'otro' ? '(obligatoria)' : '(opcional)'}</span>
            <textarea className="form-input" rows={3} value={nota} onChange={e => setNota(e.target.value)} />
          </label>
          {confirmando && (
            <div className="fa-confirmar-baja" role="alertdialog">
              <AlertTriangle size={18} />
              <div>
                <b>¿Seguro que quieres dar de baja a {p.nombre}?</b>
                <span>Se abre el ticket para revocar sus accesos, se avisa por Telegram y queda pendiente suspender su correo y recuperar su equipo.</span>
              </div>
            </div>
          )}
        </div>
        <div className="modal-footer">
          {confirmando
            ? <button className="btn btn-ghost" onClick={() => setConfirmando(false)}>Volver</button>
            : <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>}
          <button className={`btn ${confirmando ? 'btn-danger' : 'btn-primary'}`} disabled={enviando || (motivos && !motivo)} onClick={enviar}>
            {enviando ? 'Guardando…' : confirmando ? 'Sí, dar de baja' : accion === 'baja' ? 'Continuar' : 'Confirmar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Checklist de ingreso ─────────────────────────────────────────────────────
function ChecklistIngreso({ ctx }) {
  const { d, p, cat, guardar, permisos } = ctx;
  const listos = d.ingreso.filter(x => x.estado !== 'pendiente').length;
  const icono = { hecho: <CheckCircle2 size={16} className="fa-ok" />, no_aplica: <MinusCircle size={16} className="fa-na" />, pendiente: <Circle size={16} className="fa-pend" /> };
  return (
    <section className="card fa-seccion fa-ingreso">
      <div className="fa-sec-cab">
        <h3><UserCheck size={15} /> Ingreso (PRO-01)</h3>
        <span className="fa-progreso"><span style={{ width: `${(listos / (d.ingreso.length || 1)) * 100}%` }} /></span>
        <small>{listos} de {d.ingreso.length}</small>
      </div>
      <ul className="fa-pasos">
        {d.ingreso.map(x => (
          <li key={x.paso} className={`fa-paso fa-paso-${x.estado}`}>
            {icono[x.estado]}
            <div className="fa-paso-txt">
              <b>{x.nombre}</b>
              <small>
                {x.estado === 'pendiente' ? (x.ayuda || 'Pendiente') : `${nombreDe(cat.estadosPaso, x.estado)} · ${x.usuario_nombre || '—'} · ${fmtFechaHora(x.hecho_en)}`}
                {x.automatico && <span className="fa-chip">automático</span>}
                {x.nota && ` · ${x.nota}`}
              </small>
            </div>
            {permisos.editar && (
              <select className="form-input fa-paso-sel" value={x.estado} aria-label={`Estado de ${x.nombre}`}
                onChange={e => guardar(marcarPasoIngreso(p.id, x.paso, { estado: e.target.value }), 'Paso actualizado')}>
                {cat.estadosPaso.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            )}
          </li>
        ))}
      </ul>
      <p className="fa-ayuda">Al completar todos los pasos, el agente pasa solo a <b>Activo</b>.</p>
    </section>
  );
}

// ── Baja: lo que falta revocar o recuperar ───────────────────────────────────
function PendientesBaja({ ctx }) {
  const { d, p, cat, guardar, permisos, onOpenEquipo, puedeCorreos, navigate } = ctx;
  const { correos, perfiles, equipos } = d.pendientesBaja;
  if (!correos.length && !perfiles.length && !equipos.length) {
    return <div className="fa-aviso fa-aviso-ok"><CheckCircle2 size={15} /> Nada pendiente: no le quedan correos, accesos ni equipos.</div>;
  }
  return (
    <section className="card fa-seccion fa-pendientes">
      <h3><AlertTriangle size={15} /> Falta revocar o recuperar</h3>
      {correos.length > 0 && (
        <div><span className="fa-etq">Correos ({correos.length})</span>
          <ul>{correos.map(c => <li key={c.id}><Mail size={13} /> {c.direccion || 'Sin dirección'} · {c.estado}</li>)}</ul>
          {puedeCorreos && <button className="btn btn-ghost btn-sm" onClick={() => navigate('/correos')}>Ir a Correos para suspenderlos</button>}
        </div>
      )}
      {perfiles.length > 0 && (
        <div><span className="fa-etq">Accesos ({perfiles.length})</span>
          <ul>{perfiles.map(x => (
            <li key={x.id}><KeyRound size={13} /> {nombreDe(cat.sistemas, x.sistema)} {x.usuario} · {nombreDe(cat.estadosPerfil, x.estado)}
              {permisos.editar && <button className="btn btn-ghost btn-sm" onClick={() => guardar(editarPerfil(p.id, x.id, { estado: 'revocado' }), 'Acceso revocado')}>Marcar revocado</button>}
            </li>
          ))}</ul>
        </div>
      )}
      {equipos.length > 0 && (
        <div><span className="fa-etq">Equipos a recuperar ({equipos.length})</span>
          <ul>{equipos.map(e => (
            <li key={e.id}><Laptop size={13} /> {e.id_activo || e.numero_serie} · {e.marca_modelo}
              {onOpenEquipo && <button className="btn btn-ghost btn-sm" onClick={() => onOpenEquipo(e.id)}>Ver equipo</button>}
            </li>
          ))}</ul>
        </div>
      )}
    </section>
  );
}

// ── Identidad y puesto ───────────────────────────────────────────────────────
function Campo({ etq, children }) {
  return <div className="fa-campo"><span className="fa-etq">{etq}</span><div>{children || '—'}</div></div>;
}

function Identidad({ ctx }) {
  const { d, p, cat, guardar, permisos } = ctx;
  const [editando, setEditando] = useState(false);
  const inicial = () => ({
    nombre: p.nombre, nombre_real: p.nombre_real, doc_tipo: p.doc_tipo, doc_numero: p.doc_enmascarado ? '' : p.doc_numero,
    nombre_interno: p.nombre_interno, jerarquia: p.jerarquia, area: p.area, equipo: p.equipo,
    team_leader_id: p.team_leader_id ?? '', oficina_id: p.oficina_id ?? '', piso: p.piso, nota: p.nota,
  });
  const [f, setF] = useState(inicial);
  const [mesaNueva, setMesaNueva] = useState(false);
  const [aviso, setAviso] = useState(null);
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }));
  const oficinaSel = cat.oficinas.find(o => o.id === Number(f.oficina_id));
  const pisos = [...new Set([...(cat.pisos[oficinaSel?.edificio_id] || []), f.piso].filter(Boolean))];
  const conActual = (lista, valor) => (valor && !lista.some(x => x.id === valor) ? [...lista, { id: valor, nombre: valor }] : lista);

  const revisarDoc = async () => {
    if (!f.doc_numero || f.doc_numero === p.doc_numero) { setAviso(null); return; }
    try { const r = await buscarAntecedente(f.doc_numero, p.id); setAviso(r.antecedente); } catch { setAviso(null); }
  };
  const enviar = async () => {
    const datos = { ...f };
    if (p.doc_enmascarado || datos.doc_numero === p.doc_numero) delete datos.doc_numero;
    if (p.ubicacion_por_inventario) { delete datos.oficina_id; delete datos.piso; }
    if (await guardar(editarFicha(p.id, datos), 'Ficha actualizada')) setEditando(false);
  };

  return (
    <div className="fa-grid">
      <section className="card fa-seccion">
        <div className="fa-sec-cab">
          <h3><IdCard size={15} /> Identidad y puesto</h3>
          {permisos.editar && !editando && <button className="btn btn-ghost btn-sm" onClick={() => { setF(inicial()); setEditando(true); }}><Pencil size={13} /> Editar</button>}
        </div>
        {!editando ? (
          <div className="fa-campos">
            <Campo etq="Código">{p.codigo}</Campo>
            <Campo etq="Nombre de uso">{p.nombre}</Campo>
            <Campo etq="Nombre real">{p.nombre_real}</Campo>
            <Campo etq="Documento">{p.doc_numero ? `${nombreDe(cat.tiposDocumento, p.doc_tipo)} ${p.doc_numero}` : null}</Campo>
            <Campo etq="Nombres internos">{p.nombre_interno}</Campo>
            <Campo etq="Jerarquía">{p.jerarquia}</Campo>
            <Campo etq="Área">{p.area}</Campo>
            <Campo etq="Mesa">{p.equipo}</Campo>
            <Campo etq="Team Leader">{p.team_leader && <EnlaceFicha id={p.team_leader.id}>{p.team_leader.codigo} {p.team_leader.nombre}</EnlaceFicha>}</Campo>
            <Campo etq="Edificio y piso">{p.edificio ? `${p.edificio}${p.piso ? ` · ${p.piso}` : ''}${p.ubicacion_por_inventario ? ' (según sus equipos)' : ''}` : null}</Campo>
            <Campo etq="Registrado">{fmtFecha(p.created_at)}</Campo>
            {p.nota && <Campo etq="Nota">{p.nota}</Campo>}
          </div>
        ) : (
          <div className="fa-form">
            <label className="form-group"><span className="form-label">Nombre de uso</span><input className="form-input" value={f.nombre} onChange={set('nombre')} /></label>
            <label className="form-group"><span className="form-label">Nombre real (como en el documento)</span><input className="form-input" value={f.nombre_real} onChange={set('nombre_real')} /></label>
            <label className="form-group"><span className="form-label">Tipo de documento</span>
              <select className="form-input" value={f.doc_tipo} onChange={set('doc_tipo')}>
                <option value="">Sin documento</option>
                {cat.tiposDocumento.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </label>
            {!p.doc_enmascarado && (
              <label className="form-group"><span className="form-label">Número de documento</span>
                <input className="form-input" value={f.doc_numero} onChange={set('doc_numero')} onBlur={revisarDoc} />
              </label>
            )}
            {aviso && <Antecedente a={aviso} />}
            <label className="form-group full-width"><span className="form-label">Nombres internos (separados por coma)</span><input className="form-input" value={f.nombre_interno} onChange={set('nombre_interno')} /></label>
            <label className="form-group"><span className="form-label">Jerarquía</span>
              <select className="form-input" value={f.jerarquia} onChange={set('jerarquia')}>{cat.jerarquias.map(j => <option key={j.id} value={j.id}>{j.nombre}</option>)}</select>
            </label>
            <label className="form-group"><span className="form-label">Área</span>
              <select className="form-input" value={f.area} onChange={set('area')}>
                <option value="">Sin área</option>
                {conActual(cat.areas, f.area).map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}
              </select>
            </label>
            <label className="form-group"><span className="form-label">Mesa</span>
              {mesaNueva
                ? <input className="form-input" autoFocus value={f.equipo} placeholder="Nombre de la mesa nueva" onChange={set('equipo')} />
                : (
                  <select className="form-input" value={f.equipo} onChange={e => (e.target.value === '__nueva' ? (setMesaNueva(true), setF(x => ({ ...x, equipo: '' }))) : set('equipo')(e))}>
                    <option value="">Sin mesa</option>
                    {conActual(cat.mesas, f.equipo).map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                    <option value="__nueva">+ Mesa nueva…</option>
                  </select>
                )}
            </label>
            <label className="form-group"><span className="form-label">Team Leader</span>
              <select className="form-input" value={f.team_leader_id} onChange={set('team_leader_id')}>
                <option value="">Sin Team Leader</option>
                {p.team_leader && !cat.lideres.some(l => l.id === p.team_leader.id) && <option value={p.team_leader.id}>{p.team_leader.codigo} {p.team_leader.nombre}</option>}
                {cat.lideres.filter(l => l.id !== p.id).map(l => <option key={l.id} value={l.id}>{l.codigo} {l.nombre} ({l.jerarquia})</option>)}
              </select>
            </label>
            {p.ubicacion_por_inventario ? (
              <p className="fa-ayuda full-width">El edificio y el piso salen de sus equipos en el Inventario (se cambian en Agentes / Inventario).</p>
            ) : (
              <>
                <label className="form-group"><span className="form-label">Edificio</span>
                  <select className="form-input" value={f.oficina_id} onChange={e => setF(x => ({ ...x, oficina_id: e.target.value, piso: '' }))}>
                    <option value="">Sin edificio</option>
                    {cat.oficinas.filter(o => o.propia || o.id === p.oficina_id).map(o => <option key={o.id} value={o.id}>{o.edificio || o.nombre}</option>)}
                  </select>
                </label>
                <label className="form-group"><span className="form-label">Piso</span>
                  <select className="form-input" value={f.piso} onChange={set('piso')}>
                    <option value="">Sin piso</option>
                    {pisos.map(x => <option key={x} value={x}>{x}</option>)}
                  </select>
                </label>
              </>
            )}
            <label className="form-group full-width"><span className="form-label">Nota</span><textarea className="form-input" rows={2} value={f.nota} onChange={set('nota')} /></label>
            <div className="fa-form-acciones full-width">
              <button className="btn btn-ghost btn-sm" onClick={() => { setEditando(false); setAviso(null); setMesaNueva(false); }}>Cancelar</button>
              <button className="btn btn-primary btn-sm" onClick={enviar}><Save size={13} /> Guardar</button>
            </div>
          </div>
        )}
      </section>

      <div className="fa-col">
        <Documentos ctx={ctx} />
        {d.equipoACargo.length > 0 && (
          <section className="card fa-seccion">
            <h3><Users size={15} /> A su cargo ({d.equipoACargo.length})</h3>
            <ul className="fa-lista">
              {d.equipoACargo.map(x => (
                <li key={x.id}><EnlaceFicha id={x.id}>{x.codigo} {x.nombre}</EnlaceFicha> <small>{x.jerarquia}</small> <EstadoAgente estado={x.estado} /></li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

// ── Documento de identidad (foto/escaneo cifrado) ────────────────────────────
function Documentos({ ctx }) {
  const { d, p, cat, guardar, permisos, showToast } = ctx;
  const [lado, setLado] = useState('frente');
  const [subiendo, setSubiendo] = useState(false);
  const [viendo, setViendo] = useState(null); // { url, mime, lado }
  useEffect(() => () => { if (viendo) URL.revokeObjectURL(viendo.url); }, [viendo]);

  const subir = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_DOC) { showToast?.('El archivo pesa más de 5 MB', 'error'); return; }
    if (!/\.(jpe?g|png|pdf)$/i.test(file.name)) { showToast?.('Solo JPG, PNG o PDF', 'error'); return; }
    const lector = new FileReader();
    lector.onload = async () => {
      setSubiendo(true);
      await guardar(subirDocumentoFicha(p.id, { lado, nombre: file.name, base64: String(lector.result).split(',')[1] }), 'Documento guardado (cifrado)');
      setSubiendo(false);
    };
    lector.readAsDataURL(file);
  };
  const ver = async (doc) => {
    try {
      const blob = await verDocumentoFicha(p.id, doc.id);
      setViendo({ url: URL.createObjectURL(blob), mime: doc.mime, lado: nombreDe(cat.ladosDocumento, doc.lado) });
    } catch (e) { showToast?.(errorDe(e, 'No se pudo abrir el documento'), 'error'); }
  };

  return (
    <section className="card fa-seccion">
      <h3><IdCard size={15} /> Documento de identidad</h3>
      {!permisos.documento ? (
        <p className="fa-ayuda">{d.documentosCantidad ? `Tiene ${d.documentosCantidad} ${d.documentosCantidad === 1 ? 'archivo cargado' : 'archivos cargados'}. ` : 'Sin archivos cargados. '}
          Solo administradores y el IT de su edificio pueden verlos.</p>
      ) : (
        <>
          {d.documentos.length === 0 ? <p className="fa-ayuda">Todavía no se cargó la foto o el escaneo del documento.</p> : (
            <ul className="fa-lista">
              {d.documentos.map(doc => (
                <li key={doc.id}>
                  <b>{nombreDe(cat.ladosDocumento, doc.lado)}</b>
                  <small>{Math.round(doc.tamano / 1024)} KB · {doc.subido_por} · {fmtFecha(doc.subido_en)}</small>
                  <button className="btn btn-ghost btn-sm" onClick={() => ver(doc)}><Eye size={13} /> Ver</button>
                  {permisos.admin && <button className="btn btn-ghost btn-sm" title="Quitar" onClick={() => window.confirm('¿Quitar este documento? No se puede deshacer.') && guardar(borrarDocumentoFicha(p.id, doc.id), 'Documento quitado')}><Trash2 size={13} /></button>}
                </li>
              ))}
            </ul>
          )}
          <div className="fa-subir">
            <select className="form-input" value={lado} onChange={e => setLado(e.target.value)} aria-label="Parte del documento">
              {cat.ladosDocumento.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
            </select>
            <label className={`btn btn-secondary btn-sm ${subiendo ? 'disabled' : ''}`}>
              <Upload size={13} /> {subiendo ? 'Subiendo…' : 'Subir JPG, PNG o PDF (máx. 5 MB)'}
              <input type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" hidden disabled={subiendo} onChange={subir} />
            </label>
          </div>
          <p className="fa-ayuda">Se guarda cifrado. Cada vez que alguien lo ve queda en la línea de tiempo.</p>
        </>
      )}
      {viendo && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setViendo(null)}>
          <div className="modal-box fa-visor">
            <div className="modal-header"><h2>Documento · {viendo.lado}</h2><button className="modal-close" onClick={() => setViendo(null)} aria-label="Cerrar"><X size={16} /></button></div>
            <div className="modal-body">
              {viendo.mime === 'application/pdf'
                ? <iframe title="Documento" src={viendo.url} className="fa-visor-pdf" />
                : <img src={viendo.url} alt={`Documento (${viendo.lado})`} className="fa-visor-img" />}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ── Línea de tiempo ──────────────────────────────────────────────────────────
function LineaTiempo({ ctx }) {
  const { d, p, cat, guardar, permisos } = ctx;
  const [fuentes, setFuentes] = useState(() => new Set(cat.fuentesLinea.map(f => f.id)));
  const [tipo, setTipo] = useState('');
  const [nueva, setNueva] = useState({ tipo: '', fecha: hoyInput(), nota: '' });
  const tiposPresentes = useMemo(() => [...new Set(d.linea.map(x => x.tipo))], [d.linea]);
  const nombreTipo = (t) => ({ registro: 'Registro / Correos', equipo: 'Equipos', ticket: 'Tickets' }[t] || nombreDe(cat.tiposEvento, t));
  const items = d.linea.filter(x => fuentes.has(x.fuente) && (!tipo || x.tipo === tipo));
  const alternar = (f) => setFuentes(s => { const n = new Set(s); if (n.has(f)) n.delete(f); else n.add(f); return n; });
  const agregar = async () => {
    if (await guardar(crearEventoFicha(p.id, nueva), 'Entrada agregada')) setNueva({ tipo: '', fecha: hoyInput(), nota: '' });
  };
  return (
    <section className="card fa-seccion">
      <div className="fa-sec-cab fa-filtros">
        <h3><History size={15} /> Línea de tiempo</h3>
        {cat.fuentesLinea.map(f => (
          <button key={f.id} className={`fa-filtro ${fuentes.has(f.id) ? 'activo' : ''}`} onClick={() => alternar(f.id)}>{f.nombre}</button>
        ))}
        <select className="form-input fa-filtro-tipo" value={tipo} onChange={e => setTipo(e.target.value)} aria-label="Tipo de evento">
          <option value="">Todos los tipos</option>
          {tiposPresentes.map(t => <option key={t} value={t}>{nombreTipo(t)}</option>)}
        </select>
      </div>
      {permisos.editar && (
        <div className="fa-nueva">
          <select className="form-input" value={nueva.tipo} onChange={e => setNueva(x => ({ ...x, tipo: e.target.value }))} aria-label="Tipo de entrada">
            <option value="">Agregar entrada…</option>
            {cat.tiposEvento.filter(t => t.manual).map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
          </select>
          <input type="date" className="form-input" value={nueva.fecha} max={hoyInput()} onChange={e => setNueva(x => ({ ...x, fecha: e.target.value }))} aria-label="Fecha" />
          <input className="form-input fa-nueva-nota" placeholder="Detalle" value={nueva.nota} onChange={e => setNueva(x => ({ ...x, nota: e.target.value }))} />
          <button className="btn btn-secondary btn-sm" disabled={!nueva.tipo || !nueva.nota.trim()} onClick={agregar}><Plus size={13} /> Agregar</button>
        </div>
      )}
      {items.length === 0 ? <p className="fa-ayuda">Nada para mostrar con estos filtros.</p> : (
        <ol className="fa-linea">
          {items.map(x => (
            <li key={x.key} className={`fa-ev fa-ev-${x.fuente}`}>
              <time>{fmtFechaHora(x.cuando)}</time>
              <div>
                <b>{x.titulo}</b>
                {(x.ant || x.nuevo) && <span className="fa-ev-cambio">{x.ant && <s>{x.ant}</s>}{x.ant && x.nuevo && ' → '}{x.nuevo}</span>}
                {x.nota && <p>{x.nota}</p>}
                <small>{x.usuario || 'Sistema'} · {nombreDe(cat.fuentesLinea, x.fuente)}</small>
              </div>
              {x.manual && permisos.admin && (
                <button className="btn btn-ghost btn-sm" title="Borrar entrada" onClick={() => window.confirm('¿Borrar esta entrada?') && guardar(borrarEventoFicha(p.id, x.id), 'Entrada borrada')}><Trash2 size={13} /></button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ── Pertenencia a oficinas ───────────────────────────────────────────────────
function Oficinas({ ctx }) {
  const { d, p, cat, guardar, permisos } = ctx;
  const vacio = { oficina_id: '', desde: hoyInput(), hasta: '', jerarquia: p.jerarquia, nota: '' };
  const [form, setForm] = useState(null); // { id?, ...campos }
  const set = (k) => (e) => setForm(x => ({ ...x, [k]: e.target.value }));
  const enviar = async () => {
    const { id, ...datos } = form;
    if (await guardar(id ? editarPertenencia(p.id, id, datos) : crearPertenencia(p.id, datos), 'Pertenencia guardada')) setForm(null);
  };
  return (
    <section className="card fa-seccion">
      <div className="fa-sec-cab">
        <h3><Building2 size={15} /> Pertenencia a oficinas</h3>
        {permisos.editar && !form && <button className="btn btn-ghost btn-sm" onClick={() => setForm(vacio)}><Plus size={13} /> Agregar</button>}
      </div>
      <p className="fa-ayuda">Ubicación actual: <b>{p.edificio || p.oficina || 'Sin edificio'}{p.piso ? ` · ${p.piso}` : ''}</b>. Abajo, el historial y las oficinas en las que está a la vez.</p>
      {form && (
        <div className="fa-form">
          <label className="form-group"><span className="form-label">Oficina</span>
            <select className="form-input" value={form.oficina_id} onChange={set('oficina_id')}>
              <option value="">Elegir…</option>
              {cat.oficinas.map(o => <option key={o.id} value={o.id}>{o.nombre}{o.edificio && o.edificio !== o.nombre ? ` (${o.edificio})` : ''}</option>)}
            </select>
          </label>
          <label className="form-group"><span className="form-label">Jerarquía allí</span>
            <select className="form-input" value={form.jerarquia} onChange={set('jerarquia')}>
              <option value="">—</option>{cat.jerarquias.map(j => <option key={j.id} value={j.id}>{j.nombre}</option>)}
            </select>
          </label>
          <label className="form-group"><span className="form-label">Desde</span><input type="date" className="form-input" value={form.desde} onChange={set('desde')} /></label>
          <label className="form-group"><span className="form-label">Hasta (vacío = vigente)</span><input type="date" className="form-input" value={form.hasta} onChange={set('hasta')} /></label>
          <label className="form-group full-width"><span className="form-label">Nota</span><input className="form-input" value={form.nota} onChange={set('nota')} /></label>
          <div className="fa-form-acciones full-width">
            <button className="btn btn-ghost btn-sm" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn btn-primary btn-sm" disabled={!form.oficina_id || !form.desde} onClick={enviar}><Save size={13} /> Guardar</button>
          </div>
        </div>
      )}
      {d.pertenencias.length === 0 ? <p className="fa-ayuda">Sin historial de oficinas todavía (se registra solo al cambiar de edificio).</p> : (
        <div className="table-wrapper">
          <table className="equip-table equip-table-compacta">
            <thead><tr><th>Oficina</th><th>Desde</th><th>Hasta</th><th>Jerarquía</th><th>Nota</th>{permisos.editar && <th />}</tr></thead>
            <tbody>
              {d.pertenencias.map(x => (
                <tr key={x.id}>
                  <td>{x.oficina || '—'}{x.edificio && x.edificio !== x.oficina ? ` (${x.edificio})` : ''}</td>
                  <td>{fmtFecha(x.desde)}</td>
                  <td>{x.hasta ? fmtFecha(x.hasta) : <span className="fa-chip fa-chip-ok">vigente</span>}</td>
                  <td>{x.jerarquia || '—'}</td>
                  <td>{x.nota}</td>
                  {permisos.editar && (
                    <td className="fa-acciones-fila">
                      <button className="btn btn-ghost btn-sm" title="Editar" onClick={() => setForm({ id: x.id, oficina_id: x.oficina_id ?? '', desde: aFechaInput(x.desde), hasta: aFechaInput(x.hasta), jerarquia: x.jerarquia, nota: x.nota })}><Pencil size={13} /></button>
                      {!x.hasta && <button className="btn btn-ghost btn-sm" onClick={() => guardar(editarPertenencia(p.id, x.id, { oficina_id: x.oficina_id, desde: aFechaInput(x.desde), hasta: hoyInput(), jerarquia: x.jerarquia, nota: x.nota }), 'Pertenencia cerrada')}>Cerrar hoy</button>}
                      {permisos.admin && <button className="btn btn-ghost btn-sm" title="Borrar" onClick={() => window.confirm('¿Borrar esta pertenencia?') && guardar(borrarPertenencia(p.id, x.id), 'Pertenencia borrada')}><Trash2 size={13} /></button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ── Perfiles en sistemas (CRM, VOISO, CROCO, Telegram) ───────────────────────
// Los campos salen de SISTEMAS / CAMPOS_PERFIL (los mismos del ticket de
// credenciales): Usuario, Contraseña y lo propio de cada sistema.
function Sistemas({ ctx }) {
  const { d, p, cat, guardar, permisos, showToast } = ctx;
  const [form, setForm] = useState(null);
  const set = (k) => (e) => setForm(x => ({ ...x, [k]: e.target.value }));
  const sistema = cat.sistemas.find(s => s.id === form?.sistema);
  const perfilForm = form?.id ? d.perfiles.find(x => x.id === form.id) : null;
  const defs = cat.camposPerfil || {};
  const bloqueado = ['candidato', 'no_tomado', 'baja'].includes(p.estado);
  const faltaUsuario = !!form && !form.usuario.trim() && (form.estado === 'activo' || !!form.clave?.trim());
  // Ver la contraseña: admin o el IT del edificio (los que pueden editar la ficha)
  const verClave = (x) => (permisos.editar && x?.tiene_clave ? () => verClavePerfil(p.id, x.id) : undefined);
  const enviar = async () => {
    const { id, ...datos } = limpiarPerfil(form);
    if (!datos.clave) delete datos.clave;
    if (await guardar(id ? editarPerfil(p.id, id, datos) : crearPerfil(p.id, datos), 'Perfil guardado')) setForm(null);
  };
  const vacio = { sistema: 'crm', usuario: '', clave: '', extension: '', marca: '', rol: '', estado: 'pedido', nota: '' };
  return (
    <section className="card fa-seccion">
      <div className="fa-sec-cab">
        <h3><KeyRound size={15} /> Perfiles en sistemas</h3>
        {permisos.editar && !form && !bloqueado && <button className="btn btn-ghost btn-sm" onClick={() => setForm(vacio)}><Plus size={13} /> Agregar</button>}
      </div>
      {bloqueado && <p className="fa-ayuda">{p.estado === 'baja' ? 'Está de baja: no se crean accesos nuevos; marca los existentes como Revocado.' : 'Todavía no fue tomado: los accesos se piden durante el ingreso.'}</p>}
      <p className="fa-ayuda"><Lock size={12} /> {AVISO_CLAVE}</p>
      {form && (
        <div className="fa-form">
          <label className="form-group"><span className="form-label">Sistema</span>
            <select className="form-input" value={form.sistema} disabled={!!form.id} onChange={set('sistema')}>
              {cat.sistemas.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          </label>
          {sistema && (
            <CamposPerfil key={`${form.id ?? 'nuevo'}-${form.sistema}`} sistema={sistema} defs={defs} valores={form}
              onCambiar={(c, v) => setForm(x => ({ ...x, [c]: v }))} marcas={cat.marcasCrm} roles={cat.rolesCrm}
              perfil={perfilForm} onVerClave={verClave(perfilForm)} showToast={showToast} />
          )}
          <label className="form-group"><span className="form-label">Estado</span>
            <select className="form-input" value={form.estado} onChange={set('estado')}>{cat.estadosPerfil.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>
          </label>
          <label className="form-group full-width"><span className="form-label">Nota (opcional)</span><input className="form-input" maxLength={500} value={form.nota} onChange={set('nota')} /></label>
          {faltaUsuario && <p className="form-error full-width">Escribe el usuario de {sistema?.nombre}: {form.estado === 'activo' ? 'un perfil activo' : 'una contraseña'} necesita usuario.</p>}
          <div className="fa-form-acciones full-width">
            <button className="btn btn-ghost btn-sm" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn btn-primary btn-sm" disabled={faltaUsuario} onClick={enviar}><Save size={13} /> Guardar</button>
          </div>
        </div>
      )}
      <div className="fa-sistemas">
        {cat.sistemas.map(s => {
          const lista = d.perfiles.filter(x => x.sistema === s.id);
          return (
            <div key={s.id} className="fa-sistema">
              <span className="fa-etq">{s.nombre}</span>
              {lista.length === 0 ? <small className="text-muted">Sin perfil</small> : lista.map(x => (
                <div key={x.id} className={`fa-perfil fa-perfil-${x.estado}`}>
                  <b>{x.usuario || '(sin usuario)'}</b>
                  <small>{[x.extension && `ext. ${x.extension}`, x.marca, x.rol && nombreDe(cat.rolesCrm, x.rol)].filter(Boolean).join(' · ')}</small>
                  <small>{nombreDe(cat.estadosPerfil, x.estado)} · pedido {fmtFecha(x.pedido_en)}{x.activo_en ? ` · activo ${fmtFecha(x.activo_en)}` : ''}{x.revocado_en ? ` · revocado ${fmtFecha(x.revocado_en)}` : ''}</small>
                  {x.tiene_clave && <ClaveGuardada fecha={x.clave_actualizada} onVer={verClave(x)} showToast={showToast} />}
                  {x.nota && <small>{x.nota}</small>}
                  {permisos.editar && (
                    <span className="fa-acciones-fila">
                      <select className="form-input fa-paso-sel" value={x.estado} aria-label="Estado del perfil" onChange={e => guardar(editarPerfil(p.id, x.id, { estado: e.target.value }), 'Perfil actualizado')}>
                        {cat.estadosPerfil.map(st => <option key={st.id} value={st.id}>{st.nombre}</option>)}
                      </select>
                      <button className="btn btn-ghost btn-sm" title="Editar" onClick={() => setForm({ id: x.id, sistema: x.sistema, usuario: x.usuario, clave: '', extension: x.extension, marca: x.marca, rol: x.rol, estado: x.estado, nota: x.nota })}><Pencil size={13} /></button>
                      {permisos.admin && <button className="btn btn-ghost btn-sm" title="Borrar" onClick={() => window.confirm('¿Borrar este perfil? Para quitar el acceso conviene marcarlo Revocado.') && guardar(borrarPerfil(p.id, x.id), 'Perfil borrado')}><Trash2 size={13} /></button>}
                    </span>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ── Equipos, correo y tickets (secciones de la ficha) ───────────────────────
function SeccionCorreo({ ctx }) {
  const { d, r, puedeCorreos, navigate, onPedirCorreo } = ctx;
  return (
    <section className="card fa-seccion">
      <div className="fa-sec-cab">
        <h3><Mail size={15} /> Correo ({d.correos.length})</h3>
        {puedeCorreos && r.correo === 'falta' && r.trabajando && <button className="btn btn-primary btn-sm" onClick={onPedirCorreo}><Plus size={13} /> Pedir correo</button>}
        {puedeCorreos && d.correos.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => navigate('/correos')}>Gestionar en Correos</button>}
      </div>
      {d.correos.length === 0 ? <p className="fa-ayuda">Sin correos.</p> : (
        <ul className="fa-lista">{d.correos.map(c => (
          <li key={c.id}><b>{c.direccion || 'Pedido sin dirección'}</b><small>{c.estado}{c.proveedor ? ` · ${c.proveedor}` : ''}{c.ultimo_acceso ? ` · último acceso ${c.ultimo_acceso}` : ''}</small></li>
        ))}</ul>
      )}
    </section>
  );
}
