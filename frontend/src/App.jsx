import { useState, useEffect, useLayoutEffect, lazy as reactLazy, Suspense } from 'react';
import { Routes, Route, Navigate, NavLink, Link, useNavigate, useLocation } from 'react-router-dom';
import { Sun, LayoutDashboard, ClipboardList, Users, CheckSquare, Ticket, Wallet, Ban, PlusCircle, Monitor, LogOut, Armchair, Mail, Search, Building2, ShieldCheck, PanelLeftClose, PanelLeftOpen, Send, ListChecks, UserPlus, Scale, Network, Landmark, Workflow, Cpu, Hash, ScrollText } from 'lucide-react';
import Login from './components/Login';
import { getEquipo, getEdificios, getTareas, setEdificioActivo, getSolicitudesCatalogo } from './api';
import Toast from './components/Toast';
import { colorAgente } from './agenteColor';
import { desarmar, vigilarArmado, PIEZAS_PAGINA } from './animacion3d';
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
const EquiposList  = lazy(() => import('./components/EquiposList'));
const EquipoModal  = lazy(() => import('./components/EquipoModal'));
const Hoy          = lazy(() => import('./components/Hoy'));
const Recorrido    = lazy(() => import('./components/Recorrido'));
const IngresoAgentes = lazy(() => import('./components/IngresoAgentes'));
const Dashboard    = lazy(() => import('./components/Dashboard'));
const Usuarios     = lazy(() => import('./components/Usuarios'));
const Tareas       = lazy(() => import('./components/Tareas'));
const ColaTickets  = lazy(() => import('./components/tickets/ColaTickets'));
const FichaTicket  = lazy(() => import('./components/tickets/FichaTicket'));
const Gastos       = lazy(() => import('./components/Gastos'));
const Bajas        = lazy(() => import('./components/Bajas'));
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
  const [modal, setModal] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [toast, setToast] = useState(null); // { message, type }
  const [buscadorAbierto, setBuscadorAbierto] = useState(false);
  const [menuAbierto, setMenuAbierto] = useState(false);
  // Menú lateral: ancho o solo íconos (se recuerda). En pantallas angostas
  // siempre está en íconos y el botón lo despliega encima del contenido.
  const [colapsado, setColapsado] = useState(() => localStorage.getItem('menuColapsado') === '1');
  const alternarMenu = () => {
    if (window.matchMedia('(max-width: 880px)').matches) { setMenuAbierto(m => !m); return; }
    setColapsado(c => { localStorage.setItem('menuColapsado', c ? '0' : '1'); return !c; });
  };

  const userInfo = autenticado ? getUserInfo() : null;
  const rol      = userInfo?.rol || 'observador';
  const puedeEditar  = rol === 'admin' || rol === 'it';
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

  const enInventario = location.pathname === '/inventario';

  // Ir a una sección. `filtros` viaja en el estado del historial, así el
  // Inventario abre filtrado desde el Dashboard y lo sigue estando al
  // recargar o al volver con el botón Atrás.
  const irA = (seccion, filtros = null) => {
    setMenuAbierto(false);
    navigate(`/${seccion}`, { state: { filtros } });
  };

  const handleDashboardNav = (filter) => irA('inventario', filter);

  const handleOpenEquipo = async (equipoId) => {
    try {
      const equipo = await getEquipo(equipoId);
      setModal({ mode: 'view', equipo });
    } catch {
      showToast('No se pudo abrir el equipo', 'error');
    }
  };

  // Al entrar a una sección, sus bloques se arman como holograma (también los
  // que llegan después, cuando responde el servidor).
  useLayoutEffect(() => vigilarArmado(document.querySelector('.app-main')), [location.key]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
  }, []);

  useEffect(() => {
    if (!autenticado) return;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setBuscadorAbierto(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [autenticado]);

  // Contador de tareas abiertas junto a "Tareas" en el menú
  const [tareasAbiertas, setTareasAbiertas] = useState(0);
  useEffect(() => {
    if (!autenticado) return;
    getTareas()
      .then(ts => setTareasAbiertas(ts.filter(t => t.estado === 'Pendiente' || t.estado === 'En curso').length))
      .catch(() => {});
  }, [autenticado, location.pathname, refresh, edificioSel]);

  // Pedidos de valores nuevos para los catálogos (los hacen los IT)
  const [pedidosCatalogo, setPedidosCatalogo] = useState(0);
  useEffect(() => {
    if (!autenticado || !esAdmin) return;
    getSolicitudesCatalogo('pendiente').then(l => setPedidosCatalogo(l.length)).catch(() => {});
  }, [autenticado, esAdmin, location.pathname, refresh]);

  useEffect(() => {
    if (!esGlobal) return;
    getEdificios().then(setEdificios).catch(() => {});
  }, [esGlobal]);

  // El edificio que se recorre pasa a ser el edificio en foco: Inventario,
  // Tickets, Reportes y Gastos se abren filtrados por él.
  const edificioEnRuta = /^\/edificios\/(\d+)/.exec(location.pathname)?.[1];
  const idEnRuta = esGlobal && edificioEnRuta != null ? parseInt(edificioEnRuta) : null;
  if (idEnRuta != null && idEnRuta !== edificioSel) setEdificioSel(idEnRuta);
  useEffect(() => {
    if (idEnRuta == null) return;
    setEdificioActivo(idEnRuta);
    sessionStorage.setItem(EDIFICIO_KEY, String(idEnRuta));
  }, [idEnRuta]);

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

  const handleSaved = (msg = 'Guardado correctamente') => {
    setModal(null);
    setRefresh(r => r + 1);
    showToast(msg);
  };

  const navClass = ({ isActive }) => `nav-tab ${isActive ? 'active' : ''}`;
  // Cambio de página en 3D: primero se desarman los bloques de la página
  // actual y después navega; la nueva se arma sola (CSS .tab-fade).
  const navegar3D = (e) => {
    cerrarMenu();
    const a = e.currentTarget;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    if (a.getAttribute('aria-current') === 'page') return;
    e.preventDefault();
    const to = a.getAttribute('href');
    const state = to === '/inventario' ? { filtros: null } : undefined;
    desarmar(PIEZAS_PAGINA).then(() => navigate(to, { state }));
  };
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

  // Tres espacios de trabajo (docs/DISENO_UX.md §1). Operación es la
  // administración de agentes; Gobernanza y Sistema son aparte.
  const ESPACIOS = [
    { titulo: 'Operación', items: [
      { to: '/inicio', icono: Sun, label: 'Hoy' },
      { to: '/edificios', icono: Building2, label: 'Edificios y agentes' },
      { to: '/ingresos', icono: UserPlus, label: 'Ingresos y bajas' },
      { to: '/inventario', icono: ClipboardList, label: 'Inventario' },
      { to: '/tickets', icono: Ticket, label: 'Tickets' },
      { to: '/tareas', icono: CheckSquare, label: 'Tareas', badge: tareasAbiertas },
      { to: '/correos', icono: Mail, label: 'Correos', ver: puedeCorreos },
      { to: '/bajas', icono: Ban, label: 'Equipos de baja' },
      { to: '/dashboard', icono: LayoutDashboard, label: 'Reportes' },
    ] },
    { titulo: 'Gobernanza', items: [
      { to: '/gobernanza', icono: Scale, label: 'Resumen', ver: esAdmin },
      { to: '/gobernanza/organizacion', icono: Network, label: 'Organización', ver: esAdmin },
      { to: '/gobernanza/politicas', icono: Landmark, label: 'Políticas', ver: esAdmin },
      { to: '/gobernanza/procesos', icono: Workflow, label: 'Procesos', ver: esAdmin },
      { to: '/gobernanza/riesgos', icono: ShieldCheck, label: 'Riesgos y controles', ver: esAdmin },
      { to: '/gobernanza/plan', icono: ListChecks, label: 'Plan de acción', ver: esAdmin },
      { to: '/usuarios', icono: Users, label: 'Accesos', ver: esAdmin },
      { to: '/gastos', icono: Wallet, label: 'Gastos' },
    ] },
    { titulo: 'Sistema', items: [
      { to: '/sistema', icono: Cpu, label: 'Resumen', ver: esAdmin },
      { to: '/integraciones', icono: Send, label: 'Integraciones', ver: esAdmin },
      { to: '/catalogos', icono: ListChecks, label: 'Catálogos', ver: esAdmin, badge: pedidosCatalogo },
      { to: '/sistema/estandarizacion', icono: Hash, label: 'Estandarización e importación', ver: esAdmin },
      { to: '/sistema/registro', icono: ScrollText, label: 'Registro técnico', ver: esAdmin },
    ] },
  ];

  const sidebar = (
    <>
      <aside className={`app-sidebar ${colapsado ? 'colapsada' : ''} ${menuAbierto ? 'app-sidebar-abierta' : ''}`}>
        <div className="sidebar-cabeza">
          <Link to="/edificios" className="sidebar-brand" onClick={cerrarMenu} title="OfficeTech">
            <Monitor size={24} color="#60a5fa" />
            <h1>OfficeTech</h1>
          </Link>
          <button className="sidebar-toggle" onClick={alternarMenu}
            aria-label="Mostrar u ocultar los nombres del menú" title="Mostrar u ocultar los nombres del menú">
            <PanelLeftOpen size={17} className="ico-abrir" /><PanelLeftClose size={17} className="ico-cerrar" />
          </button>
        </div>

        <nav className="sidebar-nav">
          {ESPACIOS.map(esp => {
            const items = esp.items.filter(it => it.ver !== false);
            if (!items.length) return null;
            return (
              <div key={esp.titulo} className="sidebar-grupo sidebar-espacio">
                <span className="sidebar-grupo-label">{esp.titulo}</span>
                {items.map(({ to, icono: Icono, label, badge }) => (
                  <NavLink key={to} to={to} end={to === '/gobernanza' || to === '/sistema'} className={navClass} title={label} onClick={navegar3D}
                    state={to === '/inventario' ? { filtros: null } : undefined}>
                    <Icono size={16} /> <span className="nav-txt">{label}</span>
                    {badge > 0 && <span className="nav-badge" aria-label={`${badge} pendientes`}>{badge}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
      </aside>
      {menuAbierto && <div className="sidebar-overlay" onClick={cerrarMenu} />}
    </>
  );

  const SECCIONES = {
    '/inicio': [Sun, 'Hoy'], '/edificios': [Building2, 'Edificios y agentes'], '/ingresos': [UserPlus, 'Ingresos y bajas'], '/tareas': [CheckSquare, 'Tareas'], '/tickets': [Ticket, 'Tickets'],
    '/inventario': [ClipboardList, 'Inventario'], '/correos': [Mail, 'Correos'],
    '/bajas': [Ban, 'Equipos de baja'], '/dashboard': [LayoutDashboard, 'Reportes'], '/gastos': [Wallet, 'Gastos'],
    '/catalogos': [ListChecks, 'Catálogos'], '/usuarios': [Users, 'Accesos'], '/integraciones': [Send, 'Integraciones'], '/gobernanza': [Scale, 'Gobernanza'], '/gobernanza/organizacion': [Network, 'Organización'], '/gobernanza/politicas': [Landmark, 'Políticas'], '/gobernanza/procesos': [Workflow, 'Procesos'], '/gobernanza/riesgos': [ShieldCheck, 'Riesgos y controles'], '/gobernanza/plan': [ListChecks, 'Plan de acción'], '/sistema': [Cpu, 'Sistema'], '/sistema/estandarizacion': [Hash, 'Estandarización e importación'], '/sistema/registro': [ScrollText, 'Registro técnico'],
  };
  const [IconoSeccion, nombreSeccion] = SECCIONES[location.pathname]
    || (location.pathname.startsWith('/agentes/') ? [Armchair, 'Ficha del agente']
      : location.pathname.startsWith('/edificios/') ? [Building2, 'Edificios y agentes']
      : location.pathname.startsWith('/tickets/') ? [Ticket, 'Ticket'] : [Sun, '']);
  const nombreEdificio = edificioSel == null ? 'Todos los edificios' : (edificios.find(e => e.id === edificioSel)?.nombre || 'Edificio');

  const topbar = (
    <header className="app-topbar">
      <div className="topbar-izq">
        <span className="topbar-seccion"><IconoSeccion size={16} /> {nombreSeccion}</span>
      </div>

      <button className="topbar-buscar" onClick={() => setBuscadorAbierto(true)} aria-label="Buscar (Ctrl+K)">
        <Search size={15} />
        <span>Buscar cédula, agente, equipo o correo…</span>
        <kbd>Ctrl K</kbd>
      </button>

      <div className="app-topbar-right">
        {enInventario && puedeEditar && (!esGlobal || edificioSel != null) && (
          <button className="btn btn-primary btn-sm" onClick={() => setModal({ mode: 'create' })}>
            <PlusCircle size={14} /> Nuevo equipo
          </button>
        )}
        {esGlobal && (
          <button className="topbar-edificio" onClick={() => navigate(edificioSel != null ? `/edificios/${edificioSel}` : '/edificios')} title="Ir al edificio en foco">
            <Building2 size={14} /> <span>{nombreEdificio}</span>
          </button>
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
          <div key={`scan-${location.key}`} className="hud-scan" aria-hidden="true" />
          <div key={location.key} className="tab-fade">
            <Suspense fallback={<div className="tab-suspense-fallback">Cargando…</div>}>
              {contenido}
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );

  return (
    <div className="app">
      <Routes>
        {/* Recorrido: Edificios › Edificio › Piso › Mesa (la ficha del agente es /agentes/:id) */}
        {['/edificios', '/edificios/:edificioId', '/edificios/:edificioId/pisos/:piso', '/edificios/:edificioId/pisos/:piso/mesas/:mesa'].map(path => (
          <Route key={path} path={path} element={seccion(<Recorrido refresh={refresh} puedeCorreos={puedeCorreos} />)} />
        ))}
        <Route path="/ingresos" element={seccion(<IngresoAgentes rol={rol} refresh={refresh} showToast={showToast} />)} />
        <Route path="/entrada" element={<Navigate to="/edificios" replace />} />
        <Route path="/agentes" element={<Navigate to="/edificios" replace />} />
        <Route path="/inicio" element={seccion(
          <Hoy userInfo={userInfo} rol={rol} esAdmin={esAdmin} puedeCorreos={puedeCorreos} refresh={refresh} showToast={showToast}
            edificioNombre={edificios.find(e => e.id === edificioSel)?.nombre}
            onCambiarEdificio={esGlobal ? () => navigate('/edificios') : undefined} />
        )} />
        <Route path="/dashboard" element={seccion(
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
          <EquiposList
            refresh={refresh}
            externalFilters={location.state?.filtros ?? null}
            rol={rol}
            esGlobal={esGlobal}
            edificioSel={edificioSel}
            onEdit={puedeEditar ? (equipo) => setModal({ mode: 'edit', equipo }) : undefined}
            onView={(equipo) => setModal({ mode: 'view', equipo })}
            onCreate={puedeEditar ? () => setModal({ mode: 'create' }) : undefined}
            showToast={showToast}
          />
        )} />
        <Route path="/tareas" element={seccion(<Tareas rol={rol} miId={userInfo?.id} refresh={refresh} />)} />
        <Route path="/tickets" element={seccion(<ColaTickets rol={rol} miId={userInfo?.id} refresh={refresh} showToast={showToast} />)} />
        <Route path="/tickets/:id" element={seccion(<FichaTicket rol={rol} miId={userInfo?.id} showToast={showToast} />)} />
        <Route path="/gastos" element={seccion(
          <Gastos rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/bajas" element={seccion(
          <Bajas rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/agentes/:id" element={seccion(
          <FichaAgente showToast={showToast} onOpenEquipo={handleOpenEquipo} puedeCorreos={puedeCorreos} />
        )} />
        <Route path="/correos" element={
          puedeCorreos ? seccion(<Correos showToast={showToast} />) : <Navigate to="/inicio" replace />
        } />
        <Route path="/usuarios" element={
          esAdmin ? seccion(<Usuarios miId={userInfo?.id} refresh={refresh} />) : <Navigate to="/inicio" replace />
        } />
        <Route path="/integraciones" element={
          esAdmin ? seccion(<Telegram showToast={showToast} />) : <Navigate to="/inicio" replace />
        } />
        <Route path="/catalogos" element={
          esAdmin ? seccion(<Catalogos showToast={showToast} />) : <Navigate to="/inicio" replace />
        } />
        {/* Gobernanza y Sistema: solo admin */}
        <Route path="/gobernanza" element={esAdmin ? seccion(<InicioGobernanza />) : <Navigate to="/inicio" replace />} />
        <Route path="/gobernanza/organizacion" element={esAdmin ? seccion(<Organizacion showToast={showToast} />) : <Navigate to="/inicio" replace />} />
        <Route path="/gobernanza/politicas" element={esAdmin ? seccion(<Politicas showToast={showToast} />) : <Navigate to="/inicio" replace />} />
        <Route path="/gobernanza/procesos" element={esAdmin ? seccion(<ProcesosGob showToast={showToast} />) : <Navigate to="/inicio" replace />} />
        <Route path="/gobernanza/riesgos" element={esAdmin ? seccion(<RiesgosControles showToast={showToast} />) : <Navigate to="/inicio" replace />} />
        <Route path="/gobernanza/plan" element={esAdmin ? seccion(<PlanAccion showToast={showToast} />) : <Navigate to="/inicio" replace />} />
        <Route path="/sistema" element={esAdmin ? seccion(<InicioSistema />) : <Navigate to="/inicio" replace />} />
        <Route path="/sistema/estandarizacion" element={esAdmin ? seccion(<Estandarizacion showToast={showToast} />) : <Navigate to="/inicio" replace />} />
        <Route path="/sistema/registro" element={esAdmin ? seccion(<RegistroTecnico />) : <Navigate to="/inicio" replace />} />
        <Route path="/sgsi" element={<Navigate to="/gobernanza/organizacion" replace />} />
        <Route path="/seguridad" element={<Navigate to="/gobernanza/riesgos" replace />} />
        <Route path="/procesos" element={<Navigate to="/gobernanza/procesos" replace state={location.state} />} />
        {/* Se entra siempre por el recorrido de edificios */}
        <Route path="*" element={<Navigate to="/edificios" replace />} />
      </Routes>

      {modal && (
        <Suspense fallback={null}>
          <EquipoModal
            mode={modal.mode}
            equipo={modal.equipo}
            rol={rol}
            onClose={() => setModal(null)}
            onSaved={handleSaved}
          />
        </Suspense>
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
