// ── Listas de opciones de la ficha del agente ────────────────────────────────
// Todo lo que en la ficha se elige de una lista (tipo de documento, motivos,
// estados, sistemas, tipos de evento...) vive acá, en un solo lugar, y se
// sirve por GET /api/fichas/catalogos. Cuando exista la tabla genérica de
// catálogos, estas listas se pasan a esa tabla sin tocar el resto.
//
// Cada opción es { id, nombre } (id = lo que se guarda en la BD; nombre = lo
// que se muestra). Los ids no se cambian una vez en uso.

const TIPOS_DOCUMENTO = [
  { id: 'cedula', nombre: 'Cédula de identidad' },
  { id: 'dni', nombre: 'DNI' },
  { id: 'pasaporte', nombre: 'Pasaporte' },
  { id: 'carnet_extranjeria', nombre: 'Carnet de extranjería' },
  { id: 'otro', nombre: 'Otro documento' },
];

// Lado o tipo de imagen del documento subido
const LADOS_DOCUMENTO = [
  { id: 'frente', nombre: 'Frente' },
  { id: 'dorso', nombre: 'Dorso' },
  { id: 'completo', nombre: 'Documento completo (PDF)' },
];

// Ciclo de vida: candidato → tomado (en ingreso) → activo; o no_tomado; y baja
const ESTADOS_AGENTE = [
  { id: 'candidato', nombre: 'Candidato' },
  { id: 'tomado', nombre: 'Tomado (en ingreso)' },
  { id: 'activo', nombre: 'Activo' },
  { id: 'no_tomado', nombre: 'No tomado' },
  { id: 'baja', nombre: 'De baja' },
];

const MOTIVOS_NO_TOMADO = [
  { id: 'no_aprobo_entrevista', nombre: 'No aprobó la entrevista' },
  { id: 'no_se_presento', nombre: 'No se presentó' },
  { id: 'documentacion_incompleta', nombre: 'Documentación incompleta o inválida' },
  { id: 'identidad_no_verificada', nombre: 'Identidad no verificada' },
  { id: 'perfil_no_adecuado', nombre: 'Perfil no adecuado al puesto' },
  { id: 'desistio', nombre: 'Desistió del puesto' },
  { id: 'sin_vacantes', nombre: 'Sin vacantes en ese momento' },
  { id: 'antecedente_negativo', nombre: 'Antecedente negativo en la empresa' },
  { id: 'otro', nombre: 'Otro (ver nota)' },
];

const MOTIVOS_BAJA = [
  { id: 'renuncia', nombre: 'Renuncia voluntaria' },
  { id: 'abandono', nombre: 'Abandono del puesto' },
  { id: 'despido_desempeno', nombre: 'Despido por desempeño' },
  { id: 'despido_disciplinario', nombre: 'Despido disciplinario' },
  { id: 'fin_contrato', nombre: 'Fin de contrato o período de prueba' },
  { id: 'reestructuracion', nombre: 'Reestructuración / cierre de mesa' },
  { id: 'traslado_empresa', nombre: 'Pasó a otra empresa del grupo' },
  { id: 'no_completo_ingreso', nombre: 'No completó el ingreso' },
  { id: 'otro', nombre: 'Otro (ver nota)' },
];

// Checklist de ingreso (proceso PRO-01 "Ingreso de nuevos agentes").
// auto = el sistema lo marca solo cuando detecta que ya está.
const PASOS_INGRESO = [
  { id: 'nombre_interno', nombre: 'Nombre interno asignado', auto: true, ayuda: 'Se marca solo al cargarle un nombre interno.' },
  { id: 'team_leader', nombre: 'Team Leader asignado', auto: true, ayuda: 'Se marca solo al elegirle un Team Leader.' },
  { id: 'correo', nombre: 'Correo corporativo', auto: true, ayuda: 'Se marca solo cuando tiene un correo Creado o Activo en Correos.' },
  { id: 'crm', nombre: 'Credenciales de CRM', auto: true, ayuda: 'Se marca solo cuando su perfil de CRM está Activo.' },
  { id: 'croco', nombre: 'Credenciales de CROCO', auto: true, ayuda: 'Se marca solo cuando su perfil de CROCO está Activo.' },
  { id: 'voiso', nombre: 'Credenciales de Voiso', auto: true, ayuda: 'Se marca solo cuando su perfil de Voiso está Activo.' },
  { id: 'equipos', nombre: 'Equipos entregados por IT', auto: true, ayuda: 'Se marca solo cuando tiene al menos un equipo asignado en el Inventario.' },
  { id: 'capacitacion', nombre: 'Prueba de equipos y capacitación', auto: false },
  { id: 'usuario', nombre: 'Usuario asignado (máscara)', auto: false },
  { id: 'verificacion_final', nombre: 'Verificación final', auto: false, ayuda: 'Se marca al final, cuando todo lo demás está listo.' },
];

const ESTADOS_PASO = [
  { id: 'pendiente', nombre: 'Pendiente' },
  { id: 'hecho', nombre: 'Hecho' },
  { id: 'no_aplica', nombre: 'No aplica' },
];

// Campos de un perfil en un sistema: mismas etiquetas, ayudas y límites en
// el ticket de credenciales y en la ficha del agente (los dos se arman desde
// acá). La contraseña se guarda cifrada (persona_perfiles.clave_cifrada) y
// nunca viaja en las listas: solo con "Ver", que queda registrado.
const CAMPOS_PERFIL = {
  usuario: { nombre: 'Usuario', ayuda: 'Ej. nombre.apellido', max: 120, requerido: true },
  clave: { nombre: 'Contraseña', ayuda: 'Opcional, recomendada', max: 200, secreto: true },
  marca: { nombre: 'Marca', ayuda: 'Elegir…', max: 120, lista: 'marcas' },
  rol: { nombre: 'Rol', ayuda: 'Elegir…', max: 40, lista: 'roles' },
  extension: { nombre: 'Extensión', ayuda: 'Ej. 1043', max: 30 },
};

// Sistemas donde el agente tiene (o pide) un perfil. `campos` = qué datos
// se cargan de ese sistema, en orden: siempre usuario y contraseña primero,
// luego lo propio de cada sistema.
const SISTEMAS = [
  { id: 'crm', nombre: 'CRM', campos: ['usuario', 'clave', 'marca', 'rol'] },
  { id: 'voiso', nombre: 'Voiso', campos: ['usuario', 'clave', 'extension'] },
  { id: 'croco', nombre: 'CROCO', campos: ['usuario', 'clave'] },
  // Theatlant (telefonía): opcional, no cuenta para "listo para trabajar"
  { id: 'theatlant', nombre: 'Theatlant', campos: ['usuario', 'clave'] },
  { id: 'telegram', nombre: 'Telegram', campos: ['usuario'] },
];

// Valor limpio de un campo de perfil (sin espacios a los lados y con su largo máximo)
const valorCampo = (campo, v) => String(v ?? '').trim().slice(0, CAMPOS_PERFIL[campo]?.max ?? 120);

const ESTADOS_PERFIL = [
  { id: 'pedido', nombre: 'Pedido' },
  { id: 'activo', nombre: 'Activo' },
  { id: 'suspendido', nombre: 'Suspendido' },
  { id: 'revocado', nombre: 'Revocado' },
];

const ROLES_CRM = [
  { id: 'agente', nombre: 'Agente' },
  { id: 'team_leader', nombre: 'Team Leader' },
  { id: 'retencion', nombre: 'Retención' },
  { id: 'head', nombre: 'Head' },
  { id: 'soporte', nombre: 'Soporte' },
  { id: 'administrador', nombre: 'Administrador' },
];

// Marcas / proyectos del CRM conocidos (se suman los proyectos cargados en
// los equipos de Correos)
const MARCAS_CRM = [
  { id: 'ScreenerMarket', nombre: 'ScreenerMarket' },
  { id: 'Orbex', nombre: 'Orbex' },
  { id: 'Aurum', nombre: 'Aurum' },
  { id: 'Ete Group', nombre: 'Ete Group' },
];

const JERARQUIAS = [
  { id: 'Head', nombre: 'Head' },
  { id: 'Responsable de área', nombre: 'Responsable de área' },
  { id: 'Team Leader', nombre: 'Team Leader' },
  { id: 'Agente', nombre: 'Agente' },
];

// Áreas conocidas (se suman las que ya existen en el registro)
const AREAS = [
  { id: 'Conversión', nombre: 'Conversión' },
  { id: 'Retención', nombre: 'Retención' },
  { id: 'Ventas', nombre: 'Ventas' },
  { id: 'Recovery', nombre: 'Recovery' },
  { id: 'CRM', nombre: 'CRM' },
  { id: 'Brand', nombre: 'Brand' },
];

// Línea de tiempo de RRHH. manual = se puede cargar a mano desde la ficha;
// el resto lo registra el sistema cuando cambia el dato.
const TIPOS_EVENTO = [
  { id: 'postulacion', nombre: 'Postulación', manual: false, grupo: 'ciclo' },
  { id: 'verificacion_head', nombre: 'Recepción y verificación (Head)', manual: true, grupo: 'ciclo' },
  { id: 'entrevista', nombre: 'Entrevista', manual: true, grupo: 'ciclo' },
  { id: 'tomado', nombre: 'Tomado', manual: false, grupo: 'ciclo' },
  { id: 'no_tomado', nombre: 'No tomado', manual: false, grupo: 'ciclo' },
  { id: 'paso_ingreso', nombre: 'Paso de ingreso', manual: false, grupo: 'ciclo' },
  { id: 'ingreso', nombre: 'Ingreso completo (activo)', manual: false, grupo: 'ciclo' },
  { id: 'baja', nombre: 'Baja', manual: false, grupo: 'ciclo' },
  { id: 'reingreso', nombre: 'Reingreso', manual: false, grupo: 'ciclo' },
  { id: 'cambio_tl', nombre: 'Cambio de Team Leader', manual: false, grupo: 'puesto' },
  { id: 'cambio_mesa', nombre: 'Cambio de mesa', manual: false, grupo: 'puesto' },
  { id: 'cambio_area', nombre: 'Cambio de área', manual: false, grupo: 'puesto' },
  { id: 'cambio_oficina', nombre: 'Cambio de oficina / edificio', manual: false, grupo: 'puesto' },
  { id: 'cambio_jerarquia', nombre: 'Cambio de jerarquía', manual: false, grupo: 'puesto' },
  { id: 'pertenencia', nombre: 'Pertenencia a oficina', manual: false, grupo: 'puesto' },
  { id: 'identidad', nombre: 'Cambio de identidad / documento', manual: false, grupo: 'datos' },
  { id: 'documento', nombre: 'Documento (subido, visto, quitado)', manual: false, grupo: 'datos' },
  { id: 'perfil', nombre: 'Perfil en sistemas', manual: false, grupo: 'sistemas' },
  { id: 'capacitacion', nombre: 'Capacitación', manual: true, grupo: 'rrhh' },
  { id: 'licencia', nombre: 'Licencia / ausencia', manual: true, grupo: 'rrhh' },
  { id: 'llamado_atencion', nombre: 'Llamado de atención', manual: true, grupo: 'rrhh' },
  { id: 'reconocimiento', nombre: 'Reconocimiento', manual: true, grupo: 'rrhh' },
  { id: 'nota', nombre: 'Nota', manual: true, grupo: 'rrhh' },
];

// Fuentes que se unen en la línea de tiempo de la ficha (para filtrar)
const FUENTES_LINEA = [
  { id: 'rrhh', nombre: 'RRHH' },
  { id: 'registro', nombre: 'Registro / Correos' },
  { id: 'equipos', nombre: 'Equipos' },
  { id: 'tickets', nombre: 'Tickets' },
];

const ids = (lista) => lista.map(x => x.id);
const nombreDe = (lista, id) => lista.find(x => x.id === id)?.nombre || id || '';

module.exports = {
  TIPOS_DOCUMENTO, LADOS_DOCUMENTO, ESTADOS_AGENTE, MOTIVOS_NO_TOMADO, MOTIVOS_BAJA,
  PASOS_INGRESO, ESTADOS_PASO, SISTEMAS, CAMPOS_PERFIL, valorCampo, ESTADOS_PERFIL, ROLES_CRM, MARCAS_CRM,
  JERARQUIAS, AREAS, TIPOS_EVENTO, FUENTES_LINEA, ids, nombreDe,
};
