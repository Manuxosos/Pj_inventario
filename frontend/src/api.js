import axios from 'axios';

const BASE = import.meta.env.VITE_API_URL || '/api';
const api  = axios.create({ baseURL: BASE });

// Edificio activo (Fase 2): solo aplica a cuentas de alcance global (admin,
// observador global). Se fija desde el selector en App.jsx y viaja
// automáticamente en cada petición, sin tener que pasarlo por cada
// componente. Para cuentas limitadas a un edificio, el backend ignora este
// parámetro y usa siempre el edificio del propio usuario.
let edificioActivo = null;
export const setEdificioActivo = (id) => { edificioActivo = id; };
export const getEdificioActivo = () => edificioActivo;

api.interceptors.request.use(cfg => {
  const token = localStorage.getItem('token');
  if (token) cfg.headers['Authorization'] = `Bearer ${token}`;
  if (edificioActivo != null) {
    // Un ?edificio= explícito de la llamada gana sobre el edificio activo
    cfg.params = { edificio: edificioActivo, ...(cfg.params || {}) };
  }
  return cfg;
});

api.interceptors.response.use(
  r => r,
  err => {
    if (err.response?.status === 401) {
      const habiaSesion = !!localStorage.getItem('token');
      localStorage.removeItem('token');
      if (habiaSesion) sessionStorage.setItem('sesionExpirada', '1');
      window.location.reload();
    }
    return Promise.reject(err);
  }
);

export const loginApi = (usuario, password) =>
  axios.post(`${BASE}/login`, { usuario, password }).then(r => r.data);

// Equipos
export const getEquipos   = (params) => api.get('/equipos', { params }).then(r => r.data);
export const getEquipo    = (id)     => api.get(`/equipos/${id}`).then(r => r.data);
export const createEquipo = (data)   => api.post('/equipos', { ...data, edificio_id: data.edificio_id ?? edificioActivo }).then(r => r.data);
export const updateEquipo = (id, d)  => api.put(`/equipos/${id}`, d).then(r => r.data);
export const deleteEquipo = (id)     => api.delete(`/equipos/${id}`).then(r => r.data);
export const getOpciones  = ()       => api.get('/opciones').then(r => r.data);
export const exportarExcel = (params) => api.get('/exportar', { params, responseType: 'blob' }).then(r => r.data);

// Papelera de equipos (solo admin)
export const getPapelera         = ()   => api.get('/equipos/papelera').then(r => r.data);
export const restaurarEquipo     = (id) => api.put(`/equipos/${id}/restaurar`).then(r => r.data);
export const eliminarDefinitivo  = (id) => api.delete(`/equipos/${id}/definitivo`).then(r => r.data);

// Usuarios (solo admin)
export const getUsuarios      = ()         => api.get('/usuarios').then(r => r.data);
export const getUsuariosAsign = ()         => api.get('/usuarios/asignables').then(r => r.data);
export const createUsuario    = (data)     => api.post('/usuarios', data).then(r => r.data);
export const updateUsuario    = (id, data) => api.put(`/usuarios/${id}`, data).then(r => r.data);
export const deleteUsuario    = (id)       => api.delete(`/usuarios/${id}`).then(r => r.data);
export const getPermisosUsuarios = ()      => api.get('/usuarios/permisos').then(r => r.data);

// Historial de equipos
export const getHistorial         = (limit)        => api.get('/historial', { params: { limit } }).then(r => r.data);
export const getHistorialEquipo   = (id)           => api.get(`/historial/equipo/${id}`).then(r => r.data);
export const updateNota           = (id, nota)     => api.put(`/historial/${id}/nota`, { nota }).then(r => r.data);
// Historial ampliado (modal "Ver historial completo" desde Reportes)
export const getHistorialRango    = ()             => api.get('/historial/rango').then(r => r.data);
export const getHistorialCompleto = (desde, hasta) => api.get('/historial', { params: { desde, hasta, limit: 2000 } }).then(r => r.data);

// Tareas IT
export const getTareas   = ()         => api.get('/tareas').then(r => r.data);
export const createTarea = (data)     => api.post('/tareas', { ...data, edificio_id: data.edificio_id ?? edificioActivo }).then(r => r.data);
export const updateTarea = (id, data) => api.put(`/tareas/${id}`, data).then(r => r.data);
export const deleteTarea = (id)       => api.delete(`/tareas/${id}`).then(r => r.data);

// Tickets: bitácora de servicios ya realizados por IT
export const getTickets    = ()     => api.get('/tickets').then(r => r.data);
export const createTicket  = (data) => api.post('/tickets', { ...data, edificio_id: data.edificio_id ?? edificioActivo }).then(r => r.data);
export const deleteTicket  = (id)   => api.delete(`/tickets/${id}`).then(r => r.data);
// Registro único de agentes (ID AG-0000) y alta desde un responsable del inventario
// IDs de activo estándar (SIGLA-TIPO-NNNN)
export const getEstandarizarIds    = ()      => api.get('/activos/estandarizar').then(r => r.data);
export const aplicarEstandarizarIds = (tipos) => api.post('/activos/estandarizar', { tipos }).then(r => r.data);
export const getAlertasRegistro = () => api.get('/registro/alertas').then(r => r.data);
export const getAgentesRegistro = () => api.get('/agentes-registro').then(r => r.data);
export const registrarAgente    = (responsable, nombre) => api.post('/agentes-registro', { responsable, nombre }).then(r => r.data);
export const getCatalogoTickets = () => api.get('/tickets/catalogo').then(r => r.data);
// Ficha única del agente: identidad, ciclo de vida, RRHH, perfiles, documentos
export const getFichas          = (params)        => api.get('/fichas', { params }).then(r => r.data);
export const getFichaCatalogos  = ()              => api.get('/fichas/catalogos').then(r => r.data);
export const getFicha           = (id)            => api.get(`/fichas/${id}`).then(r => r.data);
export const crearCandidato     = (data)          => api.post('/fichas', data).then(r => r.data);
export const editarFicha        = (id, data)      => api.put(`/fichas/${id}`, data).then(r => r.data);
export const cambiarEstadoFicha = (id, data)      => api.post(`/fichas/${id}/estado`, data).then(r => r.data);
export const marcarPasoIngreso  = (id, paso, data) => api.put(`/fichas/${id}/ingreso/${paso}`, data).then(r => r.data);
export const crearEventoFicha   = (id, data)      => api.post(`/fichas/${id}/eventos`, data).then(r => r.data);
export const borrarEventoFicha  = (id, ev)        => api.delete(`/fichas/${id}/eventos/${ev}`).then(r => r.data);
export const crearPertenencia   = (id, data)      => api.post(`/fichas/${id}/pertenencias`, data).then(r => r.data);
export const editarPertenencia  = (id, pid, data) => api.put(`/fichas/${id}/pertenencias/${pid}`, data).then(r => r.data);
export const borrarPertenencia  = (id, pid)       => api.delete(`/fichas/${id}/pertenencias/${pid}`).then(r => r.data);
export const crearPerfil        = (id, data)      => api.post(`/fichas/${id}/perfiles`, data).then(r => r.data);
export const editarPerfil       = (id, pid, data) => api.put(`/fichas/${id}/perfiles/${pid}`, data).then(r => r.data);
export const borrarPerfil       = (id, pid)       => api.delete(`/fichas/${id}/perfiles/${pid}`).then(r => r.data);
export const subirDocumentoFicha = (id, data)     => api.post(`/fichas/${id}/documentos`, data).then(r => r.data);
export const verDocumentoFicha  = (id, doc)       => api.get(`/fichas/${id}/documentos/${doc}`, { responseType: 'blob' }).then(r => r.data);
export const borrarDocumentoFicha = (id, doc)     => api.delete(`/fichas/${id}/documentos/${doc}`).then(r => r.data);
export const buscarAntecedente  = (numero, excluir) => api.get('/fichas/antecedente', { params: { numero, excluir } }).then(r => r.data);
export const resolverAgente     = (nombre)        => api.get('/fichas/resolver', { params: { nombre } }).then(r => r.data);
export const crearTipoTicket    = (data) => api.post('/tickets/tipos', data).then(r => r.data);
export const editarTipoTicket   = (id, data) => api.put(`/tickets/tipos/${id}`, data).then(r => r.data);

// Gastos mensuales de IT
export const getGastos      = (params)     => api.get('/gastos', { params }).then(r => r.data);
export const createGasto    = (data)       => api.post('/gastos', { ...data, edificio_id: data.edificio_id ?? edificioActivo }).then(r => r.data);
export const updateGasto    = (id, data)   => api.put(`/gastos/${id}`, data).then(r => r.data);
export const deleteGasto    = (id)         => api.delete(`/gastos/${id}`).then(r => r.data);
export const exportarGastos = (params)     => api.get('/gastos/exportar', { params, responseType: 'blob' }).then(r => r.data);
export const getGastosResumenMensual = ()  => api.get('/gastos/resumen-mensual').then(r => r.data);
export const getGastosPendientes     = ()  => api.get('/gastos/pendientes').then(r => r.data);

// Bajas: equipos/accesorios dañados sin opción de reparación
export const getBajas      = (params)     => api.get('/bajas', { params }).then(r => r.data);
export const createBaja    = (data)       => api.post('/bajas', { ...data, edificio_id: data.edificio_id ?? edificioActivo }).then(r => r.data);
export const deleteBaja    = (id)         => api.delete(`/bajas/${id}`).then(r => r.data);
export const exportarBajas = (params)     => api.get('/bajas/exportar', { params, responseType: 'blob' }).then(r => r.data);
export const getBajasResumenMensual = ()  => api.get('/bajas/resumen-mensual').then(r => r.data);

// Botón Mágico: estado en vivo (Action1) + wipe remoto. Reservado a admin y
// a cuentas con puede_wipe=true.
export const getBotonMagicoEstado    = ()     => api.get('/boton-magico/estado').then(r => r.data);
export const getBotonMagicoHistorial = ()     => api.get('/boton-magico/historial').then(r => r.data);
export const dispararWipe            = (data) => api.post('/boton-magico/wipe', data).then(r => r.data);

// Tablero de agentes por piso/mesa
// `edificio` (opcional) fija el edificio de la consulta; sin él se usa el activo.
const conEdificio = (edificio) => (edificio != null ? { params: { edificio } } : undefined);
export const getAgentesTablero = (edificio)        => api.get('/agentes/tablero', conEdificio(edificio)).then(r => r.data);
export const moverAgente       = (agente, piso, mesa, edificio) => api.put('/agentes/mover', { agente, piso, mesa }, conEdificio(edificio)).then(r => r.data);
export const setCapacidadMesa  = (capacidad, edificio) => api.put('/edificios/capacidad-mesa', { capacidad }, conEdificio(edificio)).then(r => r.data);
// Resumen de edificios (pisos y agentes) y traslado/intercambio entre edificios
export const getAgentesEdificios = ()              => api.get('/agentes/edificios').then(r => r.data);
export const trasladarAgente   = (datos)           => api.put('/agentes/trasladar', datos).then(r => r.data);
export const getDestinosTraslado = ()              => api.get('/agentes/destinos-traslado').then(r => r.data);
// Stock de accesorios (audífonos, monitores, celulares) por edificio
export const getAccesorios      = (categoria) => api.get('/accesorios', { params: { categoria } }).then(r => r.data);
export const crearAccesorio     = (data)      => api.post('/accesorios', data).then(r => r.data);
export const actualizarAccesorio = (id, data) => api.put(`/accesorios/${id}`, data).then(r => r.data);
export const eliminarAccesorio  = (id)        => api.delete(`/accesorios/${id}`).then(r => r.data);

// Edificios (Fase 2) — solo cuentas de alcance global (admin, observador global)
export const getEdificios   = ()     => api.get('/edificios').then(r => r.data);
export const createEdificio = (data) => api.post('/edificios', data).then(r => r.data);

// Correos corporativos
export const getCorreos          = ()            => api.get('/correos').then(r => r.data);
export const crearPersonaCorreo  = (data)        => api.post('/correos/personas', data).then(r => r.data);
export const editarPersonaCorreo = (id, data)    => api.put(`/correos/personas/${id}`, data).then(r => r.data);
export const ubicarPersonasLote  = (ids, oficina_id, piso) => api.post('/correos/personas/ubicar-lote', { ids, oficina_id, piso }).then(r => r.data);
export const borrarPersonaCorreo = (id)          => api.delete(`/correos/personas/${id}`).then(r => r.data);
export const unirPersonasCorreo   = (id, otra_id) => api.post(`/correos/personas/${id}/unir`, { otra_id }).then(r => r.data);
export const crearCuentaCorreo   = (data)        => api.post('/correos/cuentas', data).then(r => r.data);
export const editarCuentaCorreo  = (id, data)    => api.put(`/correos/cuentas/${id}`, data).then(r => r.data);
export const borrarCuentaCorreo  = (id)          => api.delete(`/correos/cuentas/${id}`).then(r => r.data);
export const guardarClaveCorreo  = (id, clave)   => api.put(`/correos/cuentas/${id}/clave`, { clave }).then(r => r.data);
export const verClaveCorreo      = (id)          => api.post(`/correos/cuentas/${id}/clave/ver`).then(r => r.data);
export const crearCatalogoCorreo = (tipo, data)  => api.post(`/correos/${tipo}`, data).then(r => r.data);
export const editarCatalogoCorreo = (tipo, id, data) => api.put(`/correos/${tipo}/${id}`, data).then(r => r.data);
export const borrarCatalogoCorreo = (tipo, id)   => api.delete(`/correos/${tipo}/${id}`).then(r => r.data);
// Enlace entre el inventario (nombre interno del responsable) y la persona
export const enlazarResponsable  = (responsable, persona_id) => api.post('/correos/enlaces', { responsable, persona_id }).then(r => r.data);
export const crearDesdeResponsable = (responsable, nombre, jerarquia) => api.post('/correos/enlaces/nueva', { responsable, nombre, jerarquia }).then(r => r.data);
export const ignorarResponsable  = (responsable, motivo) => api.post('/correos/enlaces/ignorar', { responsable, motivo }).then(r => r.data);
export const desenlazarResponsable = (responsable, persona_id) => api.delete('/correos/enlaces', { data: { responsable, persona_id } }).then(r => r.data);
export const getHistorialCorreos = (params)      => api.get('/correos/historial', { params }).then(r => r.data);
export const exportarCorreos     = ()            => api.get('/correos/exportar', { responseType: 'blob' }).then(r => r.data);
export const importarCorreos     = (data)        => api.post('/correos/importar', data).then(r => r.data);
export const guardarReglaCorreo  = (jerarquia, proveedores) => api.put('/correos/reglas', { jerarquia, proveedores }).then(r => r.data);
// Correos: acciones de buzón y Zoho
export const generarClaveCorreo  = (id, data)    => api.post(`/correos/cuentas/${id}/clave/generar`, data).then(r => r.data);
export const crearEnZohoCorreo   = (id, data)    => api.post(`/correos/cuentas/${id}/zoho/crear`, data || {}).then(r => r.data);
export const estadoZohoCorreo    = (id, accion)  => api.post(`/correos/cuentas/${id}/zoho/estado`, { accion }).then(r => r.data);
export const guardarEquiposServicio = (id, equipo_ids) => api.put(`/correos/servicios/${id}/equipos`, { equipo_ids }).then(r => r.data);
export const crearZohoCuenta     = (data)        => api.post('/correos/zoho', data).then(r => r.data);
export const editarZohoCuenta    = (id, data)    => api.put(`/correos/zoho/${id}`, data).then(r => r.data);
export const borrarZohoCuenta    = (id)          => api.delete(`/correos/zoho/${id}`).then(r => r.data);
export const dominiosZohoCuenta   = (id, data)    => api.put(`/correos/zoho/${id}/dominios`, data).then(r => r.data);
export const agruparDominiosSueltos = (proveedor) => api.post('/correos/zoho/agrupar-sueltos', { proveedor }).then(r => r.data);
export const conectarZoho        = (id, codigo)  => api.post(`/correos/zoho/${id}/conectar`, { codigo }).then(r => r.data);
export const probarZoho          = (id)          => api.post(`/correos/zoho/${id}/probar`).then(r => r.data);
export const sincronizarZoho     = (id, aplicar) => api.post(`/correos/zoho/${id}/sincronizar`, { aplicar }).then(r => r.data);

// Seguridad (solo admin): riesgos, controles, activos, plan de acción, procedimientos
export const getSeguridadCatalogos   = ()         => api.get('/seguridad/catalogos').then(r => r.data);
export const crearSeguridadActor     = (data)     => api.post('/seguridad/actores', data).then(r => r.data);
export const borrarSeguridadActor    = (id)       => api.delete(`/seguridad/actores/${id}`).then(r => r.data);

export const getSeguridadRiesgos     = ()         => api.get('/seguridad/riesgos').then(r => r.data);
export const crearSeguridadRiesgo    = (data)     => api.post('/seguridad/riesgos', data).then(r => r.data);
export const actualizarSeguridadRiesgo = (id, d)  => api.put(`/seguridad/riesgos/${id}`, d).then(r => r.data);
export const borrarSeguridadRiesgo   = (id)       => api.delete(`/seguridad/riesgos/${id}`).then(r => r.data);

export const getSeguridadControles   = ()         => api.get('/seguridad/controles').then(r => r.data);
export const crearSeguridadControl   = (data)     => api.post('/seguridad/controles', data).then(r => r.data);
export const actualizarSeguridadControl = (id, d) => api.put(`/seguridad/controles/${id}`, d).then(r => r.data);
export const borrarSeguridadControl  = (id)       => api.delete(`/seguridad/controles/${id}`).then(r => r.data);

export const getSeguridadActivos     = ()         => api.get('/seguridad/activos').then(r => r.data);
export const crearSeguridadActivo    = (data)     => api.post('/seguridad/activos', data).then(r => r.data);
export const actualizarSeguridadActivo = (id, d)  => api.put(`/seguridad/activos/${id}`, d).then(r => r.data);
export const borrarSeguridadActivo   = (id)       => api.delete(`/seguridad/activos/${id}`).then(r => r.data);

export const getSeguridadAcciones    = ()         => api.get('/seguridad/acciones').then(r => r.data);
export const crearSeguridadAccion    = (data)     => api.post('/seguridad/acciones', data).then(r => r.data);
export const actualizarSeguridadAccion = (id, d)  => api.put(`/seguridad/acciones/${id}`, d).then(r => r.data);
export const borrarSeguridadAccion   = (id)       => api.delete(`/seguridad/acciones/${id}`).then(r => r.data);

export const getSeguridadProcedimientos = ()      => api.get('/seguridad/procedimientos').then(r => r.data);
export const crearDocumentoSgsi      = (data)     => api.post('/seguridad/procedimientos', data).then(r => r.data);
export const actualizarDocumentoSgsi = (id, d)    => api.put(`/seguridad/procedimientos/${id}`, d).then(r => r.data);
export const borrarDocumentoSgsi     = (id)       => api.delete(`/seguridad/procedimientos/${id}`).then(r => r.data);
export const getRolesSgsi            = ()         => api.get('/seguridad/sgsi/roles').then(r => r.data);
export const getAreasSgsi            = ()         => api.get('/seguridad/sgsi/areas').then(r => r.data);
export const crearRolSgsi            = (data)     => api.post('/seguridad/sgsi/roles', data).then(r => r.data);
export const actualizarRolSgsi       = (id, d)    => api.put(`/seguridad/sgsi/roles/${id}`, d).then(r => r.data);
export const borrarRolSgsi           = (id)       => api.delete(`/seguridad/sgsi/roles/${id}`).then(r => r.data);

// Integraciones → Telegram (solo admin)
export const getTelegramEstado    = ()         => api.get('/telegram/estado').then(r => r.data);
export const setTelegramConfig    = (data)     => api.put('/telegram/config', data).then(r => r.data);
export const getTelegramDestinos  = ()         => api.get('/telegram/destinos').then(r => r.data);
export const crearTelegramDestino = (data)     => api.post('/telegram/destinos', data).then(r => r.data);
export const editarTelegramDestino = (id, d)   => api.put(`/telegram/destinos/${id}`, d).then(r => r.data);
export const borrarTelegramDestino = (id)      => api.delete(`/telegram/destinos/${id}`).then(r => r.data);
export const probarTelegramDestino = (id)      => api.post(`/telegram/destinos/${id}/prueba`).then(r => r.data);
export const detectarTelegramChats = ()        => api.get('/telegram/detectar').then(r => r.data);
export const enviarTelegramResumen = ()        => api.post('/telegram/resumen/enviar').then(r => r.data);
export const getTelegramMensajes  = (params)   => api.get('/telegram/mensajes', { params }).then(r => r.data);
// Catálogos de opciones (listas para las entradas de datos)
export const getCatalogos          = (tipo)      => api.get('/catalogos', { params: tipo ? { tipo } : undefined }).then(r => r.data);
export const crearValorCatalogo    = (data)      => api.post('/catalogos', data).then(r => r.data);
export const editarValorCatalogo   = (id, data)  => api.put(`/catalogos/${id}`, data).then(r => r.data);
export const borrarValorCatalogo   = (id)        => api.delete(`/catalogos/${id}`).then(r => r.data);
export const usosValorCatalogo     = (id)        => api.get(`/catalogos/${id}/usos`).then(r => r.data);
export const ordenarCatalogo       = (ids)       => api.put('/catalogos/orden', { ids }).then(r => r.data);
export const revisarCatalogo       = (tipo)      => api.get('/catalogos/revision', { params: { tipo } }).then(r => r.data);
export const unificarCatalogo      = (tipo, grupos) => api.post('/catalogos/unificar', { tipo, grupos }).then(r => r.data);
export const getSolicitudesCatalogo = (estado)   => api.get('/catalogos/solicitudes', { params: estado ? { estado } : undefined }).then(r => r.data);
export const pedirValorCatalogo    = (data)      => api.post('/catalogos/solicitudes', data).then(r => r.data);
export const resolverSolicitudCatalogo = (id, data) => api.put(`/catalogos/solicitudes/${id}`, data).then(r => r.data);

// Recorrido: Edificio › Piso › Mesa › Agente (ver docs/DISENO_UX.md)
const enc = encodeURIComponent;
export const getRecorridoEdificios = ()               => api.get('/recorrido/edificios').then(r => r.data);
export const getRecorridoEdificio  = (id)             => api.get(`/recorrido/edificios/${id}`).then(r => r.data);
export const getRecorridoPiso      = (id, piso)       => api.get(`/recorrido/edificios/${id}/pisos/${enc(piso)}`).then(r => r.data);
export const getRecorridoMesa      = (id, piso, mesa) => api.get(`/recorrido/edificios/${id}/pisos/${enc(piso)}/mesas/${enc(mesa)}`).then(r => r.data);
export const getUbicacionAgente    = (id)             => api.get(`/recorrido/ubicacion/agente/${id}`).then(r => r.data);
export const getUbicacionEquipo    = (id)             => api.get(`/recorrido/ubicacion/equipo/${id}`).then(r => r.data);
export const buscarTodo            = (q)              => api.get('/recorrido/buscar', { params: { q } }).then(r => r.data);

// ── Tickets (rediseño) ──
// Cola de trabajo: Abierto → En curso → Esperando → Resuelto (ver tickets.js)
export const getColaTickets      = (filtros = {}) => api.get('/cola', { params: filtros }).then(r => r.data);
export const getTicketsDe        = ({ personaId, equipoId }) => api.get('/cola', { params: { persona_id: personaId ?? undefined, equipo_id: equipoId ?? undefined, edificio: undefined } }).then(r => r.data);
export const getOpcionesTicket   = (edificioId) => api.get('/cola/opciones', { params: { edificio_id: edificioId ?? undefined } }).then(r => r.data);
export const getTicket           = (id)           => api.get(`/cola/${id}`).then(r => r.data);
export const crearTicketCola     = (data)         => api.post('/cola', data).then(r => r.data);
export const cambiarTicket       = (id, data)     => api.patch(`/cola/${id}`, data).then(r => r.data);
export const comentarTicket      = (id, texto)    => api.post(`/cola/${id}/comentarios`, { texto }).then(r => r.data);
// El encargado de credenciales carga los usuarios de CRM, CROCO y VOISO; con los tres el ticket se cierra solo
export const cargarCredenciales  = (id, data)     => api.post(`/cola/${id}/credenciales`, data).then(r => r.data);
export const revocarAccesos     = (id, data)     => api.post(`/cola/${id}/revocar`, data).then(r => r.data);
// Agentes y equipos elegibles para un ticket (sin limitar al edificio activo)
export const getElegiblesTicket  = ()             => api.get('/tickets/catalogo', { params: { edificio: undefined } }).then(r => r.data);
// ── Gobernanza (rediseño) ──
export const getGobernanzaResumen   = ()         => api.get('/gobernanza/resumen').then(r => r.data);
export const getPlanAcciones        = ()         => api.get('/gobernanza/acciones').then(r => r.data);
export const actualizarPlanAccion   = (id, d)    => api.put(`/gobernanza/acciones/${id}`, d).then(r => r.data);
export const getEvidenciaControles  = ()         => api.get('/gobernanza/controles/evidencia').then(r => r.data);
export const guardarEvidenciaControl = (id, d)   => api.put(`/gobernanza/controles/${encodeURIComponent(id)}/evidencia`, d).then(r => r.data);
export const getSistemaResumen      = ()         => api.get('/gobernanza/sistema').then(r => r.data);
export const getRegistroEventos     = (params)   => api.get('/gobernanza/registro/eventos', { params }).then(r => r.data);
// ── Inventario (rediseño) ──
// Ciclo de vida del equipo (Bodega → Asignado → Reparación → Baja) y kit del
// puesto del agente. `edificio` (opcional) fija el edificio de la lista.
export const getInventario         = (edificio)       => api.get('/inventario/equipos', conEdificio(edificio)).then(r => r.data);
export const getFichaEquipo        = (id)             => api.get(`/inventario/equipos/${id}`).then(r => r.data);
export const asignarEquipo         = (id, data)       => api.post(`/inventario/equipos/${id}/asignar`, data).then(r => r.data);
export const devolverEquipo        = (id, data)       => api.post(`/inventario/equipos/${id}/devolver`, data).then(r => r.data);
export const enviarAReparacion     = (id, data)       => api.post(`/inventario/equipos/${id}/reparacion`, data).then(r => r.data);
export const registrarReparacion   = (id, data)       => api.post(`/inventario/equipos/${id}/resultado`, data).then(r => r.data);
export const darDeBajaEquipo       = (id, data)       => api.post(`/inventario/equipos/${id}/baja`, data).then(r => r.data);
export const getKitAgente          = (personaId)      => api.get(`/inventario/agente/${personaId}`).then(r => r.data);
export const entregarAccesorio     = (personaId, data) => api.post(`/inventario/agente/${personaId}/accesorios`, data).then(r => r.data);
export const devolverAccesorio     = (id, data)       => api.post(`/inventario/accesorios/${id}/devolver`, data).then(r => r.data);
export const getAccesoriosEntregados = (edificio)     => api.get('/inventario/accesorios-entregados', conEdificio(edificio)).then(r => r.data);
// ── Alta directa de un agente (recorrido Edificio › Piso › Mesa) ──
// Crea al agente ya activo con su dispositivo; el servidor abre el ticket de
// credenciales (CRM, CROCO, VOISO) y avisa por Telegram.
export const crearAgente           = (datos)          => api.post('/fichas/alta', datos).then(r => r.data);
// ── Evidencias de los controles (manuales y automáticas del alta/baja) ──
// params: { control_id, origen: 'automatica'|'manual', sla: 'vencido' }
export const getEvidencias          = (params)   => api.get('/gobernanza/evidencias', { params }).then(r => r.data);
export const crearEvidencia         = (d)        => api.post('/gobernanza/evidencias', d).then(r => r.data);

// Contraseña guardada (cifrada) de un perfil en CRM / CROCO / VOISO. Cada
// vista queda registrada en la línea de tiempo del agente, sin el valor.
export const verClavePerfil      = (id, pid)          => api.post(`/fichas/${id}/perfiles/${pid}/clave/ver`).then(r => r.data);
export const verClaveCredencial  = (ticketId, sistema) => api.post(`/cola/${ticketId}/credenciales/${sistema}/clave/ver`).then(r => r.data);
// ── Subir agentes desde Excel (una fila = un agente) ──
// data: { nombre, archivo (base64), aplicar }. Con aplicar=false es la vista previa.
export const subirAgentesExcel   = (data)             => api.post('/importar-agentes', data).then(r => r.data);
// Prueba de todos los avisos de Telegram
export const getTelegramMuestras  = ()         => api.get('/telegram/muestras').then(r => r.data);
export const enviarTelegramMuestras = (eventos) => api.post('/telegram/muestras/enviar', { eventos }, { timeout: 600000 }).then(r => r.data);
// Marca del proyecto de un edificio (CRM de sus agentes y nombre de su grupo de Telegram)
export const setMarcaEdificio = (id, marca) => api.put(`/edificios/${id}/marca`, { marca }).then(r => r.data);
