import { useState, useEffect, useLayoutEffect, lazy as reactLazy, Suspense } from 'react';
import { Routes, Route, Navigate, NavLink, Link, useNavigate, useLocation } from 'react-router-dom';
import { Sun, Route as RouteIcon, LayoutDashboard, ClipboardList, Users, CheckSquare, Ticket, Wallet, Ban, PlusCircle, Monitor, LogOut, Armchair, Mail, Search, Building2, ShieldCheck, PanelLeftClose, PanelLeftOpen, Home, Layers, Send, ListChecks } from 'lucide-react';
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
const Procesos     = lazy(() => import('./components/Procesos'));
const Entrada      = lazy(() => import('./components/Entrada'));
const SGSI         = lazy(() => import('./components/SGSI'));
const Dashboard    = lazy(() => import('./components/Dashboard'));
const Usuarios     = lazy(() => import('./components/Usuarios'));
const Tareas       = lazy(() => import('./components/Tareas'));
const Tickets      = lazy(() => import('./components/Tickets'));
const Gastos       = lazy(() => import('./components/Gastos'));
const Bajas        = lazy(() => import('./components/Bajas'));
const Agentes      = lazy(() => import('./components/Agentes'));
const FichaAgente  = lazy(() => import('./components/FichaAgente'));
const Correos      = lazy(() => import('./components/Correos'));
const Seguridad    = lazy(() => import('./components/Seguridad'));
const Telegram     = lazy(() => import('./components/Telegram'));
const Catalogos    = lazy(() => import('./components/Catalogos'));
const GlobalSearch = lazy(() => import('./components/GlobalSearch'));

const INACTIVIDAD_MS = 15 * 60 * 1000;
// El edificio elegido se recuerda en la pestaña del navegador para que
// recargar una sección (F5) no vuelva a "Todos los edificios".
const EDIFICIO_KEY = 'edificioSel';
const ENTRO_KEY = 'entroEdificio'; // ya pasó por la pantalla de edificios en esta pestaña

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

  const handleEditEquipo = async (equipoId) => {
    try {
      const equipo = await getEquipo(equipoId);
      setModal({ mode: 'edit', equipo });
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
    return <Login onLogin={() => { setAutenticado(true); navigate(getUserInfo()?.edificio_id == null ? '/entrada' : '/inicio', { replace: true }); }} />;
  }

  const handleEdificioChange = (valor) => {
    const id = valor === '' ? null : parseInt(valor);
    setEdificioSel(id);
    setEdificioActivo(id);
    if (id == null) sessionStorage.removeItem(EDIFICIO_KEY);
    else sessionStorage.setItem(EDIFICIO_KEY, String(id));
    setRefresh(r => r + 1);
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    sessionStorage.removeItem(EDIFICIO_KEY);
    sessionStorage.removeItem(ENTRO_KEY);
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

  const sidebar = (
    <>
      <aside className={`app-sidebar ${colapsado ? 'colapsada' : ''} ${menuAbierto ? 'app-sidebar-abierta' : ''}`}>
        <div className="sidebar-cabeza">
          <Link to="/inicio" className="sidebar-brand" onClick={cerrarMenu} title="OfficeTech">
            <Monitor size={24} color="#60a5fa" />
            <h1>OfficeTech</h1>
          </Link>
          <button className="sidebar-toggle" onClick={alternarMenu}
            aria-label="Mostrar u ocultar los nombres del menú" title="Mostrar u ocultar los nombres del menú">
            <PanelLeftOpen size={17} className="ico-abrir" /><PanelLeftClose size={17} className="ico-cerrar" />
          </button>
        </div>

        <nav className="sidebar-nav">
          {esGlobal && (
            <NavLink to="/entrada" className={navClass} title="Edificios" onClick={navegar3D}>
              <Home size={16} /> <span className="nav-txt">Edificios</span>
            </NavLink>
          )}
          <NavLink to="/inicio" className={navClass} title="Hoy" onClick={navegar3D}>
            <Sun size={16} /> <span className="nav-txt">Hoy</span>
          </NavLink>

          <div className="sidebar-grupo">
            <span className="sidebar-grupo-label">Atender</span>
            <NavLink to="/tareas" className={navClass} title="Tareas" onClick={navegar3D}>
              <CheckSquare size={16} /> <span className="nav-txt">Tareas</span>
              {tareasAbiertas > 0 && <span className="nav-badge" aria-label={`${tareasAbiertas} abiertas`}>{tareasAbiertas}</span>}
            </NavLink>
            <NavLink to="/tickets" className={navClass} title="Tickets" onClick={navegar3D}>
              <Ticket size={16} /> <span className="nav-txt">Tickets</span>
            </NavLink>
          </div>

          <div className="sidebar-grupo">
            <span className="sidebar-grupo-label">Lo que cuidamos</span>
            <NavLink to="/agentes" className={navClass} title="Agentes y edificios" onClick={navegar3D}>
              <Armchair size={16} /> <span className="nav-txt">Agentes y edificios</span>
            </NavLink>
            <NavLink to="/inventario" state={{ filtros: null }} className={navClass} title="Inventario" onClick={navegar3D}>
              <ClipboardList size={16} /> <span className="nav-txt">Inventario</span>
            </NavLink>
            {puedeCorreos && (
              <NavLink to="/correos" className={navClass} title="Correos" onClick={navegar3D}>
                <Mail size={16} /> <span className="nav-txt">Correos</span>
              </NavLink>
            )}
            <NavLink to="/bajas" className={navClass} title="Bajas" onClick={navegar3D}>
              <Ban size={16} /> <span className="nav-txt">Bajas</span>
            </NavLink>
          </div>

          <div className="sidebar-grupo">
            <span className="sidebar-grupo-label">Controlar</span>
            <NavLink to="/dashboard" className={navClass} title="Dashboard" onClick={navegar3D}>
              <LayoutDashboard size={16} /> <span className="nav-txt">Dashboard</span>
            </NavLink>
            <NavLink to="/gastos" className={navClass} title="Gastos" onClick={navegar3D}>
              <Wallet size={16} /> <span className="nav-txt">Gastos</span>
            </NavLink>
            {esAdmin && (
              <NavLink to="/seguridad" className={navClass} title="Seguridad" onClick={navegar3D}>
                <ShieldCheck size={16} /> <span className="nav-txt">Seguridad</span>
              </NavLink>
            )}
            {esAdmin && (
              <NavLink to="/catalogos" className={navClass} title="Catálogos" onClick={navegar3D}>
                <ListChecks size={16} /> <span className="nav-txt">Catálogos</span>
                {pedidosCatalogo > 0 && <span className="nav-badge" aria-label={`${pedidosCatalogo} pedidos de valores`}>{pedidosCatalogo}</span>}
              </NavLink>
            )}
            {esAdmin && (
              <NavLink to="/usuarios" className={navClass} title="Usuarios" onClick={navegar3D}>
                <Users size={16} /> <span className="nav-txt">Usuarios</span>
              </NavLink>
            )}
            {esAdmin && (
              <NavLink to="/integraciones" className={navClass} title="Integraciones" onClick={navegar3D}>
                <Send size={16} /> <span className="nav-txt">Integraciones</span>
              </NavLink>
            )}
          </div>

          {esAdmin && (
            <div className="sidebar-grupo">
              <span className="sidebar-grupo-label">Cómo se hace</span>
              <NavLink to="/sgsi" className={navClass} title="SGSI" onClick={navegar3D}>
                <Layers size={16} /> <span className="nav-txt">SGSI</span>
              </NavLink>
              <NavLink to="/procesos" className={navClass} title="Procesos" onClick={navegar3D}>
                <RouteIcon size={16} /> <span className="nav-txt">Procesos</span>
              </NavLink>
            </div>
          )}
        </nav>
      </aside>
      {menuAbierto && <div className="sidebar-overlay" onClick={cerrarMenu} />}
    </>
  );

  const SECCIONES = {
    '/inicio': [Sun, 'Hoy'], '/tareas': [CheckSquare, 'Tareas'], '/tickets': [Ticket, 'Tickets'],
    '/agentes': [Armchair, 'Agentes y edificios'], '/inventario': [ClipboardList, 'Inventario'], '/correos': [Mail, 'Correos'],
    '/bajas': [Ban, 'Bajas'], '/dashboard': [LayoutDashboard, 'Dashboard'], '/gastos': [Wallet, 'Gastos'],
    '/seguridad': [ShieldCheck, 'Seguridad'], '/catalogos': [ListChecks, 'Catálogos'], '/usuarios': [Users, 'Usuarios'], '/integraciones': [Send, 'Integraciones'], '/procesos': [RouteIcon, 'Procesos'], '/sgsi': [Layers, 'SGSI'],
  };
  const [IconoSeccion, nombreSeccion] = SECCIONES[location.pathname]
    || (location.pathname.startsWith('/agentes/') ? [Armchair, 'Ficha del agente'] : [Sun, '']);
  const nombreEdificio = edificioSel == null ? 'Todos los edificios' : (edificios.find(e => e.id === edificioSel)?.nombre || 'Edificio');

  const topbar = (
    <header className="app-topbar">
      <div className="topbar-izq">
        {esGlobal && (
          <button className="topbar-home" onClick={() => navigate('/entrada')} title="Volver a todos los edificios" aria-label="Volver a todos los edificios">
            <Home size={17} />
          </button>
        )}
        <span className="topbar-seccion"><IconoSeccion size={16} /> {nombreSeccion}</span>
      </div>

      <button className="topbar-buscar" onClick={() => setBuscadorAbierto(true)} aria-label="Buscar (Ctrl+K)">
        <Search size={15} />
        <span>Buscar equipo, persona o correo…</span>
        <kbd>Ctrl K</kbd>
      </button>

      <div className="app-topbar-right">
        {enInventario && puedeEditar && (!esGlobal || edificioSel != null) && (
          <button className="btn btn-primary btn-sm" onClick={() => setModal({ mode: 'create' })}>
            <PlusCircle size={14} /> Nuevo equipo
          </button>
        )}
        {esGlobal && (
          <button className="topbar-edificio" onClick={() => navigate('/entrada')} title="Cambiar de edificio">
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
        <Route path="/entrada" element={esGlobal ? (
          <Suspense fallback={<div className="tab-suspense-fallback">Cargando…</div>}>
            <Entrada esSuperAdmin={puedeCorreos} nombre={userInfo?.nombre || userInfo?.usuario} onElegir={(id) => { sessionStorage.setItem(ENTRO_KEY, '1'); handleEdificioChange(id == null ? '' : String(id)); navigate('/inicio'); }} />
          </Suspense>
        ) : <Navigate to="/inicio" replace />} />
        <Route path="/inicio" element={seccion(
          <Hoy userInfo={userInfo} rol={rol} esAdmin={esAdmin} puedeCorreos={puedeCorreos} refresh={refresh} showToast={showToast}
            edificioNombre={edificios.find(e => e.id === edificioSel)?.nombre}
            onCambiarEdificio={esGlobal ? () => navigate('/entrada') : undefined} />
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
        <Route path="/tickets" element={seccion(<Tickets rol={rol} refresh={refresh} showToast={showToast} />)} />
        <Route path="/gastos" element={seccion(
          <Gastos rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/bajas" element={seccion(
          <Bajas rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/agentes" element={seccion(
          <Agentes esSuperAdmin={puedeCorreos}
            rol={rol}
            esGlobal={esGlobal}
            showToast={showToast}
            onOpenEquipo={handleOpenEquipo}
            onEditEquipo={puedeEditar ? handleEditEquipo : undefined}
            onGoToInventario={() => irA('inventario')}
            refresh={refresh}
          />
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
        <Route path="/seguridad" element={
          esAdmin ? seccion(<Seguridad showToast={showToast} />) : <Navigate to="/inicio" replace />
        } />
        <Route path="/sgsi" element={
          esAdmin ? seccion(<SGSI showToast={showToast} />) : <Navigate to="/inicio" replace />
        } />
        <Route path="/procesos" element={
          esAdmin ? seccion(<Procesos />) : <Navigate to="/inicio" replace />
        } />
        {/* Al abrir el sistema, quien ve todos los edificios elige primero a cuál entrar */}
        <Route path="*" element={<Navigate to={esGlobal && !sessionStorage.getItem(ENTRO_KEY) ? '/entrada' : '/inicio'} replace />} />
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
