import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Mail, Users, AtSign, Building2, AlertTriangle, Search, Plus, Upload, Download, History, FolderCog,
  Sparkles, Trash2, KeyRound, Eye, X, Network, Table2, Crown, UserCog, User, Link2, Globe, ShieldCheck,
  CircleDashed, Send, MailCheck, CheckCircle2, PauseCircle, Ban, Inbox,
  PlugZap, RefreshCw, Power, PowerOff, Copy, MessageCircle, Hash, CloudUpload, Cloud, WandSparkles, UserPlus, Layers, LayoutGrid,
  SlidersHorizontal, Route, ChevronRight, ChevronDown, ListChecks, Unlink, Laptop,
} from 'lucide-react';
import {
  getCorreos, crearPersonaCorreo, editarPersonaCorreo, borrarPersonaCorreo, crearCuentaCorreo,
  editarCuentaCorreo, borrarCuentaCorreo, guardarClaveCorreo, verClaveCorreo, crearCatalogoCorreo,
  editarCatalogoCorreo, borrarCatalogoCorreo, getHistorialCorreos, exportarCorreos, importarCorreos,
  guardarReglaCorreo, generarClaveCorreo, crearEnZohoCorreo, estadoZohoCorreo, guardarEquiposServicio,
  unirPersonasCorreo, crearZohoCuenta, editarZohoCuenta, borrarZohoCuenta, dominiosZohoCuenta, agruparDominiosSueltos, conectarZoho, probarZoho, sincronizarZoho, getSeguridadProcedimientos,
  enlazarResponsable, crearDesdeResponsable, ignorarResponsable, desenlazarResponsable, ubicarPersonasLote,
} from '../api';
import { Pagina, Migas, CabeceraFicha, TarjetasResumen, Pestanas } from './ui';
import EdificioIso from './EdificioIso';
import Edificio3D from './Edificio3D';
import './Agentes.css';
import './Correos.css';
import './SelectorAgente.css';
import { codigoAgente } from '../agente';
import CampoCatalogo from './CampoCatalogo';
import { sugerirCorreo, permitido, servicioSugerido } from '../correoReglas';
import EnlaceFicha from './EnlaceFicha';

// Estado de una cuenta de correo. Usa los colores de estado de la marca con
// su icono y su palabra, igual que los estados de equipo.
const ESTADO_CORREO = {
  'Pendiente':    { Icon: CircleDashed, token: 'sin',        desc: 'Pedido recibido, falta solicitarlo al proveedor' },
  'Solicitado':   { Icon: Send,         token: 'revision',   desc: 'Pedido al proveedor, aún no creado' },
  'Creado':       { Icon: MailCheck,    token: 'uso',        desc: 'Creado, la persona todavía no entra' },
  'Activo':       { Icon: CheckCircle2, token: 'disponible', desc: 'En uso' },
  'Suspendido':   { Icon: PauseCircle,  token: 'revision',   desc: 'Bloqueado temporalmente' },
  'Dado de baja': { Icon: Ban,          token: 'baja',       desc: 'Eliminado o desactivado' },
};
const ABIERTOS = ['Pendiente', 'Solicitado'];
const metaCorreo = (e) => ESTADO_CORREO[e] || ESTADO_CORREO.Pendiente;
const JER_ICON = { 'Head': Crown, 'Responsable de área': UserCog, 'Team Leader': Users, 'Agente': User };
const LIDERES = ['Head', 'Responsable de área'];
const SIN_OFICINA = { id: null, nombre: 'Sin edificio', pais: '', pisos: [], equipos: [] };
const ordenPiso = (a, b) => String(a || '~').localeCompare(String(b || '~'), 'es', { numeric: true });

const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const errorDe = (e, porDefecto) => e?.response?.data?.error || porDefecto;
// Un proyecto es su edificio más, si lo tiene, el nombre del proyecto (PY · Orbex Arg/Py).
const proyectoDe = (o, e) => ({ clave: `${o.id}|${slug(e.proyecto).trim()}`, nombre: e.proyecto ? `${o.nombre} · ${e.proyecto}` : o.nombre });
// Proyectos que usan cada dominio: id de servicio → [nombres]. Si son dos o más, el dominio está compartido.
function proyectosPorDominio(datos) {
  const out = new Map();
  for (const sv of datos.servicios) {
    const m = new Map();
    for (const o of datos.oficinas) for (const e of o.equipos) {
      if (sv.equipo_ids.includes(e.id)) { const pr = proyectoDe(o, e); m.set(pr.clave, pr.nombre); }
    }
    out.set(sv.id, [...m.values()]);
  }
  return out;
}
const etiquetaServicio = (s) => `${s.proveedor} · ${s.dominio}${s.pais ? ` (${s.pais})` : ''}`;

function OpcionesServicio({ datos, jerarquia }) {
  const paises = [...new Set(datos.servicios.map(s => s.pais || 'Sin país'))];
  return paises.map(pais => (
    <optgroup key={pais} label={pais}>
      {datos.servicios.filter(s => (s.pais || 'Sin país') === pais).map(s => (
        <option key={s.id} value={s.id}>
          {etiquetaServicio(s)}{jerarquia && !permitido(datos.reglas, jerarquia, s.proveedor) ? ' — no corresponde' : ''}
        </option>
      ))}
    </optgroup>
  ));
}

const etiquetaOficina = (o) => `${o.pais ? `${o.pais} · ` : ''}${o.nombre}`;

export default function Correos({ showToast }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const revisorPedido = new URLSearchParams(window.location.search).get('revisor');
  const [vista, setVista] = useState(revisorPedido ? 'revisor' : 'mapa'); // 'mapa' | 'revisor' | 'clasificacion' | 'tabla' | 'jerarquia' | 'ajustes'
  // Tema de trabajo (pestañas de arriba): null | 'pedidos' | 'bajas' | 'activas'
  const [tema, setTema] = useState(null);
  const [atencion, setAtencion] = useState(''); // '' | 'sin' | 'falta' | 'revisar'
  const [masFiltros, setMasFiltros] = useState(false);
  const [revAbierta, setRevAbierta] = useState(revisorPedido || null);
  // Si se llegó desde una alerta (?revisor=...), bajar hasta esa sección
  useEffect(() => {
    if (!revisorPedido || !datos) return;
    const t = setTimeout(() => document.getElementById(`rv-${revisorPedido}`)?.scrollIntoView({ block: 'start' }), 900);
    return () => clearTimeout(t);
  }, [revisorPedido, datos]);
  const [distintas, setDistintas] = useState(leerDistintas);
  const [procesos, setProcesos] = useState([]);
  const navigate = useNavigate();
  const [panel, setPanel] = useState(null);    // 'catalogos' | 'persona' | 'importar' | {historial: persona|null}
  const [avisoAbierto, setAvisoAbierto] = useState(false);
  const [avisoAgentesAbierto, setAvisoAgentesAbierto] = useState(false);
  const [f, setF] = useState({ q: '', pais: '', oficina: '', piso: '', area: '', jerarquia: '', proveedor: '', estado: '', pendientes: false, fueraDeRegla: false });

  const toast = (m, t) => showToast?.(m, t);
  const cargar = () => getCorreos().then(d => {
    setDatos(d);
    setError('');
    const n = d.alertasAgentes?.realineados?.length || 0;
    if (n > 0) toast(`Se corrigió el edificio/piso de ${n} ${n === 1 ? 'persona' : 'personas'} para que coincida con Agentes`);
  }).catch(e => setError(e?.response?.status === 403 ? (e.response.data?.error || 'No tienes acceso a Correos.') + '.' : 'No se pudieron cargar los correos.'));
  // Solo al abrir: después recarga quien guarda (guardar → cargar). `cargar` usa
  // el aviso del padre, que cambia en cada render; incluirlo recargaría sin fin.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(); getSeguridadProcedimientos().then(setProcesos).catch(() => {}); }, []);

  const guardar = async (promesa, ok) => {
    try { await promesa; await cargar(); if (ok) toast(ok); }
    catch (e) { toast(errorDe(e, 'No se pudo guardar'), 'error'); await cargar(); }
  };

  const personas = useMemo(() => datos?.personas || [], [datos]);
  const servicioPorId = useMemo(() => new Map((datos?.servicios || []).map(s => [s.id, s])), [datos]);
  const oficinaPorId = useMemo(() => new Map((datos?.oficinas || []).map(o => [o.id, o])), [datos]);
  const oficinaDe = (p) => oficinaPorId.get(p.oficina_id) || SIN_OFICINA;
  const fueraDeRegla = (p, c) => {
    const s = servicioPorId.get(c.servicio_id);
    return !!s && !permitido(datos?.reglas, p.jerarquia, s.proveedor);
  };

  const visibles = personas.filter(p => {
    const q = slug(f.q.trim());
    const of = oficinaDe(p);
    if (q && !slug(p.nombre).includes(q) && !p.cuentas.some(c => (c.direccion || '').includes(q))) return false;
    if (f.pais && of.pais !== f.pais && !p.cuentas.some(c => servicioPorId.get(c.servicio_id)?.pais === f.pais)) return false;
    if (f.oficina && String(p.oficina_id ?? '') !== f.oficina) return false;
    if (f.piso && p.piso !== f.piso) return false;
    if (f.area && (p.area || 'Sin área') !== f.area) return false;
    if (f.jerarquia && p.jerarquia !== f.jerarquia) return false;
    if (f.proveedor && !p.cuentas.some(c => servicioPorId.get(c.servicio_id)?.proveedor === f.proveedor)) return false;
    if (f.estado && !p.cuentas.some(c => c.estado === f.estado)) return false;
    if (f.pendientes && !(p.cuentas.length === 0 || !p.oficina_id || p.cuentas.some(c => !c.direccion || !c.servicio_id))) return false;
    if (f.fueraDeRegla && !p.cuentas.some(c => fueraDeRegla(p, c))) return false;
    if ((atencion === 'sin' || atencion === 'falta') && estadoPersona(p, { fueraDeRegla }) !== atencion) return false;
    if (tema && !temaDe(p, tema)) return false;
    return true;
  });

  // Oficina → (área · equipo) → personas, líderes primero
  const oficinas = useMemo(() => {
    const rango = (j) => Math.max(0, (datos?.jerarquias || []).indexOf(j));
    const m = new Map();
    [...visibles].sort((a, b) => a.orden - b.orden).forEach(p => {
      const of = oficinaPorId.get(p.oficina_id) || SIN_OFICINA;
      const ko = of.id ?? 'sin';
      if (!m.has(ko)) m.set(ko, { oficina: of, grupos: new Map() });
      const kg = `${p.piso}|${p.area || 'Sin área'}|${p.equipo || ''}`;
      const gs = m.get(ko).grupos;
      if (!gs.has(kg)) gs.set(kg, { piso: p.piso || '', area: p.area || 'Sin área', equipo: p.equipo, personas: [] });
      gs.get(kg).personas.push(p);
    });
    return [...m.values()]
      .sort((a, b) => (a.oficina.id == null) - (b.oficina.id == null) || etiquetaOficina(a.oficina).localeCompare(etiquetaOficina(b.oficina), 'es'))
      .map(o => ({ ...o, grupos: [...o.grupos.values()]
        .sort((a, b) => ordenPiso(a.piso, b.piso))
        .map(g => ({ ...g, personas: g.personas.sort((a, b) => rango(a.jerarquia) - rango(b.jerarquia) || a.orden - b.orden) })) }));
  }, [visibles, datos, oficinaPorId]);

  if (error) return (
    <div className="table-empty">
      <p>{error}</p>
      {!error.includes('acceso') && !error.includes('gerente') && <button className="btn btn-primary btn-sm" onClick={cargar}>Reintentar</button>}
    </div>
  );
  if (!datos) return <Pagina><div className="skeleton-bar" style={{ height: 320, borderRadius: 'var(--r-lg)' }} /></Pagina>;

  // Modo (lo decide el servidor): gerente = todo; gestor = todos los edificios
  // sin dominios, cuentas admin, reglas, importar, unir ni borrar; it = IT de
  // un edificio, solo su edificio y sin Ajustes.
  const limitado = datos.limitado || null;
  const modo = datos.modo || (limitado ? 'it' : 'gerente');
  const esGerente = modo === 'gerente';
  const cuentas = personas.flatMap(p => p.cuentas.map(c => ({ ...c, p })));
  const paises = [...new Set([...datos.oficinas.map(o => o.pais), ...datos.servicios.map(s => s.pais)].filter(Boolean))].sort();
  const areas = [...new Set(personas.map(p => p.area || 'Sin área'))];
  const grupoKey = (p) => `${p.oficina_id}|${p.area}|${p.equipo}`;
  const mesasSinTL = new Set(personas.filter(p => p.equipo && p.jerarquia === 'Agente').map(grupoKey)
    .filter(k => !personas.some(p => grupoKey(p) === k && p.jerarquia === 'Team Leader')));
  const porProveedor = (prov) => cuentas.filter(c => servicioPorId.get(c.servicio_id)?.proveedor === prov && c.estado !== 'Dado de baja').length;

  const usoDominio = proyectosPorDominio(datos);
  const compartidos = datos.servicios.filter(sv => usoDominio.get(sv.id).length > 1);
  // Incongruencias con Agentes (Inventario): gente con equipo pero sin correo,
  // y al revés, agentes sin ningún equipo con ese nombre en Inventario.
  const agentesSinCorreo = datos.alertasAgentes?.sinCorreo || [];
  const sinEquipoInventario = personas.filter(p => p.jerarquia === 'Agente' && !p.agente);
  const incongruenciasAgentes = agentesSinCorreo.length + sinEquipoInventario.length;
  const stats = [
    { n: personas.length, label: 'Personas', Icon: Users },
    { n: datos.oficinas.length, label: 'Edificios', Icon: Building2 },
    { n: cuentas.filter(c => ABIERTOS.includes(c.estado)).length, label: 'Pedidos abiertos', Icon: Inbox, alerta: true, accion: () => setF({ ...f, estado: 'Pendiente' }) },
    { n: porProveedor('Google Workspace'), label: 'Google Workspace', Icon: Mail },
    { n: porProveedor('Zoho'), label: 'Zoho', Icon: Mail },
    { n: personas.filter(p => !p.oficina_id).length, label: 'Sin edificio', Icon: Building2, alerta: true },
    { n: cuentas.filter(c => fueraDeRegla(c.p, c)).length, label: 'Fuera de regla', Icon: ShieldCheck, alerta: true, accion: () => setF({ ...f, fueraDeRegla: true }) },
    { n: mesasSinTL.size, label: 'Mesas sin TL', Icon: Users, alerta: true },
    { n: compartidos.length, label: 'Dominios compartidos', Icon: Link2, alerta: true,
      accion: compartidos.length ? () => elegirAtencion('revisar') : undefined },
    { n: incongruenciasAgentes, label: 'No coincide con Agentes', Icon: AlertTriangle, alerta: true,
      accion: incongruenciasAgentes ? () => elegirAtencion('revisar') : undefined },
    ...(limitado ? [] : [{ n: datos.libres.length, label: 'Buzones libres', Icon: Mail }]),
    ...(esGerente ? [{ n: datos.zoho.cuentas.filter(z => z.conectada).length, label: 'Cuentas Zoho conectadas', Icon: Cloud, accion: () => setPanel('zoho') }] : []),
  ];
  // Los buzones libres respetan los filtros que aplican a un correo
  const libres = datos.libres.filter(c => {
    const sv = servicioPorId.get(c.servicio_id);
    const q = slug(f.q.trim());
    if (q && !(c.direccion || '').includes(q) && !slug(c.notas).includes(q)) return false;
    if (f.proveedor && sv?.proveedor !== f.proveedor) return false;
    if (f.estado && c.estado !== f.estado) return false;
    if (f.pais && sv?.pais !== f.pais) return false;
    return !f.oficina && !f.area && !f.jerarquia && !f.pendientes && !f.fueraDeRegla;
  });

  const ctx = { datos, limitado, modo, esGerente, abrirPanel: setPanel, servicioPorId, oficinaPorId, guardar, toast, fueraDeRegla, usoDominio, procesos,
    abrirHistorial: (p) => setPanel({ historial: p }),
    abrirProceso: (pr) => navigate('/gobernanza/procesos', { state: { proc: pr.id } }) };

  // Tres tarjetas de atención en vez de doce números: tocar una muestra solo eso
  const nEstado = (e) => personas.filter(p => estadoPersona(p, { fueraDeRegla }) === e).length;
  const revision = calcularRevision(datos, distintas);
  const seccionesRevisor = SECCIONES_REVISOR.filter(s => esGerente || !s.soloGerente);
  const totalRevision = seccionesRevisor.reduce((n, sec) => n + revision[sec.key].length, 0);
  const pestanaCorreos = vista === 'revisor' ? 'incongruencias' : vista === 'ajustes' ? 'dominios' : tema || 'todo';
  const tarjetas = [
    { key: 'sinEnlazar', n: revision.sinEnlazar.length, label: 'Inventario sin persona', detalle: 'Responsables sin enlazar', tono: 'rojo', revisor: true },
    { key: 'sinClave', n: revision.sinClave.length, label: 'Sin contraseña', detalle: 'Buzones sin clave guardada', tono: 'ambar', revisor: true },
    ...(esGerente ? [{ key: 'duplicados', n: revision.duplicados.length, label: 'Posibles duplicados', detalle: 'Mismo nombre o mismo usuario', tono: 'rojo', revisor: true },
    { key: 'dominiosSinAdmin', n: revision.dominiosSinAdmin.length, label: 'Dominios sin admin', detalle: 'Sin cuenta Zoho o Google', tono: 'ambar', revisor: true },
    { key: 'estructuraAdmin', n: revision.estructuraAdmin.length, label: 'Estructura de admins', detalle: 'Falta o sobra una cuenta admin', tono: 'ambar', revisor: true }] : []),
    { key: 'sin', n: nEstado('sin') + agentesSinCorreo.length, label: 'Sin correo', detalle: agentesSinCorreo.length ? `${agentesSinCorreo.length} vienen de Agentes` : 'Personas sin ningún pedido', tono: 'neutro' },
  ];
  const conFiltros = vista !== 'revisor' && vista !== 'ajustes';
  const abrirRevisor = (key) => { setAtencion(''); setVista('revisor'); setRevAbierta(key); };
  const marcarDistintas = (clave) => {
    const nuevo = new Set(distintas); nuevo.add(clave);
    localStorage.setItem(DISTINTAS_KEY, JSON.stringify([...nuevo]));
    setDistintas(nuevo);
    toast('Marcadas como personas distintas');
  };
  const elegirAtencion = (k) => {
    const nuevo = atencion === k ? '' : k;
    setAtencion(nuevo);
    setAvisoAbierto(nuevo === 'revisar');
    setAvisoAgentesAbierto(nuevo === 'revisar' || nuevo === 'sin');
  };
  const filtrosActivos = Object.entries(f).filter(([k, v]) => k !== 'q' && v).length;
  const descargarExcel = async () => {
    try {
      const blob = await exportarCorreos();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `correos_${new Date().toISOString().slice(0, 10)}.xlsx`; a.click();
      URL.revokeObjectURL(url);
      toast('Excel exportado');
    } catch { toast('No se pudo exportar', 'error'); }
  };

  return (
    <Pagina>
      <Migas items={[{ label: 'Correos', icono: <Mail size={13} /> }]} />
      <CabeceraFicha
        icono={Mail}
        titulo="Correos"
        chips={limitado
          ? <span className="correos-exclusivo"><Building2 size={12} /> Solo {limitado.edificio}</span>
          : esGerente
            ? <span className="correos-exclusivo"><ShieldCheck size={12} /> Gerente de correos</span>
            : <span className="correos-exclusivo"><UserCog size={12} /> Gestor de correos · todos los edificios</span>}
        subtitulo="Edificio → piso → persona."
        acciones={<>
          <label className="correos-buscar correos-buscar-top">
            <Search size={15} />
            <input className="form-input" type="search" placeholder="Buscar persona o correo" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Buscar" />
          </label>
          <button className="btn btn-primary btn-sm" onClick={() => setPanel('persona')}><Plus size={14} /> Nuevo pedido</button>
        </>}
      />

      {/* Lo que se hace en Correos, en pestañas: crear lo pedido en las altas,
          suspender lo de las bajas, revisar lo activo, corregir y los dominios */}
      <Pestanas etiqueta="Trabajo en Correos" valor={pestanaCorreos}
        onCambio={(k) => {
          if (k === 'incongruencias') { setTema(null); setVista('revisor'); }
          else if (k === 'dominios') { setTema(null); setVista('ajustes'); }
          else if (k === 'todo') { setTema(null); setVista('mapa'); }
          else { setTema(k); setVista('tabla'); }
        }}
        items={[
          ['todo', 'Todo (mapa)'],
          ['pedidos', 'Pedidos (altas)', personas.filter(p => temaDe(p, 'pedidos')).length],
          ['bajas', 'Por suspender (bajas)', personas.filter(p => temaDe(p, 'bajas')).length],
          ['activas', 'Cuentas activas', 0],
          ['incongruencias', 'Incongruencias', totalRevision],
          ...(!limitado && (esGerente || modo === 'observador') ? [['dominios', 'Dominios', 0]] : []),
        ]} />

      <div className="correos-barra">
        <div className="correos-vistas" role="tablist" aria-label="Vista">
          <button role="tab" aria-selected={vista === 'mapa'} className={vista === 'mapa' ? 'activo' : ''} onClick={() => setVista('mapa')}><Building2 size={14} /> Mapa 3D</button>
          <button role="tab" aria-selected={vista === 'revisor'} className={vista === 'revisor' ? 'activo' : ''} onClick={() => setVista('revisor')}><ListChecks size={14} /> Revisor{totalRevision > 0 && <span className="correos-tab-n">{totalRevision}</span>}</button>
          <button role="tab" aria-selected={vista === 'clasificacion'} className={vista === 'clasificacion' ? 'activo' : ''} onClick={() => setVista('clasificacion')}><LayoutGrid size={14} /> Clasificación</button>
          <button role="tab" aria-selected={vista === 'tabla'} className={vista === 'tabla' ? 'activo' : ''} onClick={() => setVista('tabla')}><Table2 size={14} /> Tabla</button>
          <button role="tab" aria-selected={vista === 'jerarquia'} className={vista === 'jerarquia' ? 'activo' : ''} onClick={() => setVista('jerarquia')}><Network size={14} /> Jerarquía</button>
          {!limitado && <button role="tab" aria-selected={vista === 'ajustes'} className={vista === 'ajustes' ? 'activo' : ''} onClick={() => setVista('ajustes')}><FolderCog size={14} /> Ajustes</button>}
        </div>
        {vista === 'mapa' && !atencion && totalRevision > 0 && (
          <button className="correos-pendientes" onClick={() => setVista('revisor')}>
            <AlertTriangle size={13} /> {totalRevision} por revisar <ChevronRight size={13} />
          </button>
        )}
        {atencion && (
          <button className="correos-filtro-activo" onClick={() => elegirAtencion(atencion)}>
            Mostrando: {tarjetas.find(t => t.key === atencion).label} <X size={12} />
          </button>
        )}
        {conFiltros && (
          <button className={`btn btn-ghost btn-sm correos-mas-filtros ${masFiltros ? 'activo' : ''}`} aria-expanded={masFiltros} onClick={() => setMasFiltros(m => !m)}>
            <SlidersHorizontal size={14} /> Filtros{filtrosActivos > 0 && ` (${filtrosActivos})`}
          </button>
        )}
      </div>

      {(vista === 'revisor' || atencion) && (
      <section className="correos-atencion" aria-label="Necesita atención">
        <TarjetasResumen items={tarjetas.map(t => ({
          key: t.key, etiqueta: t.label, valor: t.n, detalle: t.n === 0 ? 'Todo en orden' : t.detalle,
          tono: t.n === 0 ? 'ok' : t.tono,
          activa: t.revisor ? vista === 'revisor' && revAbierta === t.key : atencion === t.key,
          onClick: () => (t.revisor ? abrirRevisor(t.key) : elegirAtencion(t.key)),
        }))} />
      </section>
      )}

      {atencion === 'revisar' && compartidos.length > 0 && (
        <details id="correos-compartidos" className="correos-compartidos card" open={avisoAbierto} onToggle={e => setAvisoAbierto(e.currentTarget.open)}>
          <summary>
            <AlertTriangle size={15} />
            <b>{compartidos.length === 1 ? '1 dominio se usa' : `${compartidos.length} dominios se usan`} en más de un proyecto</b>
            <span>Revisa que sea a propósito: los correos de esos dominios no identifican a un solo proyecto.</span>
          </summary>
          <ul>
            {compartidos.map(sv => (
              <li key={sv.id}>
                <span className="mono">{sv.dominio}</span>
                <span className="correos-compartidos-proy">{usoDominio.get(sv.id).map(n => <span key={n} className="chip-grupo">{n}</span>)}</span>
                <small>{sv.uso} correos</small>
              </li>
            ))}
          </ul>
        </details>
      )}

      {(atencion === 'revisar' || atencion === 'sin') && incongruenciasAgentes > 0 && (
        <details id="correos-agentes" className="correos-compartidos card" open={avisoAgentesAbierto} onToggle={e => setAvisoAgentesAbierto(e.currentTarget.open)}>
          <summary>
            <AlertTriangle size={15} />
            <b>{incongruenciasAgentes === 1 ? '1 incongruencia' : `${incongruenciasAgentes} incongruencias`} entre Agentes y Correos</b>
            <span>El edificio y piso de quien coincide por nombre ya se corrige solo; esto es lo que no se pudo resolver.</span>
          </summary>
          {agentesSinCorreo.length > 0 && (
            <>
              <p className="correos-agentes-subtitulo">Tienen equipo asignado en Inventario pero ninguna cuenta de correo:</p>
              <ul>
                {agentesSinCorreo.map(a => (
                  <li key={a.nombre}>
                    <span>{a.nombre}</span>
                    <span className="correos-compartidos-proy"><span className="chip-grupo">{a.edificio}{a.piso && ` · ${a.piso}`}</span></span>
                    <small>{a.equipos} {a.equipos === 1 ? 'equipo' : 'equipos'}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
          {sinEquipoInventario.length > 0 && (
            <>
              <p className="correos-agentes-subtitulo">Son "Agente" en Correos pero ningún equipo en Inventario tiene ese nombre como responsable (puede ser un nombre distinto o que todavía no se le asigne equipo):</p>
              <ul>
                {sinEquipoInventario.map(p => (
                  <li key={p.id}>
                    <span>{p.nombre}</span>
                    <span className="correos-compartidos-proy"><span className="chip-grupo">{oficinaDe(p).nombre}{p.piso && ` · ${p.piso}`}</span></span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </details>
      )}

      {conFiltros && masFiltros && (
        <div className="correos-filtros card">
          <select className="form-input" value={f.pais} onChange={e => setF({ ...f, pais: e.target.value, oficina: '' })} aria-label="País">
            <option value="">Todos los países</option>{paises.map(a => <option key={a}>{a}</option>)}
          </select>
          <select className="form-input" value={f.oficina} onChange={e => setF({ ...f, oficina: e.target.value, piso: '' })} aria-label="Edificio">
            <option value="">Todos los edificios</option>
            {datos.oficinas.filter(o => !f.pais || o.pais === f.pais).map(o => <option key={o.id} value={o.id}>{etiquetaOficina(o)}</option>)}
          </select>
          <select className="form-input" value={f.piso} onChange={e => setF({ ...f, piso: e.target.value })} aria-label="Piso">
            <option value="">Todos los pisos</option>
            {[...new Set((f.oficina ? datos.oficinas.filter(o => String(o.id) === f.oficina) : datos.oficinas).flatMap(o => o.pisos))].sort(ordenPiso).map(x => <option key={x}>{x}</option>)}
          </select>
          <select className="form-input" value={f.area} onChange={e => setF({ ...f, area: e.target.value })} aria-label="Área">
            <option value="">Todas las áreas</option>{areas.map(a => <option key={a}>{a}</option>)}
          </select>
          <select className="form-input" value={f.jerarquia} onChange={e => setF({ ...f, jerarquia: e.target.value })} aria-label="Jerarquía">
            <option value="">Toda jerarquía</option>{datos.jerarquias.map(a => <option key={a}>{a}</option>)}
          </select>
          <select className="form-input" value={f.proveedor} onChange={e => setF({ ...f, proveedor: e.target.value })} aria-label="Proveedor">
            <option value="">Todo proveedor</option>{datos.proveedores.map(a => <option key={a}>{a}</option>)}
          </select>
          <select className="form-input" value={f.estado} onChange={e => setF({ ...f, estado: e.target.value })} aria-label="Estado del correo">
            <option value="">Todo estado</option>{datos.estados.map(a => <option key={a}>{a}</option>)}
          </select>
          <label className="correos-check"><input type="checkbox" checked={f.pendientes} onChange={e => setF({ ...f, pendientes: e.target.checked })} /> Con datos pendientes</label>
          <label className="correos-check"><input type="checkbox" checked={f.fueraDeRegla} onChange={e => setF({ ...f, fueraDeRegla: e.target.checked })} /> Fuera de regla</label>
          {filtrosActivos > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={() => setF({ q: f.q, pais: '', oficina: '', piso: '', area: '', jerarquia: '', proveedor: '', estado: '', pendientes: false, fueraDeRegla: false })}>Limpiar filtros</button>
          )}
      <TarjetasResumen items={stats.map(s => ({
        key: s.label, icono: s.Icon, etiqueta: s.label, valor: s.n,
        tono: s.alerta && s.n > 0 ? 'ambar' : 'neutro',
        onClick: s.accion, title: s.accion ? 'Filtrar' : undefined,
      }))} />

        </div>
      )}

      {vista === 'ajustes' && !limitado ? (
        <div className="correos-ajustes" key="ajustes">
          {esGerente && <>
            <button className="correos-ajuste card" onClick={() => setPanel('zoho')}><Cloud size={26} /><span>Cuentas admin</span><small>Zoho y Google con sus dominios</small></button>
            <button className="correos-ajuste card" onClick={() => setPanel('catalogos')}><FolderCog size={26} /><span>Edificios y dominios</span><small>Equipos, proyectos y reglas</small></button>
            <button className="correos-ajuste card" onClick={() => setPanel('importar')}><Upload size={26} /><span>Importar</span><small>Excel o CSV de Zoho</small></button>
          </>}
          <button className="correos-ajuste card" onClick={descargarExcel}><Download size={26} /><span>Exportar</span><small>Todo a Excel</small></button>
          <button className="correos-ajuste card" onClick={() => setPanel({ historial: null })}><History size={26} /><span>Historial</span><small>Todos los cambios</small></button>
        </div>
      ) : vista === 'revisor' ? (
        <VistaRevisor secciones={seccionesRevisor} revision={revision} ctx={ctx} abierta={revAbierta} setAbierta={setRevAbierta} onDistintas={marcarDistintas} />
      ) : personas.length === 0 ? (
        <div className="table-empty card"><p>Todavía no hay personas. Crea el primer pedido o importa un Excel o el CSV de usuarios de Zoho Mail.</p></div>
      ) : oficinas.length === 0 && libres.length === 0 ? (
        <div className="table-empty card"><p>Ningún resultado. Cambia los filtros para ver más personas.</p></div>
      ) : vista === 'clasificacion' ? (
        <VistaClasificacion datos={datos} personas={personas} ctx={ctx} />
      ) : vista === 'mapa' ? (
        <VistaMapa oficinas={oficinas} ctx={ctx} />
      ) : vista === 'tabla' ? (
        <VistaTabla oficinas={oficinas} libres={libres} ctx={ctx} />
      ) : (
        <VistaJerarquia oficinas={oficinas} ctx={ctx} />
      )}

      {panel === 'zoho' && esGerente && <PanelZoho datos={datos} ctx={ctx} onClose={() => setPanel(null)} />}
      {panel === 'catalogos' && esGerente && <PanelCatalogos datos={datos} ctx={ctx} onClose={() => setPanel(null)} />}
      {panel === 'persona' && <PanelPedido datos={datos} ctx={ctx} onClose={() => setPanel(null)} />}
      {panel === 'importar' && esGerente && <PanelImportar onClose={() => setPanel(null)} onHecho={cargar} toast={toast} />}
      {panel?.historial !== undefined && <PanelHistorial persona={panel.historial} onClose={() => setPanel(null)} />}
    </Pagina>
  );
}

// Tema de trabajo de una persona: pedidos de alta sin crear, correos de una
// baja que falta suspender, cuentas activas de quien sigue trabajando
const PEDIDO = ['Pendiente', 'Solicitado'];
const VIVO = ['Creado', 'Activo'];
function temaDe(p, tema) {
  if (tema === 'pedidos') return p.estado !== 'baja' && p.cuentas.some(c => PEDIDO.includes(c.estado));
  if (tema === 'bajas') return p.estado === 'baja' && p.cuentas.some(c => VIVO.includes(c.estado));
  if (tema === 'activas') return p.estado !== 'baja' && p.cuentas.some(c => VIVO.includes(c.estado));
  return true;
}

// ── Vista tabla ──────────────────────────────────────────────────────────
function VistaTabla({ oficinas, libres, ctx }) {
  return (
    <div className="correos-tabla card">
      <table>
        <thead>
          <tr><th>Persona</th><th>Jerarquía</th><th>Edificio y piso</th><th>Servicio</th><th>Correo</th><th>Estado</th><th>Clave</th><th aria-label="Acciones" /></tr>
        </thead>
        {oficinas.map(o => (
          <OficinaFilas key={o.oficina.id ?? 'sin'} o={o} ctx={ctx} />
        ))}
        {libres.length > 0 && (
          <tbody>
            <tr className="correos-oficina correos-libres">
              <td colSpan={8}>
                <Inbox size={15} /><b>Buzones libres</b>
                <span className="correos-grupo-meta">{libres.length} sin persona asignada · asígnalos a alguien o déjalos disponibles</span>
              </td>
            </tr>
            {libres.map(c => <FilaLibre key={`${c.id}-${c.direccion}`} c={c} ctx={ctx} />)}
          </tbody>
        )}
      </table>
    </div>
  );
}

// Buzón libre: existe (normalmente en Zoho) pero nadie lo usa.
function FilaLibre({ c, ctx }) {
  const { datos, guardar } = ctx;
  const [asignar, setAsignar] = useState('');
  return (
    <tr className="correos-fila correos-fila-primera">
      <td className="correos-persona" colSpan={3}>
        <div className="correos-nombre"><Inbox size={14} /> Libre</div>
        {c.notas && <div className="correos-nota">{c.notas}</div>}
        <div className="correos-asignar">
          <select className="form-input" value={asignar} onChange={e => setAsignar(e.target.value)} aria-label={`Asignar ${c.direccion}`}>
            <option value="">Asignar a…</option>
            {[...datos.personas].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
          <button className="btn btn-secondary btn-sm" disabled={!asignar}
            onClick={() => guardar(editarCuentaCorreo(c.id, { persona_id: asignar }), 'Buzón asignado')}><UserPlus size={13} /> Asignar</button>
        </div>
      </td>
      <CeldasCuenta c={c} p={{ nombre: c.direccion, jerarquia: '' }} ctx={ctx} />
      <td className="correos-acciones-fila">
        <BotonBorrar titulo="Quitar este buzón de OfficeTech" onConfirm={() => guardar(borrarCuentaCorreo(c.id), 'Buzón quitado')} />
      </td>
    </tr>
  );
}

function OficinaFilas({ o, ctx }) {
  const total = o.grupos.reduce((s, g) => s + g.personas.length, 0);
  const areas = [...new Set(o.grupos.map(g => g.area))];
  return (
    <tbody>
      <tr className="correos-oficina">
        <td colSpan={8}>
          <Building2 size={15} />
          {o.oficina.pais && <span className="correos-pais"><Globe size={12} /> {o.oficina.pais}</span>}
          <b>{o.oficina.nombre}</b>
          {o.oficina.edificio_nombre && <span className="chip-grupo">Edificio {o.oficina.edificio_nombre}</span>}
          <span className="correos-grupo-meta">{total} {total === 1 ? 'persona' : 'personas'} · {areas.join(', ')}</span>
          {o.oficina.equipos?.length > 0 && (
            <div className="correos-equipos">
              {o.oficina.equipos.map(e => (
                <span key={e.id} className="correos-equipo" title={e.notas || undefined}>
                  <b>{e.proyecto ? `${e.proyecto} · ` : ''}{e.piso ? `${e.piso} · ` : ''}{e.area}</b>
                  {e.slack && <span><Hash size={11} /> {e.slack}</span>}
                  {e.telegram && <span><MessageCircle size={11} /> {e.telegram}</span>}
                </span>
              ))}
            </div>
          )}
        </td>
      </tr>
      {o.grupos.map((g, gi) => {
        const tl = g.personas.filter(p => p.jerarquia === 'Team Leader');
        const sinTL = g.equipo && !tl.length && g.personas.some(p => p.jerarquia === 'Agente');
        const nuevoPiso = gi === 0 || o.grupos[gi - 1].piso !== g.piso;
        return [
          nuevoPiso && (
            <tr key={`p-${g.piso}`} className="correos-piso">
              <td colSpan={8}><Layers size={13} /> {g.piso || 'Sin piso'}</td>
            </tr>
          ),
          <tr key={`g-${g.area}|${g.equipo}`} className="correos-grupo">
            <td colSpan={8}>
              <b>{g.area}</b>{g.equipo && <> · {g.equipo}</>}
              <span className="correos-grupo-meta">
                {g.personas.length} {g.personas.length === 1 ? 'persona' : 'personas'}
                {tl.length > 0 && <> · TL: {tl.map(p => p.nombre).join(', ')}</>}
              </span>
              {sinTL && <span className="correos-sin-tl"><AlertTriangle size={12} /> Sin TL asignado</span>}
            </td>
          </tr>,
          ...g.personas.map(p => <FilasPersona key={p.id} p={p} ctx={ctx} />),
        ];
      })}
    </tbody>
  );
}

// Edificio y piso de una persona. Si es agente del inventario, vienen de
// Agentes (se cambian allá); si no, se eligen aquí.
function UbicacionPersona({ p, ctx }) {
  const { datos, guardar, oficinaPorId } = ctx;
  const of = oficinaPorId.get(p.oficina_id);
  if (p.agente) return (
    <div className="correos-ubicacion-agente" title="Viene de Agentes: se cambia trasladando al agente">
      <span><Building2 size={12} /> {of?.nombre || p.agente.edificio}{p.piso && ` · ${p.piso}`}</span>
      <span className="correos-zoho-chip"><Link2 size={10} /> desde Agentes</span>
    </div>
  );
  return (
    <div className="correos-ubicacion">
      <select className={`form-input ${!p.oficina_id ? 'correos-vacio' : ''}`} value={p.oficina_id ?? ''}
        onChange={e => guardar(editarPersonaCorreo(p.id, { oficina_id: e.target.value }))} aria-label="Edificio">
        <option value="">— edificio —</option>
        {/* Solo edificios del sistema (los macro). Una oficina suelta de antes
            solo aparece si la persona todavía está en ella, para sacarla. */}
        {datos.oficinas.filter(o => o.edificio_id || o.id === p.oficina_id).map(o => (
          <option key={o.id} value={o.id} disabled={!o.edificio_id}>{etiquetaOficina(o)}{o.edificio_id ? '' : ' (no es un edificio del sistema)'}</option>
        ))}
      </select>
      {/* Piso: del catálogo de pisos del edificio */}
      <CampoCatalogo tipo="piso" padre={of?.edificio_id ?? null} value={p.piso} placeholder="— piso —"
        className={`form-input ${!p.piso ? 'correos-vacio' : ''}`} ariaLabel="Piso" contexto={`Persona ${p.nombre}`}
        onChange={v => v !== p.piso && guardar(editarPersonaCorreo(p.id, { piso: v }))} />
    </div>
  );
}

// ── Vista Mapa: edificio → piso → persona → ficha ────────────────────────
// Un camino de tres pasos. Cada persona lleva un punto de color con su
// estado, así se ve de un vistazo quién está al día y a quién le falta algo.
const ESTADO_PERSONA = {
  ok:    { label: 'Al día',        token: 'disponible' },
  falta: { label: 'Le falta algo', token: 'revision' },
  sin:   { label: 'Sin correo',    token: 'baja' },
  baja:  { label: 'Dado de baja',  token: 'sin' },
};

function queFalta(p, ctx) {
  const faltas = [];
  const vivas = p.cuentas.filter(c => c.estado !== 'Dado de baja');
  if (!p.oficina_id) faltas.push('Edificio');
  if (!p.cuentas.length) faltas.push('Pedido de correo');
  vivas.forEach(c => {
    if (!c.servicio_id) faltas.push('Servicio del correo');
    if (!c.direccion) faltas.push('Dirección de correo');
    if (c.direccion && !c.tiene_clave) faltas.push(`Clave de ${c.direccion}`);
    if (ABIERTOS.includes(c.estado)) faltas.push(`${c.direccion || 'Correo'} sigue ${c.estado.toLowerCase()}`);
    if (ctx.fueraDeRegla(p, c)) faltas.push(`${c.direccion || 'Correo'} fuera de regla para ${p.jerarquia}`);
  });
  return faltas;
}

function estadoPersona(p, ctx) {
  if (!p.cuentas.length) return 'sin';
  if (p.cuentas.every(c => c.estado === 'Dado de baja')) return 'baja';
  return queFalta(p, ctx).length ? 'falta' : 'ok';
}

function Punto({ estado }) {
  const e = ESTADO_PERSONA[estado];
  return <span className="cm-punto" style={{ '--c': `var(--estado-${e.token})` }} title={e.label} aria-label={e.label} />;
}

function VistaMapa({ oficinas, ctx }) {
  const [edId, setEdId] = useState(null);
  const [pisoSel, setPisoSel] = useState(null);
  const [perId, setPerId] = useState(null);
  const claveEd = (o) => o.oficina.id ?? 'sin';
  const ed = oficinas.find(o => claveEd(o) === edId) || oficinas[0];
  const pisos = [...new Set(ed.grupos.map(g => g.piso))].sort(ordenPiso).reverse();
  const conteo = (ps) => {
    const n = { ok: 0, falta: 0, sin: 0, baja: 0 };
    ps.forEach(p => { n[estadoPersona(p, ctx)]++; });
    return n;
  };
  // Piso por defecto: el primero que tenga algo pendiente, si no el de abajo
  const pisoInicial = pisos.find(pi => { const n = conteo(ed.grupos.filter(g => g.piso === pi).flatMap(g => g.personas)); return n.falta + n.sin > 0; }) ?? pisos[pisos.length - 1];
  const piso = pisos.includes(pisoSel) ? pisoSel : pisoInicial;
  const grupos = ed.grupos.filter(g => g.piso === piso);
  const persona = ctx.datos.personas.find(p => p.id === perId);
  const equipoDe = (g) => (ed.oficina.equipos || []).find(e => (e.piso || '') === (g.piso || '') && normArea(e.area) === normArea(g.area));

  return (
    <div className="cm">
      <aside className="cm-edificio card">
        <div className="cm-ed-cabecera">
          <div>
            <h3>{ed.oficina.nombre}</h3>
            <small>{ed.grupos.reduce((n, g) => n + g.personas.length, 0)} personas · {pisos.length} {pisos.length === 1 ? 'piso' : 'pisos'}{ed.oficina.pais && ` · ${ed.oficina.pais}`}</small>
          </div>
        </div>
        <Edificio3D
          pisos={pisos.map(pi => {
            const ps = ed.grupos.filter(g => g.piso === pi).flatMap(g => g.personas);
            const n = conteo(ps);
            return { key: pi, nombre: pi || 'Sin piso', n: ps.length, sin: n.sin, falta: n.falta };
          })}
          activo={piso}
          onElegir={(pi) => { setPisoSel(pi); setPerId(null); }}
        />
        <p className="cm-ayuda-3d">Toca un piso para ver quién está ahí.</p>
        {oficinas.length > 1 && (
          <>
            <p className="cm-etq">Otros edificios</p>
            <div className="cm-otros">
              {oficinas.filter(o => o !== ed).map(o => {
                const n = conteo(o.grupos.flatMap(g => g.personas));
                const np = new Set(o.grupos.map(g => g.piso)).size;
                return (
                  <button key={claveEd(o)} className="cm-otro" onClick={() => { setEdId(claveEd(o)); setPisoSel(null); setPerId(null); }}>
                    <EdificioIso nombre={o.oficina.nombre} pisos={np || 1} size={44} />
                    <span>{o.oficina.nombre}</span>
                    {n.sin + n.falta > 0 && <span className="cm-otro-n">{n.sin + n.falta}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </aside>

      <section className="cm-piso-vista card" aria-label={`Personas en ${piso || 'sin piso'}`}>
        <header className="cm-piso-cab">
          <h3>{piso || 'Sin piso'}</h3>
          <ul className="cm-leyenda">
            {['ok', 'falta', 'sin'].map(k => <li key={k}><Punto estado={k} /> {ESTADO_PERSONA[k].label}</li>)}
          </ul>
        </header>
        <div className="cm-mesas">
        {grupos.map(g => {
          const eq = equipoDe(g);
          const sinTL = g.equipo && g.personas.some(p => p.jerarquia === 'Agente') && !g.personas.some(p => p.jerarquia === 'Team Leader');
          const dominios = [...new Set(g.personas.flatMap(p => p.cuentas.map(c => ctx.servicioPorId.get(c.servicio_id)?.dominio)).filter(Boolean))];
          return (
            <div key={`${g.area}|${g.equipo}`} className="cm-area" data-alerta={g.personas.some(p => estadoPersona(p, ctx) === 'sin') ? 'sin' : g.personas.some(p => estadoPersona(p, ctx) === 'falta') ? 'falta' : undefined}>
              <div className="cm-area-cab">
                <b>{eq?.proyecto ? `${eq.proyecto} · ` : ''}{g.area}{g.equipo && ` · ${g.equipo}`}</b>
                <span className="cm-area-n">{g.personas.length}</span>
                {dominios.length > 0 && <span className="cm-area-dom mono">{dominios.join(', ')}</span>}
                {sinTL && <span className="correos-sin-tl"><AlertTriangle size={12} /> Sin TL</span>}
              </div>
              <div className="cm-personas">
                {g.personas.map(p => {
                  const JIcon = JER_ICON[p.jerarquia] || User;
                  return (
                    <button key={p.id} className={`cm-persona ${p.id === perId ? 'activo' : ''}`} data-jer={p.jerarquia}
                      aria-pressed={p.id === perId} onClick={() => setPerId(p.id === perId ? null : p.id)}>
                      <span className="cm-avatar"><JIcon size={13} /></span>
                      <span className="cm-persona-nombre">{p.nombre}</span>
                      <Punto estado={estadoPersona(p, ctx)} />
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        </div>
      </section>

      <aside className="cm-ficha-col">
        {persona ? <FichaPersona key={persona.id} p={persona} ctx={ctx} onClose={() => setPerId(null)} /> : (
          <div className="card cm-ficha-vacia">
            <User size={22} />
            <p>Toca una persona para ver su ficha: correos, clave, lo que le falta y cómo se hace.</p>
          </div>
        )}
      </aside>
    </div>
  );
}

function FichaPersona({ p, ctx, onClose }) {
  const { datos, guardar, oficinaPorId } = ctx;
  const JIcon = JER_ICON[p.jerarquia] || User;
  const faltas = queFalta(p, ctx);
  const estado = estadoPersona(p, ctx);
  const agregarCorreo = () => {
    const s = servicioSugerido(datos, p.jerarquia, oficinaPorId.get(p.oficina_id)?.pais);
    guardar(crearCuentaCorreo({ persona_id: p.id, servicio_id: s?.id ?? null, estado: 'Pendiente' }), 'Pedido de correo agregado');
  };
  const guias = ctx.procesos.filter(pr => /correo|cuenta|acceso|credencial|baja|alta/i.test(pr.titulo));
  return (
    <article className="card cm-ficha" aria-label={`Ficha de ${p.nombre}`}>
      <header className="cm-ficha-cab">
        <span className="cm-avatar cm-avatar-g" data-jer={p.jerarquia}><JIcon size={18} /></span>
        <div>
          <h3>{p.nombre} <span className="sa-codigo" title="ID único del agente">{codigoAgente(p.id)}</span></h3>
          <span className="cm-ficha-estado"><Punto estado={estado} /> {ESTADO_PERSONA[estado].label}</span>
        </div>
        <button className="modal-close" onClick={onClose} aria-label="Cerrar ficha"><X size={16} /></button>
      </header>

      {faltas.length > 0 && (
        <div className="cm-faltas">
          <b><AlertTriangle size={13} /> Le falta</b>
          <ul>{faltas.map(x => <li key={x}>{x}</li>)}</ul>
        </div>
      )}

      <div className="cf-campo">
        <span className="cf-etq">Jerarquía</span>
        <select className="form-input correos-jer" data-jer={p.jerarquia} value={p.jerarquia}
          onChange={e => guardar(editarPersonaCorreo(p.id, { jerarquia: e.target.value }))} aria-label="Jerarquía">
          {datos.jerarquias.map(j => <option key={j}>{j}</option>)}
        </select>
      </div>
      <div className="cf-campo"><span className="cf-etq">Edificio y piso</span><UbicacionPersona p={p} ctx={ctx} /></div>
      {p.nota && <p className="correos-nota">{p.nota}</p>}
      <EnInventario p={p} ctx={ctx} />

      {p.cuentas.map(c => (
        <div key={`${c.id}-${c.direccion}`} className="cm-cuenta">
          <CeldasCuenta c={c} p={p} ctx={ctx} enFicha />
          {ctx.esGerente && <BotonBorrar titulo="Quitar este correo" onConfirm={() => guardar(borrarCuentaCorreo(c.id), 'Correo quitado')} />}
        </div>
      ))}

      <div className="cm-ficha-acciones">
        <button className="btn btn-secondary btn-sm" onClick={agregarCorreo}><Plus size={13} /> {p.cuentas.length ? 'Otro correo' : 'Pedir correo'}</button>
        <button className="btn btn-ghost btn-sm" onClick={() => ctx.abrirHistorial(p)}><History size={13} /> Historial</button>
        {/* Identidad, ingreso, RRHH, sistemas y equipos: en la ficha única del agente */}
        <EnlaceFicha id={p.id} boton>Ficha completa</EnlaceFicha>
      </div>

      <div className="cm-guias">
        <span className="cf-etq">Cómo se hace</span>
        {guias.length ? guias.map(g => (
          <button key={g.id} className="hoy-guia" onClick={() => ctx.abrirProceso(g)}>
            <Route size={14} /><span>{g.titulo.replace(/^Procedimiento:\s*/i, '')}</span><ChevronRight size={14} />
          </button>
        )) : <p className="cm-sin-guia">Todavía no hay un proceso escrito para correos. Lo agregamos con las políticas.</p>}
      </div>
    </article>
  );
}

// Lo que esta persona tiene en el inventario: sus nombres internos y equipos
function EnInventario({ p, ctx }) {
  const internos = [...new Set([...(p.nombre_interno || '').split(',').map(s => s.trim()).filter(Boolean), ...(p.agente?.internos || [])])];
  return (
    <div className="cm-inv">
      <span className="cf-etq">En el inventario</span>
      {internos.length ? (
        <div className="cm-inv-nombres">
          {internos.map(n => (
            <span key={n} className="chip-grupo">{n}
              <button className="correos-link" title="Quitar este enlace" aria-label={`Quitar enlace ${n}`}
                onClick={() => ctx.guardar(desenlazarResponsable(n, p.id), 'Enlace quitado')}><Unlink size={11} /></button>
            </span>
          ))}
        </div>
      ) : <small className="cm-sin-guia">Sin nombre interno. Se enlaza desde Revisor → Inventario sin persona.</small>}
      {p.agente?.lista?.length > 0 && (
        <ul className="cm-inv-equipos">
          {p.agente.lista.map(e => (
            <li key={e.id}><Laptop size={12} /> <span className="mono">{e.id_activo || e.numero_serie || `#${e.id}`}</span> {e.marca_modelo} <small>{e.edificio}{e.piso && ` · ${e.piso}`} · {e.estado}</small></li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Revisor: incongruencias con su arreglo a un clic ─────────────────────
// Reglas fijas (sin IA). Nada se cambia sin que se apriete el botón, y todo
// queda en el historial.
const DOMINIOS_PERSONALES = ['gmail.com', 'yopmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'live.com'];
const DISTINTAS_KEY = 'correos-distintas';
const leerDistintas = () => { try { return new Set(JSON.parse(localStorage.getItem(DISTINTAS_KEY) || '[]')); } catch { return new Set(); } };

// Correos que conviene revisar: tildes, espacios o dominios personales
function problemaCorreo(dir) {
  if (!dir) return null;
  if (/[^\x21-\x7e]/.test(dir)) return 'Tiene tildes o caracteres raros';
  const dom = dir.split('@')[1] || '';
  if (DOMINIOS_PERSONALES.includes(dom)) return 'Es un correo personal, no corporativo';
  return null;
}

// Personas que probablemente son la misma: mismo nombre (sin tildes ni
// mayúsculas) o el mismo usuario de correo (lo de antes de la @).
function gruposDuplicados(personas) {
  const padre = new Map(personas.map(p => [p.id, p.id]));
  const raiz = (x) => { while (padre.get(x) !== x) x = padre.get(x); return x; };
  const unir = (a, b) => padre.set(raiz(a), raiz(b));
  const porClave = new Map();
  const ver = (clave, id) => { if (!clave) return; if (porClave.has(clave)) unir(id, porClave.get(clave)); else porClave.set(clave, id); };
  for (const p of personas) {
    ver(`n:${slug(p.nombre).replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()}`, p.id);
    for (const c of p.cuentas) if (c.direccion) ver(`u:${c.direccion.split('@')[0].replace(/[^a-z]/g, '')}`, p.id);
  }
  const grupos = new Map();
  for (const p of personas) {
    const r = raiz(p.id);
    if (!grupos.has(r)) grupos.set(r, []);
    grupos.get(r).push(p);
  }
  return [...grupos.values()].filter(g => g.length > 1).map(g => ({ clave: g.map(p => p.id).sort((a, b) => a - b).join('-'), personas: g }));
}

function calcularRevision(datos, distintas) {
  const personas = datos.personas;
  const sinClave = personas.flatMap(p => p.cuentas
    .filter(c => c.direccion && !c.tiene_clave && c.estado !== 'Dado de baja')
    .map(c => ({ c, p })));
  const duplicados = gruposDuplicados(personas).filter(g => !distintas.has(g.clave));
  const dominiosSinAdmin = datos.servicios.filter(s => (s.proveedor === 'Zoho' || s.proveedor === 'Google Workspace') && !s.zoho_cuenta_id);
  const correosRaros = personas.flatMap(p => p.cuentas.map(c => ({ c, p, motivo: problemaCorreo(c.direccion) }))).filter(x => x.motivo);
  const esEdificio = new Set(datos.oficinas.filter(o => o.edificio_id).map(o => o.id));
  const sinUbicacion = personas.filter(p => !p.agente && (!p.oficina_id || !p.piso || !esEdificio.has(p.oficina_id)));
  const sinEnlazar = datos.sinEnlazar || [];
  const estructuraAdmin = revisarEstructuraAdmin(datos);
  return { sinEnlazar, sinClave, duplicados, dominiosSinAdmin, estructuraAdmin, correosRaros, sinUbicacion };
}

// ── Estructura de cuentas admin de Zoho ──────────────────────────────────
// Regla: una cuenta admin por proyecto, una sola para los dominios generales
// y una por cada dominio real legal. Devuelve lo que falta, lo que sobra y lo
// que está sin clasificar (solo cuentas y dominios de Zoho).
const TIPO_ADMIN = {
  proyecto: { label: 'De proyecto', corto: 'Proyecto' },
  general:  { label: 'Dominios generales', corto: 'General' },
  legal:    { label: 'Dominio real legal', corto: 'Legal' },
};
const TIPO_DOMINIO = { proyecto: 'De proyecto', general: 'General', legal: 'Legal (real)' };
const proyectosDe = (datos) => [...new Set(datos.oficinas.flatMap(o => o.equipos.map(e => String(e.proyecto || '').trim())).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, 'es'));
function revisarEstructuraAdmin(datos) {
  if (!datos.zoho?.cuentas) return [];
  const out = [];
  const add = (nivel, clave, texto, detalle) => out.push({ nivel, clave, texto, detalle });
  const zoho = datos.zoho.cuentas.filter(z => z.proveedor === 'Zoho');
  const dominios = datos.servicios.filter(s => s.proveedor === 'Zoho');
  const nombres = (zs) => zs.map(z => z.nombre).join(', ');
  const proyectos = proyectosDe(datos);
  for (const pr of proyectos) {
    const suyas = zoho.filter(z => z.tipo === 'proyecto' && slug(z.proyecto) === slug(pr));
    if (!suyas.length) add('falta', `proy-sin|${pr}`, `El proyecto ${pr} no tiene cuenta admin`, 'Crea su cuenta admin de proyecto (o clasifica una existente).');
    if (suyas.length > 1) add('sobra', `proy-mas|${pr}`, `${suyas.length} cuentas admin para el proyecto ${pr}`, `Debe haber una sola: ${nombres(suyas)}.`);
  }
  for (const z of zoho.filter(z => z.tipo === 'proyecto' && !proyectos.some(pr => slug(pr) === slug(z.proyecto)))) {
    add('sobra', `proy-huerfana|${z.id}`, `${z.nombre} es del proyecto "${z.proyecto}", que no está en ningún equipo`, 'Revisa el nombre del proyecto o agrega el equipo en Edificios y dominios.');
  }
  const generales = zoho.filter(z => z.tipo === 'general');
  if (generales.length > 1) add('sobra', 'gen-mas', `${generales.length} cuentas admin de dominios generales`, `Debe haber una sola: ${nombres(generales)}.`);
  for (const s of dominios.filter(s => s.tipo === 'general')) {
    if (!generales.length) add('falta', `gen-sin|${s.id}`, `El dominio general ${s.dominio} no tiene la cuenta admin general`, 'Crea la cuenta admin de dominios generales y agrégale este dominio.');
    else if (!generales.some(g => g.id === s.zoho_cuenta_id)) add('falta', `gen-fuera|${s.id}`, `El dominio general ${s.dominio} no está en la cuenta admin general`, `Agrégalo a ${generales[0].nombre}.`);
  }
  for (const s of dominios.filter(s => s.tipo === 'legal')) {
    const suyas = zoho.filter(z => z.tipo === 'legal' && z.dominio_id === s.id);
    if (!suyas.length) add('falta', `leg-sin|${s.id}`, `El dominio legal ${s.dominio} no tiene su cuenta admin`, 'Cada dominio real legal tiene su propia cuenta admin.');
    else if (suyas.length > 1) add('sobra', `leg-mas|${s.id}`, `${suyas.length} cuentas admin para el dominio legal ${s.dominio}`, `Debe haber una sola: ${nombres(suyas)}.`);
    else if (s.zoho_cuenta_id !== suyas[0].id) add('falta', `leg-fuera|${s.id}`, `El dominio legal ${s.dominio} no está en su cuenta admin`, `Agrégalo a ${suyas[0].nombre}.`);
  }
  for (const z of zoho.filter(z => z.tipo === 'legal')) {
    const s = datos.servicios.find(x => x.id === z.dominio_id);
    if (s && s.tipo !== 'legal') add('clasificar', `leg-dom|${z.id}`, `${z.nombre} es la admin legal de ${s.dominio}, pero ese dominio no está marcado como legal`, 'Marca el dominio como Legal en Edificios y dominios.');
    for (const otro of dominios.filter(x => x.zoho_cuenta_id === z.id && x.id !== z.dominio_id)) {
      add('sobra', `leg-otro|${z.id}|${otro.id}`, `${otro.dominio} está en ${z.nombre}, que es la admin legal de otro dominio`, 'Una cuenta admin legal administra solo su dominio.');
    }
  }
  for (const s of dominios.filter(s => s.tipo === 'proyecto' && s.zoho_cuenta_id)) {
    const z = zoho.find(x => x.id === s.zoho_cuenta_id);
    if (!z || !z.tipo) continue;
    if (z.tipo !== 'proyecto') { add('falta', `pdom-tipo|${s.id}`, `El dominio de proyecto ${s.dominio} está en ${z.nombre} (${TIPO_ADMIN[z.tipo].corto.toLowerCase()})`, 'Muévelo a la cuenta admin de su proyecto.'); continue; }
    const usan = [...new Set(datos.oficinas.flatMap(o => o.equipos.filter(e => s.equipo_ids.includes(e.id)).map(e => String(e.proyecto || '').trim())).filter(Boolean))];
    if (usan.length && !usan.some(pr => slug(pr) === slug(z.proyecto))) {
      add('falta', `pdom-otro|${s.id}`, `${s.dominio} lo usa ${usan.join(', ')}, pero está en la cuenta admin de ${z.proyecto}`, 'Muévelo a la cuenta admin del proyecto que lo usa.');
    }
  }
  for (const z of zoho.filter(z => !z.tipo)) add('clasificar', `cta-sin|${z.id}`, `La cuenta admin ${z.nombre} no está clasificada`, 'Elige si es de proyecto, de dominios generales o de un dominio legal.');
  for (const s of dominios.filter(s => !s.tipo)) add('clasificar', `dom-sin|${s.id}`, `El dominio ${s.dominio} no está clasificado`, 'Elige si es de proyecto, general o legal.');
  return out;
}

function ListaEstructuraAdmin({ items, ctx }) {
  const NIVEL = { falta: 'Falta', sobra: 'Sobra', clasificar: 'Clasificar' };
  return (
    <>
      <div className="rv-bloque-ayuda">
        <Layers size={14} /> Cuentas admin en Ajustes → Cuentas admin; clase de cada dominio en Ajustes → Edificios y dominios.
        <button className="btn btn-secondary btn-sm" onClick={() => ctx.abrirPanel('zoho')}><Cloud size={12} /> Cuentas admin</button>
        <button className="btn btn-ghost btn-sm" onClick={() => ctx.abrirPanel('catalogos')}><FolderCog size={12} /> Dominios</button>
      </div>
      {items.map(x => (
        <div key={x.clave} className="rv-fila rv-fila-aviso">
          <span className={`adm-nivel adm-nivel-${x.nivel}`}>{NIVEL[x.nivel]}</span>
          <span className="rv-persona"><b>{x.texto}</b><small>{x.detalle}</small></span>
        </div>
      ))}
    </>
  );
}

const SECCIONES_REVISOR = [
  { key: 'sinEnlazar',       titulo: 'Inventario sin persona',       ayuda: 'Nombres internos del inventario que todavía no están enlazados a nadie de Correos. Enlázalos una vez y quedan correlacionados en Agentes, Inventario y Correos.', Icono: Link2 },
  { key: 'sinClave',         titulo: 'Correos sin contraseña',       ayuda: 'Escribe la contraseña real de cada buzón. Queda cifrada y solo se ve con "Ver".', Icono: KeyRound },
  { key: 'duplicados',       titulo: 'Posibles personas duplicadas', ayuda: 'Mismo nombre o mismo usuario de correo. Elige con cuál quedarte y los correos de las otras pasan a ella.', Icono: Users, soloGerente: true },
  { key: 'dominiosSinAdmin', titulo: 'Dominios sin cuenta admin',    ayuda: 'Asígnalos a su cuenta admin de Zoho o Google, o agrúpalos en una temporal.', Icono: AtSign, soloGerente: true },
  { key: 'estructuraAdmin',  titulo: 'Estructura de cuentas admin',  ayuda: 'Regla: un admin Zoho por proyecto, uno para los dominios generales y uno por cada dominio real legal. Clasifica cuentas y dominios en Ajustes.', Icono: Layers, soloGerente: true },
  { key: 'correosRaros',     titulo: 'Correos para revisar',         ayuda: 'Tildes, espacios o correos personales (gmail, yopmail…). Corrige la dirección aquí mismo.', Icono: AlertTriangle },
  { key: 'sinUbicacion',     titulo: 'Personas sin edificio o piso', ayuda: 'Sin edificio, sin piso o en una oficina que no es un edificio del sistema (ej. "PY" cuando hay dos edificios en PY). Las que tienen equipos se ubican solas.', Icono: Building2 },
];

function VistaRevisor({ secciones, revision, ctx, abierta, setAbierta, onDistintas }) {
  return (
    <div className="rv">
      {secciones.map(sec => {
        const items = revision[sec.key];
        const n = items.length;
        const open = abierta === sec.key;
        return (
          <section key={sec.key} id={`rv-${sec.key}`} className={`card rv-sec ${n === 0 ? 'ok' : ''} ${open ? 'abierta' : ''}`}>
            <button className="rv-cab" aria-expanded={open} onClick={() => setAbierta(open ? null : sec.key)}>
              <span className="rv-icono"><sec.Icono size={18} /></span>
              <span className="rv-titulo"><b>{sec.titulo}</b><small>{n === 0 ? 'Todo en orden' : sec.ayuda}</small></span>
              <span className="rv-n">{n === 0 ? <CheckCircle2 size={18} /> : n}</span>
              <ChevronDown size={16} className="rv-chev" />
            </button>
            {open && n > 0 && (
              <div className="rv-cuerpo">
                {sec.key === 'sinEnlazar' && <ListaSinEnlazar items={items} ctx={ctx} />}
                {sec.key === 'sinClave' && <ListaSinClave items={items} ctx={ctx} />}
                {sec.key === 'duplicados' && items.map(g => <GrupoDuplicado key={g.clave} g={g} ctx={ctx} onDistintas={() => onDistintas(g.clave)} />)}
                {sec.key === 'dominiosSinAdmin' && <ListaDominiosSinAdmin items={items} ctx={ctx} />}
                {sec.key === 'estructuraAdmin' && <ListaEstructuraAdmin items={items} ctx={ctx} />}
                {sec.key === 'correosRaros' && items.map(({ c, p, motivo }) => <CorreoRaro key={c.id} c={c} p={p} motivo={motivo} ctx={ctx} />)}
                {sec.key === 'sinUbicacion' && !ctx.limitado && <RepartirEnBloque items={items} ctx={ctx} />}
                {sec.key === 'sinUbicacion' && items.slice(0, 60).map(p => (
                  <div key={p.id} className="rv-fila">
                    <span className="rv-persona"><b>{p.nombre}</b><small>{p.area || 'Sin área'}{p.cuentas[0]?.direccion && ` · ${p.cuentas[0].direccion}`}</small></span>
                    <UbicacionPersona p={p} ctx={ctx} />
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

// Responsables del inventario sin persona: se enlazan a una persona de
// Correos (su nombre interno queda guardado en ella), se crea la persona o se
// marca que no es una persona (SERVER, SEGURIDAD, un área…).
function sugerencias(item, personas, oficinaPorId) {
  const palabras = new Set(slug(item.texto).split(/\s+/).filter(w => w.length > 2));
  const puntos = (p) => {
    const of = oficinaPorId.get(p.oficina_id);
    let n = 0;
    if (item.edificio_id && of?.edificio_id === item.edificio_id) n += 2;
    if (item.piso && p.piso === item.piso) n += 1;
    for (const w of slug(p.nombre).split(/\s+/)) if (palabras.has(w)) n += 3;
    return n;
  };
  return personas.map(p => [p, puntos(p)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p]) => p);
}

function ListaSinEnlazar({ items, ctx }) {
  const [q, setQ] = useState('');
  const [verTodos, setVerTodos] = useState(false);
  const filtrados = q ? items.filter(x => slug(`${x.texto} ${x.edificio} ${x.piso}`).includes(slug(q))) : items;
  const lista = verTodos ? filtrados : filtrados.slice(0, 30);
  return (
    <>
      <div className="rv-buscar">
        <Search size={13} />
        <input className="form-input" placeholder="Buscar nombre interno, edificio o piso…" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar responsable" />
      </div>
      {lista.map(x => <FilaSinEnlazar key={x.clave} x={x} ctx={ctx} />)}
      {filtrados.length > lista.length && (
        <button className="btn btn-ghost btn-sm rv-mas" onClick={() => setVerTodos(true)}>Ver los {filtrados.length}</button>
      )}
    </>
  );
}

function FilaSinEnlazar({ x, ctx }) {
  const { datos, guardar, oficinaPorId } = ctx;
  const [pid, setPid] = useState('');
  const libres = datos.personas.filter(p => !p.agente);
  const sug = sugerencias(x, libres, oficinaPorId);
  const resto = datos.personas.filter(p => !sug.includes(p)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return (
    <div className="rv-fila rv-enlace">
      <span className="rv-persona">
        <b>{x.texto}</b>
        <small><Laptop size={11} /> {x.equipos} {x.equipos === 1 ? 'equipo' : 'equipos'}{x.edificio ? ` · ${x.edificio}` : ' · Bodega / sin piso'}{x.piso && ` · ${x.piso}`}</small>
      </span>
      <select className="form-input" value={pid} onChange={e => setPid(e.target.value)} aria-label={`Persona para ${x.texto}`}>
        <option value="">¿Quién es? Elige la persona…</option>
        {sug.length > 0 && <optgroup label="Sugeridas (mismo edificio, piso o nombre)">{sug.map(p => <option key={p.id} value={p.id}>{p.nombre}{p.area ? ` · ${p.area}` : ''}</option>)}</optgroup>}
        <optgroup label="Todas las personas">{resto.map(p => <option key={p.id} value={p.id}>{p.nombre}{p.agente ? ' (ya tiene equipos)' : ''}</option>)}</optgroup>
      </select>
      <span className="rv-acciones">
        <button className="btn btn-primary btn-sm" disabled={!pid}
          onClick={() => guardar(enlazarResponsable(x.texto, Number(pid)), `${x.texto} enlazado`)}><Link2 size={13} /> Enlazar</button>
        <button className="btn btn-ghost btn-sm" title="Crear una persona nueva con este nombre"
          onClick={() => { const nombre = window.prompt(`Nombre real de "${x.texto}"`, x.texto); if (nombre) guardar(crearDesdeResponsable(x.texto, nombre, 'Agente'), `${nombre} agregada`); }}><UserPlus size={13} /> Crear</button>
        <button className="btn btn-ghost btn-sm" title="No es una persona (SERVER, un área, un puesto compartido…)"
          onClick={() => guardar(ignorarResponsable(x.texto, 'No es una persona'), `${x.texto} marcado como "no es una persona"`)}><Ban size={13} /></button>
      </span>
    </div>
  );
}

// Reparto en bloque: la gente de una oficina suelta (ej. "PY") agrupada por
// área y mesa/equipo, para mandar cada grupo a su edificio real de una vez.
function RepartirEnBloque({ items, ctx }) {
  const { datos, guardar, oficinaPorId } = ctx;
  const edificios = datos.oficinas.filter(o => o.edificio_id);
  const grupos = useMemo(() => {
    const m = new Map();
    for (const p of items) {
      const of = oficinaPorId.get(p.oficina_id);
      const k = `${of?.nombre || 'Sin edificio'}|${p.area || 'Sin área'}|${p.equipo || '—'}`;
      if (!m.has(k)) m.set(k, { k, oficina: of?.nombre || 'Sin edificio', area: p.area || 'Sin área', equipo: p.equipo || '', personas: [] });
      m.get(k).personas.push(p);
    }
    return [...m.values()].sort((a, b) => b.personas.length - a.personas.length);
  }, [items, oficinaPorId]);
  const [eleccion, setEleccion] = useState({});
  const set = (k, campo, v) => setEleccion(e => ({ ...e, [k]: { ...e[k], [campo]: v } }));
  if (grupos.length < 2 && items.length < 5) return null;
  return (
    <div className="rv-bloque">
      <p className="rv-bloque-ayuda"><Layers size={14} /> Repartir por grupo: elige el edificio (y el piso si lo sabes) de cada grupo y muévelo entero.</p>
      {grupos.map(g => {
        const e = eleccion[g.k] || {};
        return (
          <div key={g.k} className="rv-bloque-fila">
            <span className="rv-persona">
              <b>{g.area}{g.equipo && ` · ${g.equipo}`}</b>
              <small>{g.personas.length} {g.personas.length === 1 ? 'persona' : 'personas'} · hoy en {g.oficina}</small>
            </span>
            <select className="form-input" value={e.of || ''} onChange={ev => set(g.k, 'of', ev.target.value)} aria-label={`Edificio para ${g.area} ${g.equipo}`}>
              <option value="">— edificio —</option>
              {edificios.map(o => <option key={o.id} value={o.id}>{etiquetaOficina(o)}</option>)}
            </select>
            <CampoCatalogo tipo="piso" padre={edificios.find(o => String(o.id) === String(e.of))?.edificio_id ?? null} value={e.piso || ''}
              placeholder="Piso (opcional)" ariaLabel={`Piso para ${g.area} ${g.equipo}`} onChange={v => set(g.k, 'piso', v)} />
            <button className="btn btn-primary btn-sm" disabled={!e.of}
              onClick={() => guardar(ubicarPersonasLote(g.personas.map(p => p.id), Number(e.of), e.piso || ''), `${g.personas.length} personas movidas`)}>
              Mover {g.personas.length}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function ListaSinClave({ items, ctx }) {
  const [verTodos, setVerTodos] = useState(false);
  const lista = verTodos ? items : items.slice(0, 25);
  return (
    <>
      {lista.map(({ c, p }) => <FilaClave key={c.id} c={c} p={p} ctx={ctx} />)}
      {items.length > lista.length && <button className="btn btn-ghost btn-sm" onClick={() => setVerTodos(true)}>Ver los {items.length - lista.length} que faltan</button>}
    </>
  );
}

function FilaClave({ c, p, ctx }) {
  const [clave, setClave] = useState('');
  const [guardando, setGuardando] = useState(false);
  return (
    <form className="rv-fila" onSubmit={async e => {
      e.preventDefault();
      if (!clave) return;
      setGuardando(true);
      await ctx.guardar(guardarClaveCorreo(c.id, clave), `Contraseña guardada para ${c.direccion}`);
      setGuardando(false);
    }}>
      <span className="rv-persona"><b>{p.nombre}</b><small className="mono">{c.direccion}</small></span>
      <input className="form-input mono" type="password" autoComplete="new-password" placeholder="Contraseña" value={clave}
        onChange={e => setClave(e.target.value)} aria-label={`Contraseña de ${c.direccion}`} />
      <button className="btn btn-primary btn-sm" type="submit" disabled={!clave || guardando}><KeyRound size={12} /> Guardar</button>
    </form>
  );
}

function GrupoDuplicado({ g, ctx, onDistintas }) {
  const [uniendo, setUniendo] = useState(false);
  const quedarseCon = async (p) => {
    setUniendo(true);
    for (const otra of g.personas.filter(x => x.id !== p.id)) {
      await ctx.guardar(unirPersonasCorreo(p.id, otra.id), `${otra.nombre} unida a ${p.nombre}`);
    }
    setUniendo(false);
  };
  return (
    <div className="rv-dup">
      <div className="rv-dup-personas">
        {g.personas.map(p => {
          const of = ctx.oficinaPorId.get(p.oficina_id);
          return (
            <div key={p.id} className="rv-dup-p">
              <b>{p.nombre}</b>
              <small>{of?.nombre || 'Sin edificio'}{p.piso && ` · ${p.piso}`} · {p.area || 'Sin área'} · {p.jerarquia}</small>
              <ul>{p.cuentas.map(c => <li key={c.id} className="mono">{c.direccion || 'sin dirección'}</li>)}{!p.cuentas.length && <li>sin correos</li>}</ul>
              <button className="btn btn-secondary btn-sm" disabled={uniendo} onClick={() => quedarseCon(p)}><CheckCircle2 size={12} /> Quedarse con esta</button>
            </div>
          );
        })}
      </div>
      <button className="btn btn-ghost btn-sm" onClick={onDistintas}>Son personas distintas</button>
    </div>
  );
}

function ListaDominiosSinAdmin({ items, ctx }) {
  const { datos } = ctx;
  const porProveedor = (prov) => items.filter(s => s.proveedor === prov);
  return ['Zoho', 'Google Workspace'].filter(prov => porProveedor(prov).length).map(prov => (
    <div key={prov} className="rv-dom">
      <div className="rv-dom-cab">
        <b>{prov}</b>
        <button className="btn btn-primary btn-sm" onClick={async () => {
          try { const r = await agruparDominiosSueltos(prov); await ctx.guardar(Promise.resolve(), `${r.nombre}: ${r.dominios} dominios agrupados`); }
          catch (e) { ctx.toast(errorDe(e, 'No se pudo agrupar'), 'error'); }
        }}><Layers size={12} /> Agrupar todos en un admin temporal</button>
      </div>
      {porProveedor(prov).map(s => (
        <div key={s.id} className="rv-fila">
          <span className="rv-persona"><b className="mono">{s.dominio}</b><small>{s.uso} correos</small></span>
          <select className="form-input" value="" aria-label={`Cuenta admin de ${s.dominio}`}
            onChange={e => e.target.value && ctx.guardar(dominiosZohoCuenta(Number(e.target.value), { agregar: [s.id] }), `${s.dominio} asignado`)}>
            <option value="">Asignar a…</option>
            {datos.zoho.cuentas.filter(z => z.proveedor === prov).map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
          </select>
        </div>
      ))}
    </div>
  ));
}

function CorreoRaro({ c, p, motivo, ctx }) {
  const [dir, setDir] = useState(c.direccion || '');
  return (
    <form className="rv-fila" onSubmit={e => {
      e.preventDefault();
      const v = dir.trim().toLowerCase();
      if (v && v !== c.direccion) ctx.guardar(editarCuentaCorreo(c.id, { direccion: v }), 'Correo corregido');
    }}>
      <span className="rv-persona"><b>{p.nombre}</b><small className="rv-motivo">{motivo}</small></span>
      <input className="form-input mono" value={dir} onChange={e => setDir(e.target.value)} spellCheck="false" aria-label={`Correo de ${p.nombre}`} />
      <button className="btn btn-secondary btn-sm" type="submit" disabled={dir.trim().toLowerCase() === c.direccion}>Corregir</button>
    </form>
  );
}

// ── Vista Clasificación: oficinas, equipos y dominios, agrupados ──────────
// Muestra la clasificación de cada oficina (equipo = piso + área, con sus
// dominios, Slack y Telegram) y, al revés, qué oficinas usan cada dominio.
const normArea = (a) => slug(a).replace(/\s+/g, ' ').trim();
function VistaClasificacion({ datos, personas, ctx }) {
  const [modo, setModo] = useState('oficinas'); // 'oficinas' | 'dominios'
  const servicioPorId = ctx.servicioPorId;
  // Personas de un equipo: mismo edificio y área (y mismo piso si el equipo lo tiene)
  const personasDe = (o, e) => personas.filter(p => p.oficina_id === o.id && normArea(p.area) === normArea(e.area) && (!e.piso || p.piso === e.piso));
  const correosDe = (ps, dominio) => ps.flatMap(p => p.cuentas).filter(c => c.direccion && (!dominio || servicioPorId.get(c.servicio_id)?.dominio === dominio));
  const oficinasConEquipos = datos.oficinas.filter(o => o.equipos.length);
  const sinEquipos = datos.oficinas.filter(o => !o.equipos.length);

  return (
    <div className="clas">
      <div className="clas-modos" role="tablist" aria-label="Agrupar por">
        <button role="tab" aria-selected={modo === 'oficinas'} className={modo === 'oficinas' ? 'activo' : ''} onClick={() => setModo('oficinas')}><Building2 size={14} /> Por oficina</button>
        <button role="tab" aria-selected={modo === 'dominios'} className={modo === 'dominios' ? 'activo' : ''} onClick={() => setModo('dominios')}><AtSign size={14} /> Por dominio</button>
      </div>

      {modo === 'oficinas' ? (
        <div className="clas-oficinas">
          {oficinasConEquipos.map((o, i) => (
            <section key={o.id} className="clas-oficina card" style={{ '--i': i }}>
              <header>
                <EdificioIso nombre={o.nombre} pisos={o.pisos.length || 1} size={46} />
                <div>
                  <h3>{o.nombre}</h3>
                  <p>
                    {o.pais && <span className="correos-pais"><Globe size={11} /> {o.pais}</span>}
                    <span className={`correos-zoho-chip ${o.edificio_id ? '' : 'correos-zoho-no'}`}>{o.edificio_id ? 'También en Inventario' : 'Solo en Correos'}</span>
                  </p>
                </div>
              </header>
              <div className="clas-equipos">
                {[...o.equipos].sort((a, b) => ordenPiso(a.piso, b.piso) || a.area.localeCompare(b.area, 'es')).map(e => {
                  const ps = personasDe(o, e);
                  const doms = datos.servicios.filter(sv => sv.equipo_ids.includes(e.id));
                  return (
                    <div key={e.id} className="clas-equipo">
                      <div className="clas-equipo-top">
                        {e.proyecto && <b className="clas-proyecto">{e.proyecto}</b>}
                        <b className={e.proyecto ? 'clas-area' : ''}>{e.area}</b>
                        {e.piso && <span className="chip-grupo"><Layers size={10} /> {e.piso}</span>}
                        {e.notas && <span className="clas-pendiente" title="Nota del equipo"><AlertTriangle size={11} /> {e.notas}</span>}
                        <span className="clas-cuenta" title="Personas · correos de este equipo"><Users size={12} /> {ps.length} · <Mail size={12} /> {correosDe(ps).length}</span>
                      </div>
                      <div className="clas-fila">
                        <span className="clas-etq"><AtSign size={12} /> Dominios</span>
                        <div className="clas-chips">
                          {doms.length ? doms.map(sv => (
                            <span key={sv.id} className={`clas-dominio mono ${ctx.usoDominio.get(sv.id).length > 1 ? 'clas-compartido' : ''}`}
                              title={`${sv.proveedor}${sv.pais ? ` · ${sv.pais}` : ''}${ctx.usoDominio.get(sv.id).length > 1 ? ` · Compartido con: ${ctx.usoDominio.get(sv.id).filter(n => n !== proyectoDe(o, e).nombre).join(', ')}` : ''}`}>
                              {ctx.usoDominio.get(sv.id).length > 1 && <Link2 size={11} />}{sv.dominio}<em>{correosDe(ps, sv.dominio).length}</em>
                            </span>
                          )) : <span className={/pendiente/i.test(e.notas) ? 'clas-pendiente' : 'clas-vacio'}>{/pendiente/i.test(e.notas) ? 'Pendiente' : 'Sin dominio asignado'}</span>}
                        </div>
                      </div>
                      <div className="clas-fila">
                        <span className="clas-etq"><Hash size={12} /> Slack</span>
                        <span className={e.slack ? '' : 'clas-vacio'}>{e.slack || 'Sin canal'}</span>
                      </div>
                      <div className="clas-fila">
                        <span className="clas-etq"><MessageCircle size={12} /> Telegram</span>
                        <span className={e.telegram ? '' : 'clas-vacio'}>{e.telegram || 'Sin grupo'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {sinEquipos.length > 0 && (
            <p className="correos-ayuda">Sin equipos cargados: {sinEquipos.map(o => o.nombre).join(', ')}. Se agregan en "Edificios, equipos y dominios".</p>
          )}
        </div>
      ) : (
        <>
          <div className="clas-matriz card">
            <table>
              <thead>
                <tr>
                  <th>Dominio</th>
                  {oficinasConEquipos.map(o => <th key={o.id}><span>{o.nombre}</span>{o.pais && <small>{o.pais}</small>}</th>)}
                  <th>Correos</th>
                </tr>
              </thead>
              <tbody>
                {datos.servicios.map(sv => (
                  <tr key={sv.id}>
                    <td className="mono">{sv.dominio}<small>{sv.proveedor}{ctx.usoDominio.get(sv.id).length > 1 && <span className="clas-compartido-txt"> · compartido</span>}</small></td>
                    {oficinasConEquipos.map(o => {
                      const eqs = o.equipos.filter(e => sv.equipo_ids.includes(e.id));
                      return (
                        <td key={o.id} className="clas-celda">
                          {eqs.length > 0 && (
                            <span className="clas-punto" title={eqs.map(e => `${e.proyecto ? `${e.proyecto} · ` : ''}${e.piso ? `${e.piso} · ` : ''}${e.area}`).join(', ')}>
                              {eqs.map(e => e.proyecto || e.area.slice(0, 4)).join(' · ')}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="clas-num">{sv.uso}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="clas-dominios">
            {datos.servicios.map(sv => {
              const cuentas = [...personas.flatMap(p => p.cuentas), ...datos.libres].filter(c => c.servicio_id === sv.id);
              const usos = oficinasConEquipos.flatMap(o => o.equipos.filter(e => sv.equipo_ids.includes(e.id)).map(e => ({ o, e })));
              return (
                <section key={sv.id} className="clas-dominio-card card">
                  <header>
                    <h3 className="mono">{sv.dominio}</h3>
                    <span className="correos-zoho-chip">{sv.proveedor}</span>
                    {sv.pais && <span className="correos-pais"><Globe size={11} /> {sv.pais}</span>}
                    {ctx.usoDominio.get(sv.id).length > 1 && (
                      <span className="clas-pendiente" title={ctx.usoDominio.get(sv.id).join(', ')}><Link2 size={11} /> Compartido · {ctx.usoDominio.get(sv.id).length} proyectos</span>
                    )}
                  </header>
                  <div className="clas-usos">
                    {usos.length ? usos.map(({ o, e }) => (
                      <span key={e.id} className="correos-equipo"><b>{o.nombre}</b> {e.proyecto && `${e.proyecto} · `}{e.piso && `${e.piso} · `}{e.area}</span>
                    )) : <span className="clas-vacio">Ninguna oficina lo usa todavía</span>}
                  </div>
                  <div className="clas-estados">
                    <span className="clas-total"><Mail size={13} /> {cuentas.length} correos</span>
                    {datos.estados.map(est => {
                      const n = cuentas.filter(c => c.estado === est).length;
                      if (!n) return null;
                      const m = metaCorreo(est);
                      return <span key={est} className="jer-estado" style={{ '--c': `var(--estado-${m.token})` }}><m.Icon size={11} /> {n} {est}</span>;
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// ── Vista Edificios: igual que Agentes, un icono 3D por edificio ─────────
function FilasPersona({ p, ctx }) {
  const { datos, guardar, oficinaPorId } = ctx;
  const [borrando, setBorrando] = useState(false);
  const cuentas = p.cuentas.length ? p.cuentas : [null];
  const JIcon = JER_ICON[p.jerarquia] || User;
  const n = cuentas.length;
  const agregarCorreo = () => {
    const s = servicioSugerido(datos, p.jerarquia, oficinaPorId.get(p.oficina_id)?.pais);
    guardar(crearCuentaCorreo({ persona_id: p.id, servicio_id: s?.id ?? null, estado: 'Pendiente' }), 'Pedido de correo agregado');
  };
  return cuentas.map((c, i) => (
    <tr key={c?.id ?? `nueva-${p.id}`} className={`correos-fila ${i === 0 ? 'correos-fila-primera' : ''}`} data-jer={p.jerarquia}>
      {i === 0 && <>
        <td rowSpan={n} className="correos-persona">
          <div className="correos-nombre"><JIcon size={14} /> {p.nombre}</div>
          {p.nota && <div className="correos-nota">{p.nota}</div>}
          {p.agente && (
            <div className="correos-agente" title={`${p.agente.equipos} equipo(s) en el inventario`}>
              <Link2 size={11} /> Agente · {p.agente.edificio}{p.agente.piso && ` · ${p.agente.piso}`}
            </div>
          )}
          <div className="correos-persona-acciones">
            <button className="correos-link" onClick={() => ctx.abrirHistorial(p)}><History size={11} /> Historial</button>
            <button className="correos-link" onClick={agregarCorreo}><Plus size={11} /> Otro correo</button>
          </div>
        </td>
        <td rowSpan={n}>
          <select className="form-input correos-jer" data-jer={p.jerarquia} value={p.jerarquia}
            onChange={e => guardar(editarPersonaCorreo(p.id, { jerarquia: e.target.value }))} aria-label="Jerarquía">
            {datos.jerarquias.map(j => <option key={j}>{j}</option>)}
          </select>
        </td>
        <td rowSpan={n}><UbicacionPersona p={p} ctx={ctx} /></td>
      </>}
      {c ? <CeldasCuenta key={`${c.id}-${c.direccion}`} c={c} p={p} ctx={ctx} /> : (
        <td colSpan={4} className="correos-sin-cuenta">Sin correo · <button className="correos-link" onClick={agregarCorreo}><Plus size={11} /> Agregar pedido</button></td>
      )}
      <td className="correos-acciones-fila">
        {c && ctx.esGerente && <BotonBorrar titulo="Quitar este correo" onConfirm={() => guardar(borrarCuentaCorreo(c.id), 'Correo quitado')} />}
        {i === 0 && ctx.esGerente && (
          <button className={`btn-icon-neon correos-borrar-persona ${borrando ? 'armado' : ''}`}
            title="Eliminar persona" aria-label="Eliminar persona"
            onClick={() => { if (!borrando) { setBorrando(true); setTimeout(() => setBorrando(false), 3000); } else guardar(borrarPersonaCorreo(p.id), `${p.nombre} eliminado`); }}>
            {borrando ? '¿Eliminar?' : <Trash2 size={13} />}
          </button>
        )}
      </td>
    </tr>
  ));
}

// En la tabla cada parte va en su celda; en la ficha (enFicha) van apiladas
// con su etiqueta. La lógica es la misma.
function Celda({ enFicha, etiqueta, children }) {
  return enFicha
    ? <div className="cf-campo"><span className="cf-etq">{etiqueta}</span>{children}</div>
    : <td>{children}</td>;
}

function CeldasCuenta({ c, p, ctx, enFicha = false }) {
  const { datos, servicioPorId, guardar, toast } = ctx;
  // El componente se remonta (key) cuando cambia la dirección guardada,
  // así el campo vuelve a mostrar el valor real.
  const [dir, setDir] = useState(c.direccion || '');
  const meta = metaCorreo(c.estado);
  const servicio = servicioPorId.get(c.servicio_id);
  const fuera = ctx.fueraDeRegla(p, c);
  const guardarDir = (valor) => {
    const v = valor.trim().toLowerCase();
    if (v === (c.direccion || '')) return;
    guardar(editarCuentaCorreo(c.id, { direccion: v }));
  };
  return (
    <>
      <Celda enFicha={enFicha} etiqueta="Servicio">
        <select className={`form-input ${!c.servicio_id ? 'correos-vacio' : ''} ${fuera ? 'correos-fuera' : ''}`} value={c.servicio_id ?? ''}
          onChange={e => guardar(editarCuentaCorreo(c.id, { servicio_id: e.target.value }))} aria-label="Servicio">
          <option value="">— elegir —</option>
          <OpcionesServicio datos={datos} jerarquia={p.jerarquia} />
        </select>
        {fuera && (
          <div className="correos-regla" title={`La regla de ${p.jerarquia} permite: ${datos.reglas[p.jerarquia].join(', ')}`}>
            <AlertTriangle size={11} /> {servicio.proveedor} no corresponde a {p.jerarquia}
          </div>
        )}
      </Celda>
      <Celda enFicha={enFicha} etiqueta="Correo">
        <div className="correos-dir">
          <input className={`form-input mono ${!c.direccion ? 'correos-vacio' : ''}`}
            value={dir} placeholder="nombre.apellido@dominio" spellCheck="false" autoComplete="off"
            onChange={e => setDir(e.target.value)} onBlur={e => guardarDir(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDir(c.direccion || ''); e.currentTarget.blur(); } }}
            aria-label={`Correo de ${p.nombre}`} />
          {!c.direccion && (
            <button className="correos-link" title="Sugerir con nombre y dominio" onClick={() => {
              const s = sugerirCorreo(p.nombre, servicio?.dominio);
              if (!s) { toast('Elige primero el servicio de este correo', 'error'); return; }
              guardar(editarCuentaCorreo(c.id, { direccion: s }), `Sugerido: ${s}`);
            }}><Sparkles size={12} /> Sugerir</button>
          )}
        </div>
        {(c.rol_servicio || c.ultimo_acceso) && (
          <div className="correos-meta-servicio">{c.rol_servicio}{c.rol_servicio && c.ultimo_acceso && ' · '}{c.ultimo_acceso && `Último acceso: ${c.ultimo_acceso}`}</div>
        )}
        {c.notas && c.persona_id && <div className="correos-meta-servicio">{c.notas}</div>}
        {!ctx.limitado && <AccionesZoho c={c} servicio={servicio} ctx={ctx} />}
      </Celda>
      <Celda enFicha={enFicha} etiqueta="Estado">
        <span className="correos-estado" style={{ '--c': `var(--estado-${meta.token})` }} title={meta.desc}>
          <meta.Icon size={13} />
          <select className="form-input" value={c.estado}
            onChange={e => guardar(editarCuentaCorreo(c.id, { estado: e.target.value }))} aria-label="Estado del correo">
            {datos.estados.map(e => <option key={e}>{e}</option>)}
          </select>
        </span>
      </Celda>
      <Celda enFicha={enFicha} etiqueta="Clave"><Clave c={c} ctx={ctx} /></Celda>
    </>
  );
}

// Clave: "Ver" la muestra 10 segundos (queda en el historial); "Cambiar" la
// reemplaza. Nunca se guarda en el navegador.
function Clave({ c, ctx }) {
  const [visible, setVisible] = useState(null);
  const [editando, setEditando] = useState(false);
  const [nueva, setNueva] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  if (editando) return (
    <form className="correos-clave-form" onSubmit={async e => {
      e.preventDefault();
      await ctx.guardar(guardarClaveCorreo(c.id, nueva), nueva ? 'Clave guardada' : 'Clave borrada');
      setNueva(''); setEditando(false);
    }}>
      <input className="form-input mono" type="password" autoComplete="new-password" value={nueva} onChange={e => setNueva(e.target.value)} placeholder="Nueva clave" aria-label="Nueva clave" autoFocus />
      <button className="btn btn-primary btn-sm" type="submit">Guardar</button>
      <button className="btn btn-ghost btn-sm" type="button" onClick={() => { setNueva(''); setEditando(false); }} aria-label="Cancelar"><X size={13} /></button>
    </form>
  );
  return (
    <div className="correos-clave">
      {visible != null ? (
        <>
          <button className="correos-clave-valor mono" onClick={() => { clearTimeout(timer.current); setVisible(null); }} title="Ocultar">{visible}</button>
          <button className="correos-link" title="Copiar" aria-label="Copiar clave" onClick={() => navigator.clipboard?.writeText(visible).then(() => ctx.toast('Clave copiada'), () => {})}><Copy size={12} /></button>
        </>
      ) : c.tiene_clave ? (
        <button className="correos-link" onClick={async () => {
          try {
            const { clave } = await verClaveCorreo(c.id);
            setVisible(clave);
            timer.current = setTimeout(() => setVisible(null), 10000);
          } catch (e) { ctx.toast(errorDe(e, 'No se pudo leer la clave'), 'error'); }
        }}><Eye size={12} /> Ver</button>
      ) : <span className="correos-sin-clave">Sin clave</span>}
      <button className="correos-link" onClick={() => setEditando(true)} title="Escribir una clave a mano"><KeyRound size={12} /> {c.tiene_clave ? 'Cambiar' : 'Agregar'}</button>
      <GenerarClave c={c} ctx={ctx} onGenerada={(clave) => { clearTimeout(timer.current); setVisible(clave); timer.current = setTimeout(() => setVisible(null), 30000); }} />
    </div>
  );
}

// Genera una clave segura. Si el buzón está vinculado a Zoho, pregunta si
// aplicarla también allá (si no, solo cambia la guardada en OfficeTech).
function GenerarClave({ c, ctx, onGenerada }) {
  const [preguntando, setPreguntando] = useState(false);
  const generar = async (aplicarEnZoho) => {
    setPreguntando(false);
    try {
      const { clave, enZoho } = await generarClaveCorreo(c.id, { aplicarEnZoho });
      await ctx.guardar(Promise.resolve(), enZoho ? 'Clave nueva aplicada en Zoho' : 'Clave nueva guardada (solo en OfficeTech)');
      onGenerada(clave);
    } catch (e) { ctx.toast(errorDe(e, 'No se pudo generar la clave'), 'error'); }
  };
  if (preguntando) return (
    <span className="correos-confirmar">
      <button className="btn btn-primary btn-sm" onClick={() => generar(true)}><Cloud size={12} /> También en Zoho</button>
      <button className="btn btn-ghost btn-sm" onClick={() => generar(false)}>Solo aquí</button>
      <button className="btn btn-ghost btn-sm" onClick={() => setPreguntando(false)} aria-label="Cancelar"><X size={12} /></button>
    </span>
  );
  return (
    <button className="correos-link" title="Generar una clave segura nueva"
      onClick={() => (c.en_zoho ? setPreguntando(true) : generar(false))}><WandSparkles size={12} /> Generar</button>
  );
}

// Estado del buzón en Zoho y sus acciones: crearlo, suspenderlo o reactivarlo.
function AccionesZoho({ c, servicio, ctx }) {
  const [confirmar, setConfirmar] = useState(null); // 'crear' | 'activar' | 'desactivar'
  const [trabajando, setTrabajando] = useState(false);
  if (servicio?.proveedor !== 'Zoho') return null;
  const conectado = servicio.zoho_cuenta_id && ctx.datos.zoho.cuentas.some(z => z.id === servicio.zoho_cuenta_id && z.conectada);
  const ejecutar = async () => {
    setTrabajando(true);
    try {
      if (confirmar === 'crear') {
        await crearEnZohoCorreo(c.id);
        await ctx.guardar(Promise.resolve(), 'Buzón creado en Zoho con una clave nueva. Usa "Ver" en la columna Clave para copiarla.');
      } else {
        await estadoZohoCorreo(c.id, confirmar);
        await ctx.guardar(Promise.resolve(), confirmar === 'activar' ? 'Buzón reactivado en Zoho' : 'Buzón suspendido en Zoho');
      }
    } catch (e) { ctx.toast(errorDe(e, 'Zoho no respondió'), 'error'); }
    finally { setTrabajando(false); setConfirmar(null); }
  };
  if (confirmar) {
    const texto = { crear: `¿Crear ${c.direccion} en Zoho?`, activar: '¿Reactivar en Zoho?', desactivar: '¿Suspender en Zoho? La persona deja de recibir y enviar correo.' }[confirmar];
    return (
      <div className="correos-zoho correos-confirmar">
        <span>{texto}</span>
        <button className="btn btn-primary btn-sm" disabled={trabajando} onClick={ejecutar}>{trabajando ? 'Trabajando…' : 'Confirmar'}</button>
        <button className="btn btn-ghost btn-sm" disabled={trabajando} onClick={() => setConfirmar(null)} aria-label="Cancelar"><X size={12} /></button>
      </div>
    );
  }
  return (
    <div className="correos-zoho">
      {c.en_zoho
        ? <span className="correos-zoho-chip" title="Vinculado a su usuario en Zoho"><Cloud size={11} /> En Zoho</span>
        : <span className="correos-zoho-chip correos-zoho-no" title={conectado ? 'Todavía no existe en Zoho, o falta sincronizar' : 'El dominio no está vinculado a una cuenta Zoho conectada'}><Cloud size={11} /> {conectado ? 'No vinculado' : 'Sin conexión'}</span>}
      {conectado && !c.en_zoho && c.direccion && <button className="correos-link" onClick={() => setConfirmar('crear')}><CloudUpload size={12} /> Crear en Zoho</button>}
      {conectado && c.en_zoho && c.estado !== 'Suspendido' && <button className="correos-link" onClick={() => setConfirmar('desactivar')}><PowerOff size={12} /> Suspender</button>}
      {conectado && c.en_zoho && c.estado === 'Suspendido' && <button className="correos-link" onClick={() => setConfirmar('activar')}><Power size={12} /> Reactivar</button>}
    </div>
  );
}

function BotonBorrar({ titulo, onConfirm }) {
  const [armado, setArmado] = useState(false);
  return (
    <button className={`btn-icon-neon correos-borrar ${armado ? 'armado' : ''}`} title={titulo} aria-label={titulo}
      onClick={() => { if (!armado) { setArmado(true); setTimeout(() => setArmado(false), 3000); } else onConfirm(); }}>
      {armado ? '¿Quitar?' : <X size={13} />}
    </button>
  );
}

// ── Vista jerarquía: Oficina → Área → líderes y mesas ────────────────────
function PersonaJer({ p, ctx }) {
  const JIcon = JER_ICON[p.jerarquia] || User;
  return (
    <button className="jer-persona" data-jer={p.jerarquia} onClick={() => ctx.abrirHistorial(p)} title="Ver historial">
      <span className="jer-persona-nombre"><JIcon size={13} /> {p.nombre}</span>
      {p.cuentas.length === 0 && <span className="jer-persona-correo">sin correo</span>}
      {p.cuentas.map(c => {
        const s = ctx.servicioPorId.get(c.servicio_id);
        const meta = metaCorreo(c.estado);
        return (
          <span key={c.id} className="jer-cuenta">
            <span className="jer-persona-correo mono">{c.direccion || 'sin dirección'}</span>
            <span className="jer-proveedor">{s ? `${s.proveedor}${s.pais ? ` · ${s.pais}` : ''}` : 'sin servicio'}</span>
            {ctx.fueraDeRegla(p, c) && <span className="jer-fuera" title="No corresponde a la regla de su jerarquía"><AlertTriangle size={11} /></span>}
            <span className="jer-estado" style={{ '--c': `var(--estado-${meta.token})` }}><meta.Icon size={11} /> {c.estado}</span>
          </span>
        );
      })}
    </button>
  );
}

function VistaJerarquia({ oficinas, ctx }) {
  return (
    <div className="jer-areas">
      {oficinas.map(o => (
        <section key={o.oficina.id ?? 'sin'} className="jer-oficina card">
          <h3>
            <Building2 size={17} />
            {o.oficina.pais && <span className="correos-pais"><Globe size={12} /> {o.oficina.pais}</span>}
            {o.oficina.nombre}
            {o.oficina.edificio_nombre && <span className="chip-grupo">También en Inventario</span>}
          </h3>
          {[...new Set(o.grupos.map(g => g.piso))].map(piso => (
          <div key={piso || 'sin'} className="jer-piso">
          <h4 className="jer-piso-titulo"><Layers size={14} /> {piso || 'Sin piso'}</h4>
          {[...new Set(o.grupos.filter(g => g.piso === piso).map(g => g.area))].map(area => {
            const gs = o.grupos.filter(g => g.piso === piso && g.area === area);
            const lideres = gs.flatMap(g => g.personas.filter(p => LIDERES.includes(p.jerarquia)));
            const mesas = gs.map(g => ({ ...g, personas: g.personas.filter(p => !LIDERES.includes(p.jerarquia)) })).filter(g => g.personas.length);
            return (
              <div key={area} className="jer-area">
                <h4 className="jer-area-titulo">{area}</h4>
                {lideres.length > 0 && <div className={`jer-lideres ${mesas.length ? 'jer-lideres-con-mesas' : ''}`}>{lideres.map(p => <PersonaJer key={p.id} p={p} ctx={ctx} />)}</div>}
                {mesas.length > 0 && (
                  <div className="jer-mesas">
                    {mesas.map(m => {
                      const tl = m.personas.filter(p => p.jerarquia === 'Team Leader');
                      const resto = m.personas.filter(p => p.jerarquia !== 'Team Leader');
                      return (
                        <div key={m.equipo || 'sin'} className="jer-mesa">
                          <h5>{m.equipo || 'Sin equipo'}</h5>
                          {tl.map(p => <PersonaJer key={p.id} p={p} ctx={ctx} />)}
                          {!tl.length && resto.length > 0 && <div className="correos-sin-tl"><AlertTriangle size={12} /> Sin TL asignado</div>}
                          {resto.length > 0 && <div className="jer-agentes">{resto.map(p => <PersonaJer key={p.id} p={p} ctx={ctx} />)}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          </div>
          ))}
        </section>
      ))}
    </div>
  );
}

// ── Paneles ──────────────────────────────────────────────────────────────
function Modal({ titulo, onClose, children, ancho }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  // Portal al body: la sección vive en un contenedor animado que dejaría el
  // modal bajo la barra lateral.
  return createPortal(
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth: ancho || 640 }} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="modal-header"><h2>{titulo}</h2><button className="modal-close" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

// Una oficina en el catálogo: sus datos y sus equipos (área + Slack + Telegram)
function OficinaCatalogo({ o, ctx }) {
  const [eq, setEq] = useState({ piso: '', proyecto: '', area: '', slack: '', telegram: '' });
  const base = { nombre: o.nombre, pais: o.pais, ubicacion: o.ubicacion, edificio_id: o.edificio_id ?? '' };
  return (
    <li className="correos-cat-oficina">
      <div className="correos-cat-fila">
        <span><b>{o.nombre}</b>{o.pais && <small> · {o.pais}</small>}{o.ubicacion && <small> · {o.ubicacion}</small>}</span>
        <small>{o.uso} personas · {o.pisos.length} pisos</small>
        <CampoCatalogo tipo="pais" value={o.pais} placeholder="País" ariaLabel={`País de ${o.nombre}`}
          onChange={v => v !== o.pais && ctx.guardar(editarCatalogoCorreo('oficinas', o.id, { ...base, pais: v }))} />
        {o.edificio_id
          ? <span className="correos-zoho-chip" title="Este edificio existe en Inventario y Agentes; se vincula por nombre">También en Inventario</span>
          : <BotonBorrar titulo={`Quitar ${o.nombre}`} onConfirm={() => ctx.guardar(borrarCatalogoCorreo('oficinas', o.id), 'Edificio quitado')} />}
      </div>
      <ul className="correos-cat-equipos">
        {o.equipos.map(e => (
          <li key={e.id}>
            <b>{e.proyecto ? `${e.proyecto} · ` : ''}{e.piso ? `${e.piso} · ` : ''}{e.area}</b>
            <span><Hash size={11} /> {e.slack || '—'}</span>
            <span><MessageCircle size={11} /> {e.telegram || '—'}</span>
            <BotonBorrar titulo={`Quitar equipo ${e.area}`} onConfirm={() => ctx.guardar(borrarCatalogoCorreo('equipos', e.id), 'Equipo quitado')} />
          </li>
        ))}
      </ul>
      <form className="correos-cat-form correos-cat-form-equipo" onSubmit={async e => { e.preventDefault(); await ctx.guardar(crearCatalogoCorreo('equipos', { ...eq, oficina_id: o.id }), 'Equipo agregado'); setEq({ piso: eq.piso, proyecto: '', area: '', slack: '', telegram: '' }); }}>
        <CampoCatalogo tipo="piso" padre={o.edificio_id ?? null} value={eq.piso} placeholder="Piso" ariaLabel={`Piso del equipo en ${o.nombre}`}
          onChange={v => setEq({ ...eq, piso: v })} />
        <CampoCatalogo tipo="proyecto" value={eq.proyecto} placeholder="Proyecto (opcional)" ariaLabel={`Proyecto del equipo en ${o.nombre}`}
          onChange={v => setEq({ ...eq, proyecto: v })} />
        <CampoCatalogo tipo="area" value={eq.area} placeholder="Área" ariaLabel={`Área del equipo en ${o.nombre}`}
          onChange={v => setEq({ ...eq, area: v })} />
        <input className="form-input" placeholder="Slack" value={eq.slack} onChange={e => setEq({ ...eq, slack: e.target.value })} aria-label="Slack" />
        <input className="form-input" placeholder="Telegram" value={eq.telegram} onChange={e => setEq({ ...eq, telegram: e.target.value })} aria-label="Telegram" />
        <button className="btn btn-secondary btn-sm" type="submit"><Plus size={12} /> Equipo</button>
      </form>
    </li>
  );
}

// Un dominio en el catálogo: proveedor, país, cuenta Zoho y equipos que lo usan
function DominioCatalogo({ sv, datos, ctx }) {
  const [abierto, setAbierto] = useState(false);
  const base = { nombre: sv.nombre, dominio: sv.dominio, proveedor: sv.proveedor, pais: sv.pais, zoho_cuenta_id: sv.zoho_cuenta_id ?? '', notas: sv.notas, tipo: sv.tipo || '' };
  const todosEquipos = datos.oficinas.flatMap(o => o.equipos.map(e => ({ ...e, oficina: o.nombre, proyectoNombre: proyectoDe(o, e).nombre })));
  const etiqueta = (e) => `${e.proyectoNombre}${e.piso ? ` · ${e.piso}` : ''} · ${e.area}`;
  const proyectos = ctx.usoDominio.get(sv.id) || [];
  const usados = todosEquipos.filter(e => sv.equipo_ids.includes(e.id));
  const alternar = (id) => {
    const ids = sv.equipo_ids.includes(id) ? sv.equipo_ids.filter(x => x !== id) : [...sv.equipo_ids, id];
    ctx.guardar(guardarEquiposServicio(sv.id, ids));
  };
  return (
    <li className="correos-cat-oficina">
      <div className="correos-cat-fila">
        <span><b className="mono">{sv.dominio}</b><small> · {sv.uso} correos</small></span>
        <select className="form-input" value={sv.proveedor} aria-label={`Proveedor de ${sv.dominio}`}
          onChange={e => ctx.guardar(editarCatalogoCorreo('servicios', sv.id, { ...base, proveedor: e.target.value }))}>
          {datos.proveedores.map(p => <option key={p}>{p}</option>)}
        </select>
        <CampoCatalogo tipo="pais" value={sv.pais} placeholder="País" ariaLabel={`País de ${sv.dominio}`}
          onChange={v => v !== sv.pais && ctx.guardar(editarCatalogoCorreo('servicios', sv.id, { ...base, pais: v }))} />
        <select className={`form-input ${!sv.tipo && sv.proveedor === 'Zoho' ? 'correos-vacio' : ''}`} value={sv.tipo || ''} aria-label={`Clase de ${sv.dominio}`}
          title="Clase del dominio: define qué cuenta admin le corresponde"
          onChange={e => ctx.guardar(editarCatalogoCorreo('servicios', sv.id, { ...base, tipo: e.target.value }))}>
          <option value="">Sin clasificar</option>
          {Object.entries(TIPO_DOMINIO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
        <select className="form-input" value={sv.zoho_cuenta_id ?? ''} aria-label={`Cuenta admin de ${sv.dominio}`}
          onChange={e => ctx.guardar(editarCatalogoCorreo('servicios', sv.id, { ...base, zoho_cuenta_id: e.target.value }))}>
          <option value="">Sin cuenta admin</option>{datos.zoho.cuentas.filter(z => z.proveedor === sv.proveedor).map(z => <option key={z.id} value={z.id}>{z.nombre}{z.tipo ? ` · ${TIPO_ADMIN[z.tipo].corto}${z.proyecto ? ` ${z.proyecto}` : ''}` : ''}</option>)}
        </select>
        <BotonBorrar titulo={`Quitar ${sv.dominio}`} onConfirm={() => ctx.guardar(borrarCatalogoCorreo('servicios', sv.id), 'Dominio quitado')} />
      </div>
      <div className="correos-cat-usos">
        <span>Lo usan: {usados.length ? usados.map(etiqueta).join(', ') : 'ningún equipo'}</span>
        <button className="correos-link" onClick={() => setAbierto(!abierto)}>{abierto ? 'Listo' : 'Elegir equipos'}</button>
      </div>
      {proyectos.length > 1 && (
        <p className="correos-cat-compartido"><AlertTriangle size={12} /> Compartido entre {proyectos.length} proyectos: {proyectos.join(', ')}</p>
      )}
      {abierto && (
        <div className="correos-cat-checks">
          {todosEquipos.map(e => (
            <label key={e.id}><input type="checkbox" checked={sv.equipo_ids.includes(e.id)} onChange={() => alternar(e.id)} /> {etiqueta(e)}</label>
          ))}
          {todosEquipos.length === 0 && <span className="correos-ayuda">Agrega primero equipos a las oficinas.</span>}
        </div>
      )}
    </li>
  );
}

// Cuentas admin (Zoho y Google Workspace): cada una agrupa sus dominios. Los
// dominios se agregan o quitan desde la tarjeta de la cuenta. La conexión por
// API es solo para Zoho y se puede hacer después (cuenta "temporal").
const PROV_ADMIN = ['Zoho', 'Google Workspace'];

function PanelZoho({ datos, ctx, onClose }) {
  const { cuentas } = datos.zoho;
  const [nueva, setNueva] = useState({ proveedor: 'Zoho', nombre: '', admin_email: '', tipo: '', proyecto: '', dominio_id: '' });
  const avisos = revisarEstructuraAdmin(datos);
  const proyectos = proyectosDe(datos);
  const zohoCuentas = cuentas.filter(z => z.proveedor === 'Zoho');
  const conAdmin = proyectos.filter(pr => zohoCuentas.some(z => z.tipo === 'proyecto' && slug(z.proyecto) === slug(pr))).length;
  const legales = datos.servicios.filter(s => s.proveedor === 'Zoho' && s.tipo === 'legal');
  const legalesOk = legales.filter(s => zohoCuentas.some(z => z.tipo === 'legal' && z.dominio_id === s.id)).length;
  const hayGeneral = zohoCuentas.some(z => z.tipo === 'general');
  const [trabajando, setTrabajando] = useState(false);
  const agrupar = async (proveedor) => {
    setTrabajando(true);
    try {
      const r = await agruparDominiosSueltos(proveedor);
      await ctx.guardar(Promise.resolve(), `${r.nombre}: ${r.dominios} ${r.dominios === 1 ? 'dominio agrupado' : 'dominios agrupados'}`);
    } catch (e) { ctx.toast(errorDe(e, 'No se pudo agrupar'), 'error'); }
    finally { setTrabajando(false); }
  };
  return (
    <Modal titulo="Cuentas admin y sus dominios" onClose={onClose} ancho={980}>
      <div className="correos-zoho-panel">
        <p className="correos-ayuda">Cada cuenta admin (de Zoho o de Google Workspace) agrupa los dominios que administra. Agrega o quita dominios desde su tarjeta. Las cuentas Zoho se conectan a la API cuando tengas su Client ID y su Client Secret.</p>
        <div className="adm-regla card">
          <b><ShieldCheck size={14} /> Regla de cuentas admin de Zoho</b>
          <ul>
            <li className={conAdmin === proyectos.length ? 'ok' : ''}><span>Una por proyecto</span><small>{conAdmin}/{proyectos.length} proyectos con su admin</small></li>
            <li className={hayGeneral ? 'ok' : ''}><span>Una para los dominios generales</span><small>{hayGeneral ? 'Existe' : 'Falta'}</small></li>
            <li className={legalesOk === legales.length ? 'ok' : ''}><span>Una por cada dominio real legal</span><small>{legalesOk}/{legales.length} dominios legales con su admin</small></li>
          </ul>
          {avisos.length > 0
            ? <details><summary><AlertTriangle size={13} /> {avisos.length} {avisos.length === 1 ? 'aviso' : 'avisos'} (también en el Revisor)</summary>
                <ul className="adm-avisos">{avisos.map(a => <li key={a.clave}><span className={`adm-nivel adm-nivel-${a.nivel}`}>{a.nivel === 'falta' ? 'Falta' : a.nivel === 'sobra' ? 'Sobra' : 'Clasificar'}</span> {a.texto}</li>)}</ul>
              </details>
            : <small className="correos-ayuda"><CheckCircle2 size={12} /> La estructura cumple la regla.</small>}
          {proyectos.length === 0 && <small className="correos-ayuda">Los proyectos salen de los equipos de cada edificio (Edificios y dominios → campo Proyecto).</small>}
        </div>
        {PROV_ADMIN.map(prov => {
          const propias = cuentas.filter(z => z.proveedor === prov);
          const sueltos = datos.servicios.filter(s => s.proveedor === prov && !s.zoho_cuenta_id);
          return (
            <section key={prov} className="adm-seccion">
              <h3>{prov === 'Zoho' ? <Cloud size={16} /> : <Mail size={16} />} {prov} <small>{propias.length} {propias.length === 1 ? 'cuenta admin' : 'cuentas admin'}</small></h3>
              {sueltos.length > 0 && (
                <div className="adm-sueltos">
                  <div>
                    <b><AlertTriangle size={13} /> {sueltos.length} {sueltos.length === 1 ? 'dominio' : 'dominios'} de {prov} sin cuenta admin</b>
                    <div className="adm-chips">{sueltos.map(s => <span key={s.id} className="adm-chip mono">{s.dominio}</span>)}</div>
                  </div>
                  <button className="btn btn-primary btn-sm" disabled={trabajando} onClick={() => agrupar(prov)}>
                    <Layers size={13} /> Crear admin temporal y agruparlos
                  </button>
                </div>
              )}
              <div className="adm-grid">
                {propias.map(z => <CuentaAdmin key={z.id} z={z} datos={datos} ctx={ctx} />)}
                {propias.length === 0 && sueltos.length === 0 && <p className="correos-ayuda">Todavía no hay cuentas admin de {prov}.</p>}
              </div>
            </section>
          );
        })}

        <form className="correos-cat-form adm-nueva" onSubmit={async e => {
          e.preventDefault();
          await ctx.guardar(crearZohoCuenta(nueva), 'Cuenta admin agregada');
          setNueva({ proveedor: nueva.proveedor, nombre: '', admin_email: '', tipo: '', proyecto: '', dominio_id: '' });
        }}>
          <select className="form-input" value={nueva.proveedor} onChange={e => setNueva({ ...nueva, proveedor: e.target.value })} aria-label="Proveedor de la cuenta admin">
            {PROV_ADMIN.map(p => <option key={p}>{p}</option>)}
          </select>
          <SelectorTipoAdmin valor={nueva} datos={datos} onCambio={(c) => setNueva({ ...nueva, ...c })} />
          <input className="form-input" placeholder="Nombre (ej: Zoho Ecuador)" value={nueva.nombre} onChange={e => setNueva({ ...nueva, nombre: e.target.value })} aria-label="Nombre de la cuenta admin" required />
          <input className="form-input mono" type="email" placeholder="admin@empresa.com" value={nueva.admin_email} onChange={e => setNueva({ ...nueva, admin_email: e.target.value })} aria-label="Correo admin" spellCheck="false" />
          <button className="btn btn-primary btn-sm" type="submit"><Plus size={13} /> Agregar cuenta admin</button>
        </form>
      </div>
    </Modal>
  );
}

// Tipo de una cuenta admin (proyecto / general / legal) con su proyecto o su
// dominio. `pendiente` guarda la elección a medias (tipo sin proyecto/dominio).
function SelectorTipoAdmin({ valor, datos, onCambio, pendiente }) {
  const v = pendiente || valor;
  const proyectos = proyectosDe(datos);
  if (v.proyecto && !proyectos.some(p => slug(p) === slug(v.proyecto))) proyectos.push(v.proyecto);
  const dominios = datos.servicios.filter(s => s.proveedor === (v.proveedor || 'Zoho'));
  return (
    <>
      <select className="form-input" value={v.tipo || ''} aria-label="Tipo de cuenta admin"
        onChange={e => onCambio({ tipo: e.target.value, proyecto: e.target.value === 'proyecto' ? v.proyecto || '' : '', dominio_id: e.target.value === 'legal' ? v.dominio_id || '' : '' })}>
        <option value="">Sin clasificar</option>
        {Object.entries(TIPO_ADMIN).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
      </select>
      {v.tipo === 'proyecto' && (
        <select className={`form-input ${!v.proyecto ? 'correos-vacio' : ''}`} value={v.proyecto || ''} aria-label="Proyecto de la cuenta admin"
          onChange={e => onCambio({ tipo: 'proyecto', proyecto: e.target.value, dominio_id: '' })} required>
          <option value="">— proyecto —</option>
          {proyectos.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      )}
      {v.tipo === 'legal' && (
        <select className={`form-input ${!v.dominio_id ? 'correos-vacio' : ''}`} value={v.dominio_id || ''} aria-label="Dominio legal de la cuenta admin"
          onChange={e => onCambio({ tipo: 'legal', proyecto: '', dominio_id: e.target.value })} required>
          <option value="">— dominio legal —</option>
          {dominios.map(s => <option key={s.id} value={s.id}>{s.dominio}{s.tipo && s.tipo !== 'legal' ? ` (${TIPO_DOMINIO[s.tipo].toLowerCase()})` : ''}</option>)}
        </select>
      )}
    </>
  );
}

function CuentaAdmin({ z, datos, ctx }) {
  const [nuevoDominio, setNuevoDominio] = useState('');
  const [pendiente, setPendiente] = useState(null);
  const base = { nombre: z.nombre, dc: z.dc, zoid: z.zoid, client_id: z.client_id, notas: z.notas, proveedor: z.proveedor, admin_email: z.admin_email,
    tipo: z.tipo, proyecto: z.proyecto, dominio_id: z.dominio_id ?? '' };
  const dominios = datos.servicios.filter(s => s.zoho_cuenta_id === z.id);
  const disponibles = datos.servicios.filter(s => s.proveedor === z.proveedor && s.zoho_cuenta_id !== z.id);
  const nombreCuenta = (id) => datos.zoho.cuentas.find(c => c.id === id)?.nombre;
  const correos = dominios.reduce((n, s) => n + s.uso, 0);
  const temporal = z.proveedor === 'Zoho' && !z.client_id;
  const guardarCampo = (campo, valor) => valor !== (z[campo] || '') && ctx.guardar(editarZohoCuenta(z.id, { ...base, [campo]: valor }), 'Cuenta admin guardada');
  return (
    <article className={`adm-cuenta card ${temporal ? 'temporal' : ''}`}>
      <header className="adm-cab">
        <input className="form-input adm-nombre" defaultValue={z.nombre} aria-label="Nombre de la cuenta admin"
          onBlur={e => e.target.value.trim() && guardarCampo('nombre', e.target.value.trim())} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
        {z.proveedor === 'Zoho'
          ? <span className={`correos-zoho-chip ${z.conectada ? '' : 'correos-zoho-no'}`}>{z.conectada ? <><PlugZap size={11} /> API conectada</> : temporal ? 'Temporal · sin API' : 'Sin conectar'}</span>
          : <span className="correos-zoho-chip correos-zoho-no">Solo agrupación</span>}
        <BotonBorrar titulo={`Quitar la cuenta ${z.nombre} (sus dominios quedan sin cuenta admin)`} onConfirm={() => ctx.guardar(borrarZohoCuenta(z.id), 'Cuenta admin quitada')} />
      </header>
      <div className="cf-campo">
        <span className="cf-etq">Tipo de cuenta admin</span>
        <div className="adm-tipo">
          <SelectorTipoAdmin valor={base} datos={datos} onCambio={(c) => {
            const v = { ...base, ...c };
            // Una cuenta de proyecto o legal no se guarda hasta tener su proyecto o dominio
            if ((v.tipo === 'proyecto' && !v.proyecto) || (v.tipo === 'legal' && !v.dominio_id)) { setPendiente(v); return; }
            setPendiente(null);
            ctx.guardar(editarZohoCuenta(z.id, v), 'Tipo de cuenta admin guardado');
          }} pendiente={pendiente} />
        </div>
      </div>
      <label className="cf-campo">
        <span className="cf-etq">Correo admin</span>
        <input className={`form-input mono ${!z.admin_email ? 'correos-vacio' : ''}`} type="email" defaultValue={z.admin_email} placeholder="admin@empresa.com" spellCheck="false"
          onBlur={e => guardarCampo('admin_email', e.target.value.trim().toLowerCase())} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
      </label>
      <div className="cf-campo">
        <span className="cf-etq">{dominios.length} {dominios.length === 1 ? 'dominio' : 'dominios'} · {correos} correos</span>
        <div className="adm-chips">
          {dominios.map(s => (
            <span key={s.id} className="adm-chip mono">
              {s.dominio}<small>{s.uso}</small>
              <button aria-label={`Quitar ${s.dominio} de ${z.nombre}`} title="Quitar de esta cuenta"
                onClick={() => ctx.guardar(dominiosZohoCuenta(z.id, { quitar: [s.id] }), `${s.dominio} quitado de ${z.nombre}`)}><X size={11} /></button>
            </span>
          ))}
          {dominios.length === 0 && <span className="correos-ayuda">Sin dominios todavía.</span>}
        </div>
      </div>
      <div className="adm-agregar">
        {disponibles.length > 0 && (
          <select className="form-input" value="" aria-label={`Agregar dominio existente a ${z.nombre}`}
            onChange={e => e.target.value && ctx.guardar(dominiosZohoCuenta(z.id, { agregar: [Number(e.target.value)] }), 'Dominio agregado a la cuenta')}>
            <option value="">+ Agregar dominio existente…</option>
            {disponibles.map(s => <option key={s.id} value={s.id}>{s.dominio}{s.zoho_cuenta_id ? ` (ahora en ${nombreCuenta(s.zoho_cuenta_id)})` : ''}</option>)}
          </select>
        )}
        <form onSubmit={async e => {
          e.preventDefault();
          await ctx.guardar(crearCatalogoCorreo('servicios', { proveedor: z.proveedor, dominio: nuevoDominio, pais: '', zoho_cuenta_id: z.id }), 'Dominio nuevo agregado');
          setNuevoDominio('');
        }}>
          <input className="form-input mono" placeholder="dominio-nuevo.com" value={nuevoDominio} onChange={e => setNuevoDominio(e.target.value)} aria-label={`Dominio nuevo para ${z.nombre}`} spellCheck="false" required />
          <button className="btn btn-secondary btn-sm" type="submit"><Plus size={12} /> Nuevo</button>
        </form>
      </div>
      {z.proveedor === 'Zoho' && <ConexionZoho z={z} base={base} datos={datos} ctx={ctx} />}
    </article>
  );
}

// Conexión por API de una cuenta Zoho: datos del Self Client, código,
// prueba y sincronización con vista previa.
function ConexionZoho({ z, base, datos, ctx }) {
  const [cred, setCred] = useState({ dc: z.dc || 'com', client_id: z.client_id || '', client_secret: '' });
  const [codigo, setCodigo] = useState('');
  const [previa, setPrevia] = useState(null);
  const [trabajando, setTrabajando] = useState(false);
  const correr = async (fn, ok) => {
    setTrabajando(true);
    try { const r = await fn(); if (ok) await ctx.guardar(Promise.resolve(), typeof ok === 'function' ? ok(r) : ok); return r; }
    catch (e) { ctx.toast(errorDe(e, 'Zoho no respondió'), 'error'); }
    finally { setTrabajando(false); }
  };
  return (
    <details className="adm-api" open={false}>
      <summary><PlugZap size={13} /> Conexión con la API de Zoho {z.conectada ? '· conectada' : ''}</summary>
      <ol className="adm-pasos">
        <li>En <b>api-console.zoho.com</b>, con el usuario admin, crea un <b>Self Client</b>.</li>
        <li>Pega aquí su Client ID y su Client Secret y guarda.</li>
        <li>En <b>Generate Code</b> usa este scope: <code className="mono">{datos.zoho.scopes}</code> (10 minutos) y pega el código en Conectar.</li>
        <li><b>Probar</b> y después <b>Sincronizar</b>: primero ves qué cambiaría.</li>
      </ol>
      <form className="correos-cat-form" onSubmit={async e => {
        e.preventDefault();
        await correr(() => editarZohoCuenta(z.id, { ...base, dc: cred.dc, client_id: cred.client_id, client_secret: cred.client_secret }), 'Datos de la API guardados');
        setCred({ ...cred, client_secret: '' });
      }}>
        <select className="form-input" value={cred.dc} onChange={e => setCred({ ...cred, dc: e.target.value })} aria-label="Data center">
          {Object.entries(datos.zoho.dcs).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input className="form-input mono" placeholder="Client ID" value={cred.client_id} onChange={e => setCred({ ...cred, client_id: e.target.value })} aria-label="Client ID" spellCheck="false" autoComplete="off" required />
        <input className="form-input mono" type="password" placeholder={z.tiene_secret ? 'Client Secret (guardado)' : 'Client Secret'} value={cred.client_secret} onChange={e => setCred({ ...cred, client_secret: e.target.value })} aria-label="Client Secret" autoComplete="new-password" required={!z.tiene_secret} />
        <button className="btn btn-secondary btn-sm" type="submit" disabled={trabajando}>Guardar</button>
      </form>
      {z.client_id && z.tiene_secret && (
        <div className="correos-cat-form">
          <input className="form-input mono" placeholder="Código de Generate Code" value={codigo} onChange={e => setCodigo(e.target.value)} aria-label={`Código de conexión de ${z.nombre}`} spellCheck="false" autoComplete="off" />
          <button className="btn btn-secondary btn-sm" disabled={!codigo || trabajando}
            onClick={async () => { await correr(() => conectarZoho(z.id, codigo.trim()), 'Cuenta Zoho conectada'); setCodigo(''); }}><PlugZap size={12} /> Conectar</button>
          <button className="btn btn-secondary btn-sm" disabled={!z.conectada || trabajando}
            onClick={() => correr(() => probarZoho(z.id), r => `Conexión correcta: ${r.org?.nombre || 'organización'} (${r.org?.usuarios ?? '?'} usuarios)`)}>Probar</button>
          <button className="btn btn-primary btn-sm" disabled={!z.conectada || trabajando}
            onClick={async () => { const r = await correr(() => sincronizarZoho(z.id, false)); if (r) setPrevia(r); }}>
            <RefreshCw size={12} /> {trabajando ? 'Consultando Zoho…' : 'Sincronizar'}
          </button>
        </div>
      )}
      {z.ultimo_sync && <small className="correos-ayuda">Última sincronización: {new Date(z.ultimo_sync).toLocaleString('es-CL')}</small>}
      {previa && (
        <div className="correos-previa">
          <p><b>{previa.enZoho}</b> buzones en Zoho. Esto es lo que cambiaría:</p>
          <ul className="correos-previa-resumen">
            <li><b>{previa.dominiosNuevos.length}</b> dominios nuevos</li>
            <li><b>{previa.dominiosVinculados.length}</b> dominios a vincular</li>
            <li><b>{previa.buzonesNuevos.length}</b> buzones nuevos (entran como libres)</li>
            <li><b>{previa.buzonesActualizados.length}</b> con cambios</li>
            <li><b>{previa.sinCambios}</b> sin cambios</li>
          </ul>
          <details>
            <summary>Ver detalle</summary>
            <div className="correos-previa-detalle">
              {previa.dominiosNuevos.length > 0 && <p><b>Dominios nuevos:</b> {previa.dominiosNuevos.join(', ')}</p>}
              {previa.buzonesNuevos.length > 0 && <p><b>Buzones nuevos:</b> {previa.buzonesNuevos.join(', ')}</p>}
              {previa.buzonesActualizados.map(b => <div key={b.correo}><span className="mono">{b.correo}</span>: {b.cambios.join(' · ')}</div>)}
            </div>
          </details>
          <div className="correos-form-pie">
            <button className="btn btn-ghost btn-sm" onClick={() => setPrevia(null)}>Cancelar</button>
            <button className="btn btn-primary btn-sm" disabled={trabajando}
              onClick={async () => { const r = await correr(() => sincronizarZoho(z.id, true), x => `Sincronizado: ${x.buzonesNuevos.length} nuevos, ${x.buzonesActualizados.length} actualizados`); if (r) setPrevia(null); }}>
              <RefreshCw size={12} /> Aplicar sincronización
            </button>
          </div>
        </div>
      )}
    </details>
  );
}

function PanelCatalogos({ datos, ctx, onClose }) {
  const [of, setOf] = useState({ nombre: '', pais: '', ubicacion: '', edificio_id: '' });
  const [sv, setSv] = useState({ proveedor: 'Zoho', dominio: '', pais: '' });
  const [cuentaFiltro, setCuentaFiltro] = useState('todas');
  // Cuántos dominios tiene cada cuenta Zoho, para que el selector muestre de
  // un vistazo dónde está cargado cada cosa antes de entrar a verla.
  const porCuenta = new Map();
  let sinCuenta = 0;
  for (const s of datos.servicios) {
    if (s.zoho_cuenta_id) porCuenta.set(s.zoho_cuenta_id, (porCuenta.get(s.zoho_cuenta_id) || 0) + 1);
    else sinCuenta++;
  }
  const serviciosFiltrados = datos.servicios.filter(s => {
    if (cuentaFiltro === 'todas') return true;
    if (cuentaFiltro === 'sin') return !s.zoho_cuenta_id;
    return String(s.zoho_cuenta_id) === cuentaFiltro;
  });
  return (
    <Modal titulo="Edificios, equipos y dominios" onClose={onClose} ancho={980}>
      <div className="correos-catalogos">
        <section className="correos-cat-ancha">
          <h3><Building2 size={15} /> Edificios, pisos y equipos</h3>
          <p className="correos-ayuda">Los edificios del sistema (los de Agentes e Inventario) aparecen siempre. Los que agregues aquí existen solo en Correos. Cada edificio tiene equipos por piso y área, con su Slack y Telegram.</p>
          <ul className="correos-cat-lista">
            {datos.oficinas.map(o => <OficinaCatalogo key={o.id} o={o} ctx={ctx} />)}
          </ul>
          <form className="correos-cat-form" onSubmit={async e => { e.preventDefault(); await ctx.guardar(crearCatalogoCorreo('oficinas', of), 'Edificio agregado'); setOf({ nombre: '', pais: of.pais, ubicacion: '', edificio_id: '' }); }}>
            <input className="form-input" placeholder="Nombre del edificio u oficina" value={of.nombre} onChange={e => setOf({ ...of, nombre: e.target.value })} aria-label="Nombre del edificio" required />
            <CampoCatalogo tipo="pais" value={of.pais} placeholder="País" ariaLabel="País del edificio" onChange={v => setOf({ ...of, pais: v })} />
            <input className="form-input" placeholder="Ubicación" value={of.ubicacion || ''} onChange={e => setOf({ ...of, ubicacion: e.target.value })} aria-label="Ubicación del edificio" />
            <button className="btn btn-primary btn-sm" type="submit"><Plus size={13} /> Agregar edificio (solo Correos)</button>
          </form>
        </section>

        <section className="correos-cat-ancha">
          <h3><AtSign size={15} /> Dominios</h3>
          <p className="correos-ayuda">Elige una cuenta admin (Zoho o Google) para ver solo sus dominios y agregar nuevos directamente ahí.</p>
          <select className="form-input correos-cat-filtro" value={cuentaFiltro} onChange={e => setCuentaFiltro(e.target.value)} aria-label="Filtrar dominios por cuenta admin">
            <option value="todas">Todas las cuentas ({datos.servicios.length})</option>
            {datos.zoho.cuentas.map(z => <option key={z.id} value={String(z.id)}>{z.nombre} ({porCuenta.get(z.id) || 0})</option>)}
            <option value="sin">Sin cuenta admin ({sinCuenta})</option>
          </select>
          <ul className="correos-cat-lista">
            {serviciosFiltrados.map(sv => <DominioCatalogo key={sv.id} sv={sv} datos={datos} ctx={ctx} />)}
            {serviciosFiltrados.length === 0 && <li className="correos-ayuda">{datos.servicios.length === 0 ? 'Todavía no hay dominios.' : 'Esta cuenta todavía no tiene dominios.'}</li>}
          </ul>
          <form className="correos-cat-form" onSubmit={async e => {
            e.preventDefault();
            const zoho_cuenta_id = cuentaFiltro !== 'todas' && cuentaFiltro !== 'sin' ? cuentaFiltro : '';
            await ctx.guardar(crearCatalogoCorreo('servicios', { ...sv, zoho_cuenta_id }), 'Dominio agregado');
            setSv({ ...sv, dominio: '' });
          }}>
            <select className="form-input" value={sv.proveedor} onChange={e => setSv({ ...sv, proveedor: e.target.value })} aria-label="Proveedor">
              {datos.proveedores.map(p => <option key={p}>{p}</option>)}
            </select>
            <input className="form-input mono" placeholder="empresa.com" value={sv.dominio} onChange={e => setSv({ ...sv, dominio: e.target.value })} aria-label="Dominio" required spellCheck="false" />
            <CampoCatalogo tipo="pais" value={sv.pais} placeholder="País" ariaLabel="País del dominio" onChange={v => setSv({ ...sv, pais: v })} />
            <button className="btn btn-primary btn-sm" type="submit"><Plus size={13} /> Agregar dominio{cuentaFiltro !== 'todas' && cuentaFiltro !== 'sin' ? ` a ${datos.zoho.cuentas.find(z => String(z.id) === cuentaFiltro)?.nombre || ''}` : ''}</button>
          </form>
        </section>

        <section className="correos-reglas">
          <h3><ShieldCheck size={15} /> Reglas por jerarquía</h3>
          <p className="correos-ayuda">Qué proveedor corresponde a cada cargo. Sin ninguno marcado, se permite cualquiera. Los correos que no cumplan la regla se marcan en la tabla.</p>
          <table>
            <thead><tr><th>Jerarquía</th>{datos.proveedores.map(p => <th key={p}>{p}</th>)}</tr></thead>
            <tbody>
              {datos.jerarquias.map(j => (
                <tr key={j}>
                  <td>{j}</td>
                  {datos.proveedores.map(p => {
                    const actual = datos.reglas[j] || [];
                    const marcado = actual.includes(p);
                    return (
                      <td key={p}>
                        <input type="checkbox" checked={marcado} aria-label={`${j}: ${p}`}
                          onChange={() => ctx.guardar(guardarReglaCorreo(j, marcado ? actual.filter(x => x !== p) : [...actual, p]), 'Regla guardada')} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </Modal>
  );
}

// Nuevo pedido: la persona (oficina, área, equipo, jerarquía) y el correo que
// pidió (país → servicio que cumpla la regla de su jerarquía).
function PanelPedido({ datos, ctx, onClose }) {
  const [p, setP] = useState({ nombre: '', oficina_id: datos.limitado ? String(datos.oficinas[0]?.id ?? '') : '', piso: '', area: '', equipo: '', jerarquia: 'Agente', nota: '', pais: '', servicio_id: '' });
  const [guardando, setGuardando] = useState(false);
  const oficina = datos.oficinas.find(o => String(o.id) === String(p.oficina_id));
  const paises = [...new Set(datos.servicios.map(s => s.pais).filter(Boolean))].sort();
  const pais = p.pais || oficina?.pais || '';
  const sugerido = servicioSugerido(datos, p.jerarquia, pais);
  const servicioId = p.servicio_id || sugerido?.id || '';
  const servicio = datos.servicios.find(s => String(s.id) === String(servicioId));
  const fuera = servicio && !permitido(datos.reglas, p.jerarquia, servicio.proveedor);
  return (
    <Modal titulo="Nuevo pedido de correo" onClose={onClose} ancho={720}>
      <form className="correos-form" onSubmit={async e => {
        e.preventDefault();
        setGuardando(true);
        try {
          const nueva = await crearPersonaCorreo({ ...p, oficina_id: p.oficina_id || null });
          await crearCuentaCorreo({ persona_id: nueva.id, servicio_id: servicioId || null, direccion: sugerirCorreo(p.nombre, servicio?.dominio), estado: 'Pendiente' });
          await ctx.guardar(Promise.resolve(), `Pedido de ${p.nombre} registrado`);
          setP({ ...p, nombre: '', nota: '', servicio_id: '' });
        } catch (err) { ctx.toast(errorDe(err, 'No se pudo registrar el pedido'), 'error'); }
        finally { setGuardando(false); }
      }}>
        <h4 className="correos-form-ancho correos-form-seccion"><User size={14} /> Persona</h4>
        <label>Nombre<input className="form-input" required value={p.nombre} onChange={e => setP({ ...p, nombre: e.target.value })} autoFocus /></label>
        <label>Edificio<select className="form-input" value={p.oficina_id} onChange={e => setP({ ...p, oficina_id: e.target.value, piso: '', servicio_id: '' })}>
          <option value="">— elegir —</option>{datos.oficinas.filter(o => o.edificio_id).map(o => <option key={o.id} value={o.id}>{etiquetaOficina(o)}</option>)}
        </select></label>
        <label>Piso<CampoCatalogo tipo="piso" padre={oficina?.edificio_id ?? null} value={p.piso} ariaLabel="Piso" contexto={`Pedido de ${p.nombre || 'correo'}`} onChange={v => setP({ ...p, piso: v })} /></label>
        <label>Área<CampoCatalogo tipo="area" value={p.area} ariaLabel="Área" contexto={`Pedido de ${p.nombre || 'correo'}`} onChange={v => setP({ ...p, area: v })} /></label>
        <label>Equipo / mesa<CampoCatalogo tipo="mesa" value={p.equipo} ariaLabel="Equipo / mesa" contexto={`Pedido de ${p.nombre || 'correo'}`} onChange={v => setP({ ...p, equipo: v })} /></label>
        <label>Jerarquía<select className="form-input" value={p.jerarquia} onChange={e => setP({ ...p, jerarquia: e.target.value, servicio_id: '' })}>{datos.jerarquias.map(j => <option key={j}>{j}</option>)}</select></label>
        <label>Nota<input className="form-input" value={p.nota} onChange={e => setP({ ...p, nota: e.target.value })} /></label>

        <h4 className="correos-form-ancho correos-form-seccion"><Mail size={14} /> Correo pedido</h4>
        <label>País pedido<select className="form-input" value={p.pais} onChange={e => setP({ ...p, pais: e.target.value, servicio_id: '' })}>
          <option value="">{oficina?.pais ? `El de la oficina (${oficina.pais})` : 'Cualquiera'}</option>{paises.map(x => <option key={x}>{x}</option>)}
        </select></label>
        <label>Servicio<select className={`form-input ${fuera ? 'correos-fuera' : ''}`} value={servicioId} onChange={e => setP({ ...p, servicio_id: e.target.value })}>
          <option value="">— elegir —</option><OpcionesServicio datos={datos} jerarquia={p.jerarquia} />
        </select></label>
        <p className="correos-ayuda correos-form-ancho">
          {fuera
            ? <span className="correos-regla"><AlertTriangle size={11} /> {servicio.proveedor} no corresponde a {p.jerarquia} según las reglas.</span>
            : servicio ? <>Se registra como <b>Pendiente</b> con el correo sugerido <span className="mono">{sugerirCorreo(p.nombre || 'nombre apellido', servicio.dominio)}</span>; después lo puedes cambiar.</>
              : 'Agrega primero un servicio en "Oficinas, servicios y reglas".'}
        </p>
        <div className="correos-form-ancho correos-form-pie">
          <button className="btn btn-ghost" type="button" onClick={onClose}>Cerrar</button>
          <button className="btn btn-primary" type="submit" disabled={guardando}><Plus size={14} /> {guardando ? 'Guardando…' : 'Registrar pedido'}</button>
        </div>
      </form>
    </Modal>
  );
}

function PanelImportar({ onClose, onHecho, toast }) {
  const [archivo, setArchivo] = useState(null); // { nombre, base64 }
  const [previa, setPrevia] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  const leer = (file) => {
    if (!file) return;
    if (!/\.(csv|xlsx)$/i.test(file.name)) { setError('El archivo debe ser .csv o .xlsx'); return; }
    if (file.size > 700 * 1024) { setError('El archivo es muy grande (máximo 700 KB).'); return; }
    const r = new FileReader();
    r.onload = async () => {
      const base64 = String(r.result).split(',')[1];
      setArchivo({ nombre: file.name, base64 });
      setError(''); setPrevia(null); setCargando(true);
      try { setPrevia(await importarCorreos({ nombre: file.name, archivo: base64, aplicar: false })); }
      catch (e) { setError(errorDe(e, 'No se pudo leer el archivo')); }
      finally { setCargando(false); }
    };
    r.readAsDataURL(file);
  };

  const aplicar = async () => {
    setCargando(true);
    try {
      const res = await importarCorreos({ nombre: archivo.nombre, archivo: archivo.base64, aplicar: true });
      toast(`Importado: ${res.personasNuevas.length} personas nuevas, ${res.correosNuevos.length} correos nuevos, ${res.actualizados.length} actualizados${res.clavesNuevas?.length ? `, ${res.clavesNuevas.length} contraseñas` : ''}`);
      onHecho(); onClose();
    } catch (e) { setError(errorDe(e, 'No se pudo importar')); setCargando(false); }
  };

  const etiquetaCampo = { estado: 'Estado', area: 'Área', equipo: 'Equipo', jerarquia: 'Jerarquía', nota: 'Nota', servicio_id: 'Servicio', oficina_id: 'Oficina', rol_servicio: 'Rol', ultimo_acceso: 'Último acceso' };

  return (
    <Modal titulo="Importar correos" onClose={onClose} ancho={720}>
      <div className="correos-importar">
        <p className="correos-ayuda">Acepta el Excel que exporta esta sección (con País oficina, Oficina, Área, Equipo, Jerarquía, Nombre, Correo, Proveedor, Dominio y País) o el CSV de usuarios exportado desde Zoho Mail. Antes de aplicar verás qué va a cambiar; nunca se borra nada.</p>
        <p className="correos-ayuda">
          <a className="btn btn-ghost" href="/plantillas/plantilla-importar-oficina.xlsx" download><Download size={14} /> Descargar plantilla</a>
          {' '}Para cargar una oficina completa: trae todas las columnas (incluida Contraseña, que se guarda cifrada) y una hoja con instrucciones.
        </p>
        <p className="correos-ayuda">¿Vas a subir agentes completos (con CRM, CROCO y VOISO)? Usa Ingresos y bajas › Subir agentes.</p>
        <label className="correos-archivo"
          onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); leer(e.dataTransfer.files[0]); }}>
          <Upload size={20} />
          <span>{archivo ? archivo.nombre : 'Arrastra el archivo aquí o haz clic para elegirlo'}</span>
          <input type="file" accept=".csv,.xlsx" onChange={e => leer(e.target.files[0])} />
        </label>
        {cargando && <div className="skeleton-bar" style={{ height: 80, borderRadius: 10 }} />}
        {error && <p className="correos-error">{error}</p>}
        {previa && !cargando && (
          <div className="correos-previa">
            <p><b>{previa.formato}</b> · {previa.filas} filas</p>
            <ul className="correos-previa-resumen">
              <li><b>{previa.personasNuevas.length}</b> personas nuevas</li>
              <li><b>{previa.correosNuevos.length}</b> correos nuevos</li>
              <li><b>{previa.actualizados.length}</b> con cambios</li>
              <li><b>{previa.sinCambios}</b> sin cambios</li>
              {previa.serviciosNuevos.length > 0 && <li><b>{previa.serviciosNuevos.length}</b> servicios nuevos: {previa.serviciosNuevos.join(', ')}</li>}
              {previa.oficinasNuevas.length > 0 && <li><b>{previa.oficinasNuevas.length}</b> oficinas nuevas: {previa.oficinasNuevas.join(', ')}</li>}
              {previa.clavesNuevas?.length > 0 && <li><b>{previa.clavesNuevas.length}</b> {previa.clavesNuevas.length === 1 ? 'contraseña se guardará cifrada' : 'contraseñas se guardarán cifradas'}</li>}
            </ul>
            {previa.errores.length > 0 && <div className="correos-error">{previa.errores.map(e => <div key={e}>{e}</div>)}</div>}
            <details open={previa.actualizados.length <= 15}>
              <summary>Ver detalle</summary>
              <div className="correos-previa-detalle">
                {previa.personasNuevas.length > 0 && <p><b>Nuevas:</b> {previa.personasNuevas.join(', ')}</p>}
                {previa.actualizados.map(a => (
                  <div key={a.nombre + a.correo}>
                    <b>{a.nombre}</b> <span className="mono">{a.correo}</span>
                    <ul>{a.cambios.map(c => <li key={c.campo}>{etiquetaCampo[c.campo] || c.campo}: {c.ant || '—'} → {c.nuevo}</li>)}</ul>
                  </div>
                ))}
              </div>
            </details>
            <div className="correos-form-pie">
              <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
              <button className="btn btn-primary" onClick={aplicar} disabled={!previa.personasNuevas.length && !previa.correosNuevos.length && !previa.actualizados.length && !previa.clavesNuevas?.length}>
                <Upload size={14} /> Aplicar importación
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

const CAMPO_HIST = {
  zoho: 'Zoho', gestor: 'Gestor (anterior)', asignacion: 'Asignación', liberado: 'Liberado',
  creacion: 'Alta', eliminacion: 'Baja', cuenta_creada: 'Pedido de correo', cuenta_eliminada: 'Correo quitado',
  importacion: 'Importación', clave: 'Clave', clave_vista: 'Clave vista', direccion: 'Correo', estado: 'Estado',
  servicio_id: 'Servicio', oficina_id: 'Oficina', nombre: 'Nombre', area: 'Área', equipo: 'Equipo', jerarquia: 'Jerarquía', nota: 'Nota',
  regla: 'Regla',
};

function PanelHistorial({ persona, onClose }) {
  const [filas, setFilas] = useState(null);
  useEffect(() => {
    getHistorialCorreos(persona ? { persona_id: persona.id, limit: 200 } : { limit: 150 }).then(setFilas).catch(() => setFilas([]));
  }, [persona]);
  return (
    <Modal titulo={persona ? `Historial · ${persona.nombre}` : 'Historial de correos'} onClose={onClose} ancho={680}>
      {filas === null ? <div className="skeleton-bar" style={{ height: 120 }} /> : filas.length === 0 ? (
        <p className="correos-ayuda">Sin cambios registrados todavía.</p>
      ) : (
        <ul className="correos-historial">
          {filas.map(h => (
            <li key={h.id} className={h.campo === 'clave_vista' ? 'correos-hist-clave' : ''}>
              <div className="correos-hist-top">
                {!persona && <b>{h.persona_nombre}</b>}
                <span className="chip-grupo">{CAMPO_HIST[h.campo] || h.campo}</span>
                <time>{new Date(h.created_at).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
              </div>
              <div className="correos-hist-cambio">
                {h.valor_ant && <span className="dash-feed-ant">{h.valor_ant}</span>}
                {h.valor_ant && h.valor_nuevo && ' → '}
                {h.valor_nuevo && <span>{h.valor_nuevo}</span>}
              </div>
              <small>por {h.usuario_nombre}</small>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
