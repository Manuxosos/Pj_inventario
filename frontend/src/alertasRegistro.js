// Lista de lo que rompe la correlación del sistema (correo sin agente
// ubicado, buzón sin persona, equipo sin agente). Se muestra en Edificios
// y en Agentes; cada alerta lleva a donde se corrige.
export function itemsAlertas(a) {
  if (!a) return [];
  const l = [];
  const se = a.personasSinEdificio;
  if (se?.total) l.push({
    key: 'sin-edificio', tono: 'rojo', n: se.total, sec: 'sinUbicacion',
    titulo: `${se.total} ${se.total === 1 ? 'persona con correo no está' : 'personas con correo no están'} en ningún edificio`,
    detalle: `${se.porOficina.map(o => `${o.n} en "${o.oficina}"`).join(', ')}. No aparecen en Agentes ni en los edificios hasta asignarlas a uno real.`,
  });
  if (a.correosSinPersona) l.push({
    key: 'correo-sin-persona', tono: 'rojo', n: a.correosSinPersona, sec: 'sinUbicacion',
    titulo: `${a.correosSinPersona} ${a.correosSinPersona === 1 ? 'buzón sin persona' : 'buzones sin persona'}`,
    detalle: 'Un correo siempre es de un agente: asígnalos o dalos de baja.',
  });
  if (a.inventarioSinPersona) l.push({
    key: 'inv-sin-persona', tono: 'ambar', n: a.inventarioSinPersona, sec: 'sinEnlazar',
    titulo: `${a.inventarioSinPersona} ${a.inventarioSinPersona === 1 ? 'responsable del inventario sin ID de agente' : 'responsables del inventario sin ID de agente'}`,
    detalle: 'Tienen equipos pero no están en el registro de agentes.',
  });
  return l;
}

