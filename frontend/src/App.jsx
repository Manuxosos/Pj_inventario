import { useState, useEffect, lazy as reactLazy, Suspense } from 'react';
import { Routes, Route, Navigate, NavLink, Link, useNavigate, useLocation } from 'react-router-dom';
import { Sun, LayoutDashboard, ClipboardList, Users, CheckSquare, Ticket, Wallet, Monitor, LogOut, Armchair, Mail, Search, Building2, ShieldCheck, PanelLeftClose, PanelLeftOpen, Send, ListChecks, UserPlus, Scale, Network, Landmark, Workflow, Cpu, Hash, ScrollText, ListTodo, Eye, Zap } from 'lucide-react';
import Login from './components/Login';
import { getEdificios, getTareas, setEdificioActivo, getSolicitudesCatalogo, getColaTickets } from './api';
import Toast from './components/Toast';
import { hubDe } from './adminPestanas';
import { colorAgente } from './agenteColor';
import './App.css';

// Si se subió una versión nueva mientras la pestaña estaba abierta (o el
// navegador tenía guardada la página vieja), los archivos de la versión
// anterior ya no existen y el módulo no carga. En ese caso se recarga la
// página una vez para traer la versión nueva, en vez de quedar en blanco.
function lazy(importar) {
  return reactLazy(() => importar().then(
    (m) => { sessionStorage.removeItem('recargaPorVersion'); return m; },
    (err) => {
      if (!sessionStorage.getItem('recargaPorVersion')) {
        sessionStorage.setItem('recargaPorVersion', '1');
        window.location.reload();
        return new Promise(() => {});
      }
      throw err;
    },
  ));
}

// Carga diferida: cada pestaña (y sus dependencias pesadas, como recharts
// en Dashboard) se descarga recien cuando se necesita, en vez de ir toda
// junta en el bundle inicial.
const Inventario   = lazy(() => import('./components/inventario/Inventario'));
const FichaEquipo  = lazy(() => import('./components/inventario/FichaEquipo'));
const Pendientes   = lazy(() => import('./components/Pendientes'));
const Administracion = lazy(() => import('./components/Administracion'));
const Recorrido    = lazy(() => import('./components/Recorrido'));
const IngresoAgentes = lazy(() => import('./components/IngresoAgentes'));
const Dashboard    = lazy(() => import('./components/Dashboard'));
const Usuarios     = lazy(() => import('./components/Usuarios'));
const Tareas       = lazy(() => import('./components/Tareas'));
const ColaTickets  = lazy(() => import('./components/tickets/ColaTickets'));
const FichaTicket  = lazy(() => import('./components/tickets/FichaTicket'));
const Gastos       = lazy(() => import('./components/Gastos'));
const FichaAgente  = lazy(() => import('./components/FichaAgente'));
const Correos      = lazy(() => import('./components/Correos'));
const InicioGobernanza = lazy(() => import('./components/gobernanza/InicioGobernanza'));
const Organizacion = lazy(() => import('./components/gobernanza/Organizacion'));
const Politicas    = lazy(() => import('./components/gobernanza/Politicas'));
const ProcesosGob  = lazy(() => import('./components/gobernanza/ProcesosGob'));
const RiesgosControles = lazy(() => import('./components/gobernanza/RiesgosControles'));
const PlanAccion   = lazy(() => import('./components/gobernanza/PlanAccion'));
const InicioSistema = lazy(() => import('./components/sistema/InicioSistema'));
const Estandarizacion = lazy(() => import('./components/sistema/Estandarizacion'));
const RegistroTecnico = lazy(() => import('./components/sistema/RegistroTecnico'));
const Telegram     = lazy(() => import('./components/Telegram'));
const Catalogos    = lazy(() => import('./components/Catalogos'));
const GlobalSearch = lazy(() => import('./components/GlobalSearch'));
const BotonMagico  = lazy(() => import('./components/BotonMagico'));

const INACTIVIDAD_MS = 15 * 60 * 1000;
// El edificio elegido se recuerda en la pestaña del navegador para que
// recargar una sección (F5) no vuelva a "Todos los edificios".
const EDIFICIO_KEY = 'edificioSel';

function iniciales(nombre) {
  return nombre.trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
}

function getUserInfo() {
  const token = localStorage.getItem('token');
  if (!token) return null;
  try {
    return JSON.parse(atob(token.split('.')[1]));
  } catch {
    return null;
  }
}

// Dónde entra cada rol: credenciales a su cola, el IT a su edificio, el
// observador global a Reportes y el admin al mapa de edificios.
function inicioDe(u) {
  if (!u) return '/edificios';
  if (u.rol === 'credenciales') return '/tickets';
  if (u.rol === 'it' && u.edificio_id != null) return `/edificios/${u.edificio_id}`;
  if (u.rol === 'observador' && u.edificio_id == null) return '/dashboard';
  return '/edificios';
}

// "¿Qué haces aquí?": una línea por módulo para quien entra por primera vez
const GUIAS = [
  [/^\/(edificios|agentes)/, 'Recorre edificio › piso › mesa › agente. El color dice qué falta y el panel de la derecha, qué hacer.'],
  [/^\/(pendientes|tareas)/, 'Lo que te toca hoy, en orden. Termina lo de arriba primero.'],
  [/^\/ingresos/, 'Cada persona según su etapa: en proceso, activos, no tomados y bajas.'],
  [/^\/correos/, 'Crea los correos pedidos en las altas y suspende los de las bajas.'],
  [/^\/tickets/, 'Cola entre IT y Credenciales: el ticket de alta se activa solo cuando el correo ya fue creado.'],
  [/^\/(inventario|equipos)/, 'Solo consulta: los equipos se cargan al dar de alta un agente en Edificios 3D.'],
  [/^\/dashboard/, 'Números para mirar: toca una barra o tarjeta para ver esos equipos.'],
  [/^\/gastos/, 'Compras y suscripciones de IT, mes a mes.'],
  [/^\/boton-magico/, 'Estado en vivo de Action1 por número de serie y wipe remoto, equipo por equipo o edificio completo.'],
  [/^\/gobernanza/, 'El SGSI en capas: qué protegemos, cómo y qué falta para cumplir.'],
  [/^\/(usuarios|integraciones|catalogos|sistema)/, 'Quién entra al sistema, los avisos por Telegram y las listas de opciones.'],
];
const guiaDe = (path) => GUIAS.find(([rx]) => rx.test(path))?.[1] || '';

function leerEdificioGuardado() {
  const v = sessionStorage.getItem(EDIFICIO_KEY);
  const id = v ? parseInt(v) : null;
  setEdificioActivo(id);
  return id;
}

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [autenticado, setAutenticado] = useState(!!localStorage.getItem('token'));
  const [refresh] = useState(0);
  const [toast, setToast] = useState(null); // { message, type }
  const [buscadorAbierto, setBuscadorAbierto] = useState(false);
  // Versión nueva subida mientras la pestaña estaba abierta: se avisa para
  // recargar (la pestaña vieja sigue con el código anterior hasta recargar)
  const [nuevaVersion, setNuevaVersion] = useState(false);
  useEffect(() => {
    const actual = document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src');
    if (!actual) return; // modo desarrollo
    const revisar = () => fetch('/', { cache: 'no-store' }).then(r => r.text()).then(html => {
      const m = /\/assets\/index-[^"']+\.js/.exec(html);
      if (m && !actual.endsWith(m[0])) setNuevaVersion(true);
    }).catch(() => {});
    const cada = setInterval(revisar, 5 * 60 * 1000);
    const alVolver = () => { if (document.visibilityState === 'visible') revisar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => { clearInterval(cada); document.removeEventListener('visibilitychange', alVolver); };
  }, []);
  // Ventana a la que se le hizo clic afuera: se pregunta antes de cerrarla
  const [salirDe, setSalirDe] = useState(null);
  const [menuAbierto, setMenuAbierto] = useState(false);
  // Menú lateral: ancho o solo íconos (se recuerda). En pantallas angostas
  // siempre está en íconos y el botón lo despliega encima del contenido.
  const [colapsado, setColapsado] = useState(() => localStorage.getItem('menuColapsado2') === '1');
  const alternarMenu = () => {
    if (window.matchMedia('(max-width: 880px)').matches) { setMenuAbierto(m => !m); return; }
    setColapsado(c => { localStorage.setItem('menuColapsado2', c ? '0' : '1'); return !c; });
  };

  const userInfo = autenticado ? getUserInfo() : null;
  const inicio = inicioDe(userInfo);
  const rol      = userInfo?.rol || 'observador';
  // Encargado de credenciales: solo ve sus tickets (CRM, CROCO y VOISO)
  const esCredenciales = rol === 'credenciales';
  const esAdmin      = rol === 'admin';
  const esObservador = rol === 'observador';
  const esIT         = rol === 'it';
  // Observador: ve lo mismo que el admin (en su edificio si tiene uno fijo) sin cambiar nada
  const soloLectura  = esObservador;
  const puedeVerGobierno = esAdmin || esObservador;
  // Nivel en Correos (del token, solo para mostrar u ocultar menús; el
  // servidor lo vuelve a leer de la BD en cada petición): 'gerente' (todo),
  // 'gestor' (todos los edificios, sin dominios ni cuentas admin) o 'it' (el
  // IT de un edificio, limitado a su edificio). Tokens viejos: super_admin.
  const nivelCorreos = userInfo?.correos
    ?? (esAdmin && userInfo?.super_admin ? 'gerente' : rol === 'it' && userInfo?.edificio_id != null ? 'it' : null);
  const puedeCorreos = !!nivelCorreos || esObservador;
  // Botón Mágico (wipe remoto vía Action1): admin siempre, más quien tenga
  // puede_wipe marcado (cosmético acá; el servidor lo vuelve a revisar).
  const puedeBotonMagico = esAdmin || !!userInfo?.puede_wipe;
  // Alcance global (Fase 2): cuentas sin edificio_id fijo ven todos los
  // edificios y pueden elegir cuál mirar. Admin siempre es global; un
  // observador puede ser global (Santiago) o limitado a un solo edificio.
  const esGlobal     = !!userInfo && userInfo.edificio_id == null;
  const [edificios, setEdificios]   = useState([]);
  const [edificioSel, setEdificioSel] = useState(leerEdificioGuardado); // null = "Todos los edificios"


  // Ir a una sección. `filtros` viaja en el estado del historial, así el
  // Inventario abre filtrado desde el Dashboard y lo sigue estando al
  // recargar o al volver con el botón Atrás.
  const irA = (seccion, filtros = null) => {
    setMenuAbierto(false);
    navigate(`/${seccion}`, { state: { filtros } });
  };

  const handleDashboardNav = (filter) => irA('inventario', filter);

  // Todo equipo se abre en su ficha, dentro de su recorrido
  const handleOpenEquipo = (equipoId) => { setMenuAbierto(false); navigate(`/equipos/${equipoId}`); };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
  }, []);

  // Cualquier ventana emergente (.modal-overlay): un clic afuera ya no la
  // cierra de golpe, primero pregunta si quiere salir (se perdería lo escrito).
  // Se intercepta antes que React y, si confirma, se repite el clic.
  // - Si el clic empezó dentro (seleccionar texto y soltar afuera), no pasa nada.
  // - Los registros por pasos (FlujoGuiado) ya tienen su propia pregunta.
  // - El buscador (.sin-confirmar) se cierra directo: no hay nada que perder.
  useEffect(() => {
    let abajo = null;
    const alBajar = (e) => { abajo = e.target; };
    const alClic = (e) => {
      const ov = e.target;
      if (!(ov instanceof Element) || !ov.classList.contains('modal-overlay')) return;
      if (window.__salirConfirmado) { window.__salirConfirmado = false; return; }
      if (ov.classList.contains('sin-confirmar') || ov.querySelector('.ui-flujo')) return;
      e.stopPropagation(); e.preventDefault();
      if (abajo !== ov) return;
      setSalirDe(ov);
    };
    document.addEventListener('mousedown', alBajar, true);
    document.addEventListener('click', alClic, true);
    return () => { document.removeEventListener('mousedown', alBajar, true); document.removeEventListener('click', alClic, true); };
  }, []);
  // Escape también pregunta, en vez de cerrar
  useEffect(() => {
    if (!salirDe) return;
    const alTeclear = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setSalirDe(null); } };
    window.addEventListener('keydown', alTeclear, true);
    return () => window.removeEventListener('keydown', alTeclear, true);
  }, [salirDe]);
  const confirmarSalida = () => {
    const ov = salirDe;
    setSalirDe(null);
    if (ov?.isConnected) { window.__salirConfirmado = true; ov.click(); }
  };

  useEffect(() => {
    if (!autenticado) return;
    const onKey = (e) => {
      if (!esCredenciales && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setBuscadorAbierto(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [autenticado, esCredenciales]);

  // Los contadores del menú se refrescan al cambiar de sección (Edificios,
  // Tickets, Pendientes…), no en cada paso del recorrido Edificio › Piso › Mesa.
  const seccionActual = location.pathname.split('/')[1] || '';
  // Cualquier pantalla avisa con window.dispatchEvent(new Event('ot:refresh-badges'))
  // al crear un agente, cerrar un ticket o resolver una tarea
  const [avisos, setAvisos] = useState(0);
  useEffect(() => {
    const alAvisar = () => setAvisos(n => n + 1);
    window.addEventListener('ot:refresh-badges', alAvisar);
    return () => window.removeEventListener('ot:refresh-badges', alAvisar);
  }, []);

  // Contador de tareas abiertas junto a "Tareas" en el menú
  const [tareasAbiertas, setTareasAbiertas] = useState(0);
  useEffect(() => {
    if (!autenticado || esCredenciales) return;
    getTareas()
      .then(ts => setTareasAbiertas(ts.filter(t => t.estado === 'Pendiente' || t.estado === 'En curso').length))
      .catch(() => {});
  }, [autenticado, esCredenciales, seccionActual, refresh, edificioSel, avisos]);

  // Tickets sin cerrar, junto a "Tickets" en el menú
  const [ticketsAbiertos, setTicketsAbiertos] = useState(0);
  useEffect(() => {
    if (!autenticado) return;
    getColaTickets({ estado: 'abierto,en_curso,esperando' })
      .then(d => setTicketsAbiertos((d.tickets || []).length))
      .catch(() => {});
  }, [autenticado, seccionActual, refresh, edificioSel, avisos]);

  // Pedidos de valores nuevos para los catálogos (los hacen los IT)
  const [pedidosCatalogo, setPedidosCatalogo] = useState(0);
  useEffect(() => {
    if (!autenticado || !esAdmin) return;
    getSolicitudesCatalogo('pendiente').then(l => setPedidosCatalogo(l.length)).catch(() => {});
  }, [autenticado, esAdmin, seccionActual, refresh, avisos]);

  useEffect(() => {
    if (!esGlobal) return;
    getEdificios().then(setEdificios).catch(() => {});
  }, [esGlobal]);

  // Edificio en foco: Inventario, Tickets, Reportes y Gastos se filtran por él.
  // Se cambia desde el selector de la barra superior (null = todos) o al
  // entrar a un edificio del recorrido.
  const fijarEdificio = (id) => {
    setEdificioSel(id);
    setEdificioActivo(id);
    if (id == null) sessionStorage.removeItem(EDIFICIO_KEY);
    else sessionStorage.setItem(EDIFICIO_KEY, String(id));
  };
  const cambiarEdificio = (id) => {
    fijarEdificio(id);
    // Si se está recorriendo un edificio, se pasa al elegido (o a la lista)
    if (/^\/edificios\/\d+/.test(location.pathname)) navigate(id != null ? `/edificios/${id}` : '/edificios');
  };
  // Entrar a /edificios/:id lo deja en foco. Solo cuando la dirección cambia
  // de edificio: después el selector manda (ya no queda "atrapado").
  const edificioEnRuta = /^\/edificios\/(\d+)/.exec(location.pathname)?.[1];
  const idEnRuta = esGlobal && edificioEnRuta != null ? parseInt(edificioEnRuta) : null;
  const [idEnRutaPrevio, setIdEnRutaPrevio] = useState(undefined); // undefined: primera vez
  if (idEnRuta !== idEnRutaPrevio) {
    setIdEnRutaPrevio(idEnRuta);
    if (idEnRuta != null && idEnRuta !== edificioSel) fijarEdificio(idEnRuta);
  }

  // Logout automático por inactividad (15 min sin mouse/teclado/scroll).
  useEffect(() => {
    if (!autenticado) return;
    let timeoutId;
    const cerrarPorInactividad = () => {
      localStorage.removeItem('token');
      sessionStorage.setItem('sesionExpirada', 'inactividad');
      setAutenticado(false);
    };
    const reiniciarTimer = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(cerrarPorInactividad, INACTIVIDAD_MS);
    };
    const eventos = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];
    eventos.forEach(e => window.addEventListener(e, reiniciarTimer));
    reiniciarTimer();
    return () => {
      clearTimeout(timeoutId);
      eventos.forEach(e => window.removeEventListener(e, reiniciarTimer));
    };
  }, [autenticado]);

  // Al iniciar sesión cada rol entra donde trabaja
  if (!autenticado) {
    return <Login onLogin={() => { setAutenticado(true); navigate(inicioDe(getUserInfo()), { replace: true }); }} />;
  }

  const handleLogout = () => {
    localStorage.removeItem('token');
    sessionStorage.removeItem(EDIFICIO_KEY);
    setEdificioActivo(null);
    setEdificioSel(null);
    setAutenticado(false);
  };

  const showToast = (message, type = 'success') => setToast({ message, type });

  const navClass = ({ isActive }) => `nav-tab ${isActive ? 'active' : ''}`;
  const cerrarMenu = () => setMenuAbierto(false);

  const userBadge = userInfo && (
    <div className="user-badge">
      <div
        className="user-badge-avatar"
        style={{ '--avatar-color': colorAgente() }}
      >
        {iniciales(userInfo.nombre || userInfo.usuario)}
      </div>
      <div>
        <div className="user-badge-name">{userInfo.nombre || userInfo.usuario}</div>
        <div className="user-badge-rol">{rol}</div>
      </div>
    </div>
  );

  // Menú en tres bloques con nombres de todos los días. Nada importante queda
  // escondido: cada módulo que se usa a diario tiene su entrada visible.
  const en = (...rutas) => rutas.some(r => location.pathname === r || location.pathname.startsWith(`${r}/`));
  const miEdificio = esIT && userInfo?.edificio_id != null ? `/edificios/${userInfo.edificio_id}` : '/edificios';
  const GRUPOS = [
    { titulo: 'Operación', items: [
      { to: miEdificio, icono: Building2, label: esIT ? 'Mi edificio 3D' : 'Edificios 3D', activo: en('/edificios', '/agentes') },
      { to: '/pendientes', icono: ListTodo, label: 'Pendientes', badge: tareasAbiertas, activo: en('/pendientes', '/tareas') },
      { to: '/ingresos', icono: UserPlus, label: 'Ingresos y bajas' },
      { to: '/correos', icono: Mail, label: 'Correos', ver: puedeCorreos },
      { to: '/tickets', icono: Ticket, label: 'Tickets', badge: ticketsAbiertos, activo: en('/tickets') },
    ] },
    { titulo: 'Activos y números', items: [
      { to: '/inventario', icono: ClipboardList, label: 'Inventario', activo: en('/inventario', '/equipos') },
      { to: '/dashboard', icono: LayoutDashboard, label: 'Reportes', ver: esAdmin || esObservador },
      { to: '/gastos', icono: Wallet, label: 'Gastos' },
      { to: '/boton-magico', icono: Zap, label: 'Botón Mágico', ver: puedeBotonMagico },
    ] },
    { titulo: 'Gobierno y sistema', ver: puedeVerGobierno, items: [
      { to: '/gobernanza', icono: Scale, label: 'Gobernanza 3D', activo: hubDe(location.pathname) === 'gobierno' },
      { to: '/usuarios', icono: Users, label: 'Usuarios y sistema', activo: hubDe(location.pathname) === 'sistema', badge: esAdmin ? pedidosCatalogo : 0 },
    ] },
  ];
  // El encargado de credenciales solo trabaja en Tickets
  const grupos = esCredenciales
    ? [{ items: [{ to: '/tickets', icono: Ticket, label: 'Tickets', badge: ticketsAbiertos, activo: en('/tickets') }] }]
    : GRUPOS.filter(g => g.ver !== false).map(g => ({ ...g, items: g.items.filter(it => it.ver !== false) }));

  const sidebar = (
    <>
      <aside className={`app-sidebar ${colapsado ? 'colapsada' : ''} ${menuAbierto ? 'app-sidebar-abierta' : ''}`}>
        <div className="sidebar-cabeza">
          <Link to={inicioDe(userInfo)} className="sidebar-brand" onClick={cerrarMenu} title="OfficeTech">
            <Monitor size={24} color="var(--neon-cyan)" />
            <h1>OfficeTech</h1>
          </Link>
          <button className="sidebar-toggle" onClick={alternarMenu}
            aria-label="Mostrar u ocultar los nombres del menú" title="Mostrar u ocultar los nombres del menú">
            <PanelLeftOpen size={17} className="ico-abrir" /><PanelLeftClose size={17} className="ico-cerrar" />
          </button>
        </div>

        <nav className="sidebar-nav">
          {grupos.map((g, k) => (
            <div key={g.titulo || k} className="sidebar-grupo">
              {g.titulo && <span className="sidebar-grupo-label">{g.titulo}</span>}
              {g.items.map(({ to, icono: Icono, label, badge, activo }) => (
                <NavLink key={label} to={to} className={({ isActive }) => navClass({ isActive: activo ?? isActive })} title={label} onClick={cerrarMenu}
                  state={to === '/inventario' ? { filtros: null } : undefined}>
                  <Icono size={16} /> <span className="nav-txt">{label}</span>
                  {badge > 0 && <span className="nav-badge" aria-label={`${badge} pendientes`}>{badge}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      {menuAbierto && <div className="sidebar-overlay" onClick={cerrarMenu} />}
    </>
  );

  const SECCIONES = {
    '/pendientes': [ListTodo, 'Pendientes'], '/edificios': [Building2, 'Edificios'], '/ingresos': [UserPlus, 'Ingresos y bajas'], '/tareas': [CheckSquare, 'Tareas'], '/tickets': [Ticket, 'Tickets'],
    '/inventario': [ClipboardList, 'Inventario'], '/correos': [Mail, 'Correos'],
    '/dashboard': [LayoutDashboard, 'Reportes'], '/gastos': [Wallet, 'Gastos'], '/boton-magico': [Zap, 'Botón Mágico'],
    '/catalogos': [ListChecks, 'Catálogos'], '/usuarios': [Users, 'Accesos'], '/integraciones': [Send, 'Integraciones'], '/gobernanza': [Scale, 'Gobernanza'], '/gobernanza/organizacion': [Network, 'Organización'], '/gobernanza/politicas': [Landmark, 'Políticas'], '/gobernanza/procesos': [Workflow, 'Procesos'], '/gobernanza/riesgos': [ShieldCheck, 'Riesgos y controles'], '/gobernanza/plan': [ListChecks, 'Plan de acción'], '/sistema': [Cpu, 'Sistema'], '/sistema/estandarizacion': [Hash, 'Estandarización e importación'], '/sistema/registro': [ScrollText, 'Registro técnico'],
  };
  const [IconoSeccion, nombreSeccion] = SECCIONES[location.pathname]
    || (location.pathname.startsWith('/agentes/') ? [Armchair, 'Ficha del agente']
      : location.pathname.startsWith('/edificios/') ? [Building2, 'Edificios']
      : location.pathname.startsWith('/tickets/') ? [Ticket, 'Ticket']
      : location.pathname.startsWith('/equipos/') ? [ClipboardList, 'Ficha del equipo'] : [Sun, '']);

  const topbar = (
    <header className="app-topbar">
      <div className="topbar-izq">
        <span className="topbar-seccion"><IconoSeccion size={16} /> {nombreSeccion}</span>
        {/* ¿Qué haces aquí? Una línea para quien entra por primera vez */}
        {guiaDe(location.pathname) && <span className="topbar-guia" title={guiaDe(location.pathname)}>{guiaDe(location.pathname)}</span>}
      </div>

      {!esCredenciales && <button className="topbar-buscar" onClick={() => setBuscadorAbierto(true)} aria-label="Buscar (Ctrl+K)">
        <Search size={15} />
        <span>Buscar cédula, agente, equipo o correo…</span>
        <kbd>Ctrl K</kbd>
      </button>}

      <div className="app-topbar-right">
        {esGlobal && (
          <label className="topbar-edificio" title="Edificio en foco: filtra Inventario, Tickets, Gastos y Reportes">
            <Building2 size={14} aria-hidden="true" />
            <select value={edificioSel ?? ''} aria-label="Edificio en foco"
              onChange={(e) => cambiarEdificio(e.target.value === '' ? null : parseInt(e.target.value))}>
              <option value="">Todos los edificios</option>
              {edificioSel != null && !edificios.some(e => e.id === edificioSel) && <option value={edificioSel}>Edificio</option>}
              {edificios.map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
            </select>
          </label>
        )}
        {soloLectura && <span className="topbar-lectura" title="Puedes ver todo, pero no cambiar nada"><Eye size={13} /> Solo lectura</span>}
        {userBadge}
        <button className="btn-icon-neon" onClick={handleLogout} title="Cerrar sesión" aria-label="Cerrar sesión">
          <LogOut size={16} />
        </button>
      </div>
    </header>
  );

  // Cada sección vive en su propia dirección, con la barra lateral y la
  // barra superior angosta. "Hoy" (/inicio) también: es la entrada al
  // sistema y desde ahí se salta a cualquier módulo.
  const seccion = (contenido) => (
    <div className={`app-shell ${soloLectura ? 'solo-lectura' : ''}`}>
      {sidebar}
      <div className="app-content">
        {topbar}
        <main className="app-main">
          {/* Cambiar el edificio en foco vuelve a cargar la pantalla con el filtro nuevo */}
          <div key={`${location.key}|${edificioSel ?? 'todos'}`} className="tab-fade">
            <Suspense fallback={<div className="tab-suspense-fallback">Cargando…</div>}>
              {contenido}
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );

  // Módulos con pestañas internas: mismo marco, con su barra de pestañas
  const adm = (contenido) => seccion(<Administracion>{contenido}</Administracion>);

  // El encargado de credenciales trabaja solo en Tickets
  const rutas = esCredenciales ? (
    <Routes>
      <Route path="/tickets" element={seccion(<ColaTickets rol={rol} miId={userInfo?.id} refresh={refresh} showToast={showToast} />)} />
      <Route path="/tickets/:id" element={seccion(<FichaTicket rol={rol} miId={userInfo?.id} showToast={showToast} />)} />
      <Route path="*" element={<Navigate to="/tickets" replace />} />
    </Routes>
  ) : null;

  return (
    <div className="app">
      {rutas || <Routes>
        {/* Recorrido: Edificios › Edificio › Piso › Mesa (la ficha del agente es /agentes/:id) */}
        {['/edificios', '/edificios/:edificioId', '/edificios/:edificioId/pisos/:piso', '/edificios/:edificioId/pisos/:piso/mesas/:mesa'].map(path => (
          <Route key={path} path={path} element={seccion(<Recorrido refresh={refresh} puedeCorreos={puedeCorreos} soloLectura={soloLectura} showToast={showToast} />)} />
        ))}
        <Route path="/ingresos" element={seccion(<IngresoAgentes rol={rol} refresh={refresh} showToast={showToast} />)} />
        <Route path="/entrada" element={<Navigate to="/edificios" replace />} />
        <Route path="/agentes" element={<Navigate to="/edificios" replace />} />
        <Route path="/pendientes" element={adm(
          <Pendientes userInfo={userInfo} rol={rol} esAdmin={esAdmin} puedeCorreos={puedeCorreos} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/inicio" element={<Navigate to="/pendientes" replace />} />
        <Route path="/dashboard" element={!(esAdmin || esObservador) ? <Navigate to={inicio} replace /> : seccion(
          <Dashboard
            onNavigate={handleDashboardNav}
            onOpenEquipo={handleOpenEquipo}
            refresh={refresh}
            rol={rol}
            esGlobal={esGlobal}
            edificioSel={edificioSel}
          />
        )} />
        <Route path="/inventario" element={seccion(
          <Inventario refresh={refresh} rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} showToast={showToast}
            externalFilters={location.state?.filtros ?? null} />
        )} />
        <Route path="/equipos/:id" element={seccion(<FichaEquipo showToast={showToast} rol={rol} refresh={refresh} />)} />
        <Route path="/tareas" element={adm(<Tareas rol={rol} miId={userInfo?.id} refresh={refresh} />)} />
        <Route path="/tickets" element={seccion(<ColaTickets rol={rol} miId={userInfo?.id} refresh={refresh} showToast={showToast} />)} />
        <Route path="/tickets/:id" element={seccion(<FichaTicket rol={rol} miId={userInfo?.id} showToast={showToast} />)} />
        <Route path="/gastos" element={seccion(
          <Gastos rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/boton-magico" element={
          puedeBotonMagico ? seccion(
            <BotonMagico esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} showToast={showToast} />
          ) : <Navigate to={inicio} replace />
        } />
        <Route path="/bajas" element={<Navigate to="/inventario" replace state={{ filtros: { vista: 'baja' } }} />} />
        <Route path="/agentes/:id" element={seccion(
          <FichaAgente showToast={showToast} onOpenEquipo={handleOpenEquipo} puedeCorreos={puedeCorreos} />
        )} />
        <Route path="/correos" element={
          puedeCorreos ? seccion(<Correos showToast={showToast} />) : <Navigate to={inicio} replace />
        } />
        <Route path="/usuarios" element={
          puedeVerGobierno ? adm(<Usuarios miId={userInfo?.id} refresh={refresh} />) : <Navigate to={inicio} replace />
        } />
        <Route path="/integraciones" element={
          puedeVerGobierno ? adm(<Telegram showToast={showToast} />) : <Navigate to={inicio} replace />
        } />
        <Route path="/catalogos" element={
          puedeVerGobierno ? adm(<Catalogos showToast={showToast} />) : <Navigate to={inicio} replace />
        } />
        {/* Gobernanza y Usuarios y sistema: admin (y el observador, solo lectura) */}
        <Route path="/gobernanza" element={puedeVerGobierno ? adm(<InicioGobernanza />) : <Navigate to={inicio} replace /> } />
        <Route path="/gobernanza/organizacion" element={puedeVerGobierno ? adm(<Organizacion showToast={showToast} />) : <Navigate to={inicio} replace /> } />
        <Route path="/gobernanza/politicas" element={puedeVerGobierno ? adm(<Politicas showToast={showToast} />) : <Navigate to={inicio} replace /> } />
        <Route path="/gobernanza/procesos" element={puedeVerGobierno ? adm(<ProcesosGob showToast={showToast} />) : <Navigate to={inicio} replace /> } />
        <Route path="/gobernanza/riesgos" element={puedeVerGobierno ? adm(<RiesgosControles showToast={showToast} />) : <Navigate to={inicio} replace /> } />
        <Route path="/gobernanza/plan" element={puedeVerGobierno ? adm(<PlanAccion showToast={showToast} />) : <Navigate to={inicio} replace /> } />
        <Route path="/sistema" element={puedeVerGobierno ? adm(<InicioSistema />) : <Navigate to={inicio} replace /> } />
        <Route path="/sistema/estandarizacion" element={puedeVerGobierno ? adm(<Estandarizacion showToast={showToast} />) : <Navigate to={inicio} replace /> } />
        <Route path="/sistema/registro" element={puedeVerGobierno ? adm(<RegistroTecnico />) : <Navigate to={inicio} replace /> } />
        <Route path="/sgsi" element={<Navigate to="/gobernanza/organizacion" replace />} />
        <Route path="/seguridad" element={<Navigate to="/gobernanza/riesgos" replace />} />
        <Route path="/procesos" element={<Navigate to="/gobernanza/procesos" replace state={location.state} />} />
        {/* Lo desconocido vuelve al inicio de cada rol */}
        <Route path="*" element={<Navigate to={inicio} replace />} />
      </Routes>}

      {nuevaVersion && (
        <div className="aviso-version" role="status">
          <span>Hay una versión nueva del sistema. Guarda lo que estés haciendo y actualiza.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>Actualizar</button>
        </div>
      )}

      {salirDe && (
        <div className="salir-overlay" role="alertdialog" aria-label="¿Salir de esta ventana?">
          <div className="salir-caja">
            <b>¿Salir de esta ventana?</b>
            <p>Lo que escribiste y no guardaste se pierde.</p>
            <div className="salir-acciones">
              <button type="button" className="btn btn-primary btn-sm" autoFocus onClick={() => setSalirDe(null)}>Seguir aquí</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={confirmarSalida}>Salir sin guardar</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
      )}

      {buscadorAbierto && (
        <Suspense fallback={null}>
          <GlobalSearch
            onClose={() => setBuscadorAbierto(false)}
            onOpenEquipo={handleOpenEquipo}
            onGoToTab={(t) => irA(t)}
          />
        </Suspense>
      )}
    </div>
  );
}
