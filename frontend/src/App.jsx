import { useState, useEffect, useLayoutEffect, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, NavLink, Link, useNavigate, useLocation } from 'react-router-dom';
import { Sun, Route as RouteIcon, LayoutDashboard, ClipboardList, Users, CheckSquare, Ticket, Wallet, Ban, PlusCircle, Monitor, LogOut, Armchair, Mail, Search, Building2, Menu, X, ShieldCheck } from 'lucide-react';
import Login from './components/Login';
import { getEquipo, getEdificios, getTareas, setEdificioActivo } from './api';
import Toast from './components/Toast';
import { colorAgente } from './agenteColor';
import { desarmar, vigilarArmado, PIEZAS_PAGINA } from './animacion3d';
import './App.css';

// Carga diferida: cada pestaña (y sus dependencias pesadas, como recharts
// en Dashboard) se descarga recien cuando se necesita, en vez de ir toda
// junta en el bundle inicial.
const EquiposList  = lazy(() => import('./components/EquiposList'));
const EquipoModal  = lazy(() => import('./components/EquipoModal'));
const Hoy          = lazy(() => import('./components/Hoy'));
const Procesos     = lazy(() => import('./components/Procesos'));
const Entrada      = lazy(() => import('./components/Entrada'));
const Dashboard    = lazy(() => import('./components/Dashboard'));
const Usuarios     = lazy(() => import('./components/Usuarios'));
const Tareas       = lazy(() => import('./components/Tareas'));
const Tickets      = lazy(() => import('./components/Tickets'));
const Gastos       = lazy(() => import('./components/Gastos'));
const Bajas        = lazy(() => import('./components/Bajas'));
const Agentes      = lazy(() => import('./components/Agentes'));
const Correos      = lazy(() => import('./components/Correos'));
const Seguridad    = lazy(() => import('./components/Seguridad'));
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

  const userInfo = autenticado ? getUserInfo() : null;
  const rol      = userInfo?.rol || 'observador';
  const puedeEditar  = rol === 'admin' || rol === 'it';
  const esAdmin      = rol === 'admin';
  // Solo para mostrar u ocultar Correos: el servidor lo vuelve a comprobar.
  const esSuperAdmin = esAdmin && !!userInfo?.super_admin;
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
      <aside className={`app-sidebar ${menuAbierto ? 'app-sidebar-abierta' : ''}`}>
        <Link to="/inicio" className="sidebar-brand" onClick={cerrarMenu}>
          <Monitor size={24} color="#60a5fa" />
          <h1>OfficeTech</h1>
        </Link>

        <nav className="sidebar-nav">
          <NavLink to="/inicio" className={navClass} onClick={navegar3D}>
            <Sun size={16} /> Hoy
          </NavLink>

          <div className="sidebar-grupo">
            <span className="sidebar-grupo-label">Atender</span>
            <NavLink to="/tareas" className={navClass} onClick={navegar3D}>
              <CheckSquare size={16} /> Tareas
              {tareasAbiertas > 0 && <span className="nav-badge" aria-label={`${tareasAbiertas} abiertas`}>{tareasAbiertas}</span>}
            </NavLink>
            <NavLink to="/tickets" className={navClass} onClick={navegar3D}>
              <Ticket size={16} /> Tickets
            </NavLink>
          </div>

          <div className="sidebar-grupo">
            <span className="sidebar-grupo-label">Lo que cuidamos</span>
            <NavLink to="/agentes" className={navClass} onClick={navegar3D}>
              <Armchair size={16} /> Agentes y edificios
            </NavLink>
            <NavLink to="/inventario" state={{ filtros: null }} className={navClass} onClick={navegar3D}>
              <ClipboardList size={16} /> Inventario
            </NavLink>
            {esSuperAdmin && (
              <NavLink to="/correos" className={navClass} onClick={navegar3D}>
                <Mail size={16} /> Correos
              </NavLink>
            )}
            <NavLink to="/bajas" className={navClass} onClick={navegar3D}>
              <Ban size={16} /> Bajas
            </NavLink>
          </div>

          <div className="sidebar-grupo">
            <span className="sidebar-grupo-label">Controlar</span>
            <NavLink to="/dashboard" className={navClass} onClick={navegar3D}>
              <LayoutDashboard size={16} /> Dashboard
            </NavLink>
            <NavLink to="/gastos" className={navClass} onClick={navegar3D}>
              <Wallet size={16} /> Gastos
            </NavLink>
            {esAdmin && (
              <NavLink to="/seguridad" className={navClass} onClick={navegar3D}>
                <ShieldCheck size={16} /> Seguridad
              </NavLink>
            )}
            {esAdmin && (
              <NavLink to="/usuarios" className={navClass} onClick={navegar3D}>
                <Users size={16} /> Usuarios
              </NavLink>
            )}
          </div>

          {esAdmin && (
            <div className="sidebar-grupo">
              <span className="sidebar-grupo-label">Cómo se hace</span>
              <NavLink to="/procesos" className={navClass} onClick={navegar3D}>
                <RouteIcon size={16} /> Procesos
              </NavLink>
            </div>
          )}
        </nav>
      </aside>
      {menuAbierto && <div className="sidebar-overlay" onClick={cerrarMenu} />}
    </>
  );

  const topbar = (
    <header className="app-topbar">
      <button
        className="header-menu-toggle"
        onClick={() => setMenuAbierto(m => !m)}
        aria-label={menuAbierto ? 'Cerrar menú' : 'Abrir menú'}
      >
        {menuAbierto ? <X size={20} /> : <Menu size={20} />}
      </button>

      <div className="app-topbar-right">
        {esGlobal && (
          <div className="edificio-selector" title="Edificio">
            <button className="btn-icon-neon edificio-elegir" onClick={() => navigate('/entrada')} title="Elegir edificio en 3D" aria-label="Elegir edificio">
              <Building2 size={15} />
            </button>
            <select
              className="form-input"
              value={edificioSel ?? ''}
              onChange={e => handleEdificioChange(e.target.value)}
              style={{ width: 'auto', padding: '4px 8px' }}
            >
              <option value="">Todos los edificios</option>
              {edificios.map(ed => (
                <option key={ed.id} value={ed.id}>{ed.nombre}</option>
              ))}
            </select>
          </div>
        )}
        <button className="btn-icon-neon" onClick={() => setBuscadorAbierto(true)} title="Buscar (Ctrl+K)" aria-label="Buscar (Ctrl+K)">
          <Search size={16} />
        </button>
        {enInventario && puedeEditar && (!esGlobal || edificioSel != null) && (
          <button className="btn btn-primary" onClick={() => setModal({ mode: 'create' })}>
            <PlusCircle size={14} /> Nuevo Equipo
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
            <Entrada nombre={userInfo?.nombre || userInfo?.usuario} onElegir={(id) => { sessionStorage.setItem(ENTRO_KEY, '1'); handleEdificioChange(id == null ? '' : String(id)); navigate('/inicio'); }} />
          </Suspense>
        ) : <Navigate to="/inicio" replace />} />
        <Route path="/inicio" element={seccion(
          <Hoy userInfo={userInfo} rol={rol} esAdmin={esAdmin} esSuperAdmin={esSuperAdmin} refresh={refresh} showToast={showToast}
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
        <Route path="/tickets" element={seccion(<Tickets rol={rol} refresh={refresh} />)} />
        <Route path="/gastos" element={seccion(
          <Gastos rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/bajas" element={seccion(
          <Bajas rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} edificios={edificios} refresh={refresh} showToast={showToast} />
        )} />
        <Route path="/agentes" element={seccion(
          <Agentes
            rol={rol}
            esGlobal={esGlobal}
            showToast={showToast}
            onOpenEquipo={handleOpenEquipo}
            onEditEquipo={puedeEditar ? handleEditEquipo : undefined}
            onGoToInventario={() => irA('inventario')}
            refresh={refresh}
          />
        )} />
        <Route path="/correos" element={
          esSuperAdmin ? seccion(<Correos showToast={showToast} />) : <Navigate to="/inicio" replace />
        } />
        <Route path="/usuarios" element={
          esAdmin ? seccion(<Usuarios miId={userInfo?.id} refresh={refresh} />) : <Navigate to="/inicio" replace />
        } />
        <Route path="/seguridad" element={
          esAdmin ? seccion(<Seguridad showToast={showToast} />) : <Navigate to="/inicio" replace />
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
