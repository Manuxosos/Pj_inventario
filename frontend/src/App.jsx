import { useState, useEffect, lazy as reactLazy, Suspense } from 'react';
import { Routes, Route, Navigate, NavLink, Link, useNavigate, useLocation } from 'react-router-dom';
import { Sun, LayoutDashboard, ClipboardList, Users, CheckSquare, Ticket, Wallet, Monitor, LogOut, Armchair, Mail, Search, Building2, ShieldCheck, PanelLeftClose, PanelLeftOpen, Send, ListChecks, UserPlus, Scale, Network, Landmark, Workflow, Cpu, Hash, ScrollText, ListTodo, Settings } from 'lucide-react';
import Login from './components/Login';
import { getEdificios, getTareas, setEdificioActivo, getSolicitudesCatalogo, getColaTickets } from './api';
import Toast from './components/Toast';
import { pestanaDe } from './adminPestanas';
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
  const [menuAbierto, setMenuAbierto] = useState(false);
  // Menú lateral: ancho o solo íconos (se recuerda). En pantallas angostas
  // siempre está en íconos y el botón lo despliega encima del contenido.
  const [colapsado, setColapsado] = useState(() => localStorage.getItem('menuColapsado2') === '1');
  const alternarMenu = () => {
    if (window.matchMedia('(max-width: 880px)').matches) { setMenuAbierto(m => !m); return; }
    setColapsado(c => { localStorage.setItem('menuColapsado2', c ? '0' : '1'); return !c; });
  };

  const userInfo = autenticado ? getUserInfo() : null;
  const rol      = userInfo?.rol || 'observador';
  // Encargado de credenciales: solo ve sus tickets (CRM, CROCO y Voiso)
  const esCredenciales = rol === 'credenciales';
  const esAdmin      = rol === 'admin';
  // Nivel en Correos (del token, solo para mostrar u ocultar menús; el
  // servidor lo vuelve a leer de la BD en cada petición): 'gerente' (todo),
  // 'gestor' (todos los edificios, sin dominios ni cuentas admin) o 'it' (el
  // IT de un edificio, limitado a su edificio). Tokens viejos: super_admin.
  const nivelCorreos = userInfo?.correos
    ?? (esAdmin && userInfo?.super_admin ? 'gerente' : rol === 'it' && userInfo?.edificio_id != null ? 'it' : null);
  const puedeCorreos = !!nivelCorreos;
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

  // Contador de tareas abiertas junto a "Tareas" en el menú
  const [tareasAbiertas, setTareasAbiertas] = useState(0);
  useEffect(() => {
    if (!autenticado || esCredenciales) return;
    getTareas()
      .then(ts => setTareasAbiertas(ts.filter(t => t.estado === 'Pendiente' || t.estado === 'En curso').length))
      .catch(() => {});
  }, [autenticado, esCredenciales, seccionActual, refresh, edificioSel]);

  // Tickets sin cerrar, junto a "Tickets" en el menú
  const [ticketsAbiertos, setTicketsAbiertos] = useState(0);
  useEffect(() => {
    if (!autenticado) return;
    getColaTickets({ estado: 'abierto,en_curso,esperando' })
      .then(d => setTicketsAbiertos((d.tickets || []).length))
      .catch(() => {});
  }, [autenticado, seccionActual, refresh, edificioSel]);

  // Pedidos de valores nuevos para los catálogos (los hacen los IT)
  const [pedidosCatalogo, setPedidosCatalogo] = useState(0);
  useEffect(() => {
    if (!autenticado || !esAdmin) return;
    getSolicitudesCatalogo('pendiente').then(l => setPedidosCatalogo(l.length)).catch(() => {});
  }, [autenticado, esAdmin, seccionActual, refresh]);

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

  // Al iniciar sesión siempre se entra por la página de Inicio.
  if (!autenticado) {
    return <Login onLogin={() => { setAutenticado(true); navigate('/edificios', { replace: true }); }} />;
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

  // Menú de cinco entradas: todo lo demás vive dentro de ellas (las fichas
  // del edificio, del agente y del equipo; las pestañas de Administración).
  const enAdmin = !!pestanaDe(location.pathname);
  const MENU = [
    { to: '/edificios', icono: Building2, label: 'Edificios' },
    { to: '/pendientes', icono: ListTodo, label: 'Pendientes', badge: tareasAbiertas, activo: ['/pendientes', '/tareas'].some(r => location.pathname === r || location.pathname.startsWith(`${r}/`)) },
    { to: '/tickets', icono: Ticket, label: 'Tickets', badge: ticketsAbiertos, activo: location.pathname === '/tickets' || location.pathname.startsWith('/tickets/') },
    { to: '/inventario', icono: ClipboardList, label: 'Inventario', activo: location.pathname === '/inventario' || location.pathname.startsWith('/equipos/') },
    { to: '/correos', icono: Mail, label: 'Correos', ver: puedeCorreos },
    { to: esAdmin ? '/gobernanza' : '/gastos', icono: esAdmin ? Settings : Wallet, label: esAdmin ? 'Administración' : 'Gastos y reportes', activo: enAdmin, badge: esAdmin ? pedidosCatalogo : 0 },
  ];

  const sidebar = (
    <>
      <aside className={`app-sidebar ${colapsado ? 'colapsada' : ''} ${menuAbierto ? 'app-sidebar-abierta' : ''}`}>
        <div className="sidebar-cabeza">
          <Link to="/edificios" className="sidebar-brand" onClick={cerrarMenu} title="OfficeTech">
            <Monitor size={24} color="var(--neon-cyan)" />
            <h1>OfficeTech</h1>
          </Link>
          <button className="sidebar-toggle" onClick={alternarMenu}
            aria-label="Mostrar u ocultar los nombres del menú" title="Mostrar u ocultar los nombres del menú">
            <PanelLeftOpen size={17} className="ico-abrir" /><PanelLeftClose size={17} className="ico-cerrar" />
          </button>
        </div>

        <nav className="sidebar-nav">
          {MENU.filter(it => it.ver !== false && (!esCredenciales || it.to === '/tickets')).map(({ to, icono: Icono, label, badge, activo }) => (
            <NavLink key={label} to={to} className={({ isActive }) => navClass({ isActive: activo ?? isActive })} title={label} onClick={cerrarMenu}
              state={to === '/inventario' ? { filtros: null } : undefined}>
              <Icono size={16} /> <span className="nav-txt">{label}</span>
              {badge > 0 && <span className="nav-badge" aria-label={`${badge} pendientes`}>{badge}</span>}
            </NavLink>
          ))}
        </nav>
      </aside>
      {menuAbierto && <div className="sidebar-overlay" onClick={cerrarMenu} />}
    </>
  );

  const SECCIONES = {
    '/pendientes': [ListTodo, 'Pendientes'], '/edificios': [Building2, 'Edificios'], '/ingresos': [UserPlus, 'Ingresos y bajas'], '/tareas': [CheckSquare, 'Tareas'], '/tickets': [Ticket, 'Tickets'],
    '/inventario': [ClipboardList, 'Inventario'], '/correos': [Mail, 'Correos'],
    '/dashboard': [LayoutDashboard, 'Reportes'], '/gastos': [Wallet, 'Gastos'],
    '/catalogos': [ListChecks, 'Catálogos'], '/usuarios': [Users, 'Accesos'], '/integraciones': [Send, 'Integraciones'], '/gobernanza': [Scale, 'Gobernanza'], '/gobernanza/organizacion': [Network, 'Organización'], '/gobernanza/politicas': [Landmark, 'Políticas'], '/gobernanza/procesos': [Workflow, 'Procesos'], '/gobernanza/riesgos': [ShieldCheck, 'Riesgos y controles'], '/gobernanza/plan': [ListChecks, 'Plan de acción'], '/sistema': [Cpu, 'Sistema'], '/sistema/estandarizacion': [Hash, 'Estandarización e importación'], '/sistema/registro': [ScrollText, 'Registro técnico'],
  };
  const pestana = pestanaDe(location.pathname);
  const [IconoSeccion, nombreSeccion] = SECCIONES[location.pathname]
    || (pestana ? [Settings, esAdmin ? `Administración · ${pestana[1]}` : pestana[1]] : null)
    || (location.pathname.startsWith('/agentes/') ? [Armchair, 'Ficha del agente']
      : location.pathname.startsWith('/edificios/') ? [Building2, 'Edificios']
      : location.pathname.startsWith('/tickets/') ? [Ticket, 'Ticket']
      : location.pathname.startsWith('/equipos/') ? [ClipboardList, 'Ficha del equipo'] : [Sun, '']);

  const topbar = (
    <header className="app-topbar">
      <div className="topbar-izq">
        <span className="topbar-seccion"><IconoSeccion size={16} /> {nombreSeccion}</span>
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
    <div className="app-shell">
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

  // Pestañas de Administración: mismo marco, con su barra de pestañas
  const adm = (contenido) => seccion(<Administracion esAdmin={esAdmin}>{contenido}</Administracion>);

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
          <Route key={path} path={path} element={seccion(<Recorrido refresh={refresh} puedeCorreos={puedeCorreos} showToast={showToast} />)} />
        ))}
        <Route path="/ingresos" element={seccion(<IngresoAgentes rol={rol} refresh={refresh} showToast={showToast} />)} />
        <Route path="/entrada" element={<Navigate to="/edificios" replace />} />
        <Route path="/agentes" element={<Navigate to="/edificios" replace />} />
        <Route path="/pendientes" element={seccion(
          <Pendientes userInfo={userInfo} rol={rol} esAdmin={esAdmin} puedeCorreos={puedeCorreos} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/inicio" element={<Navigate to="/pendientes" replace />} />
        <Route path="/dashboard" element={adm(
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
        <Route path="/tareas" element={seccion(<Tareas rol={rol} miId={userInfo?.id} refresh={refresh} />)} />
        <Route path="/tickets" element={seccion(<ColaTickets rol={rol} miId={userInfo?.id} refresh={refresh} showToast={showToast} />)} />
        <Route path="/tickets/:id" element={seccion(<FichaTicket rol={rol} miId={userInfo?.id} showToast={showToast} />)} />
        <Route path="/gastos" element={adm(
          <Gastos rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/bajas" element={<Navigate to="/inventario" replace state={{ filtros: { vista: 'baja' } }} />} />
        <Route path="/agentes/:id" element={seccion(
          <FichaAgente showToast={showToast} onOpenEquipo={handleOpenEquipo} puedeCorreos={puedeCorreos} />
        )} />
        <Route path="/correos" element={
          puedeCorreos ? seccion(<Correos showToast={showToast} />) : <Navigate to="/pendientes" replace />
        } />
        <Route path="/usuarios" element={
          esAdmin ? adm(<Usuarios miId={userInfo?.id} refresh={refresh} />) : <Navigate to="/pendientes" replace />
        } />
        <Route path="/integraciones" element={
          esAdmin ? adm(<Telegram showToast={showToast} />) : <Navigate to="/pendientes" replace />
        } />
        <Route path="/catalogos" element={
          esAdmin ? adm(<Catalogos showToast={showToast} />) : <Navigate to="/pendientes" replace />
        } />
        {/* Gobernanza y Sistema: solo admin */}
        <Route path="/gobernanza" element={esAdmin ? adm(<InicioGobernanza />) : <Navigate to="/pendientes" replace />} />
        <Route path="/gobernanza/organizacion" element={esAdmin ? adm(<Organizacion showToast={showToast} />) : <Navigate to="/pendientes" replace />} />
        <Route path="/gobernanza/politicas" element={esAdmin ? adm(<Politicas showToast={showToast} />) : <Navigate to="/pendientes" replace />} />
        <Route path="/gobernanza/procesos" element={esAdmin ? adm(<ProcesosGob showToast={showToast} />) : <Navigate to="/pendientes" replace />} />
        <Route path="/gobernanza/riesgos" element={esAdmin ? adm(<RiesgosControles showToast={showToast} />) : <Navigate to="/pendientes" replace />} />
        <Route path="/gobernanza/plan" element={esAdmin ? adm(<PlanAccion showToast={showToast} />) : <Navigate to="/pendientes" replace />} />
        <Route path="/sistema" element={esAdmin ? adm(<InicioSistema />) : <Navigate to="/pendientes" replace />} />
        <Route path="/sistema/estandarizacion" element={esAdmin ? adm(<Estandarizacion showToast={showToast} />) : <Navigate to="/pendientes" replace />} />
        <Route path="/sistema/registro" element={esAdmin ? adm(<RegistroTecnico />) : <Navigate to="/pendientes" replace />} />
        <Route path="/sgsi" element={<Navigate to="/gobernanza/organizacion" replace />} />
        <Route path="/seguridad" element={<Navigate to="/gobernanza/riesgos" replace />} />
        <Route path="/procesos" element={<Navigate to="/gobernanza/procesos" replace state={location.state} />} />
        {/* Se entra siempre por el recorrido de edificios */}
        <Route path="*" element={<Navigate to="/edificios" replace />} />
      </Routes>}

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
