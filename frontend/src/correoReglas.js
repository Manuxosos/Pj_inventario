// Reglas compartidas para pedir un correo (las usan Correos y la ficha del agente)
const slug = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// nombre.apellido@dominio a partir del nombre de la persona
export function sugerirCorreo(nombre, dominio) {
  if (!dominio) return '';
  const partes = slug(nombre).split(/[^a-z]+/).filter(Boolean);
  if (!partes.length) return '';
  return `${partes.length > 1 ? `${partes[0]}.${partes[partes.length - 1]}` : partes[0]}@${dominio}`;
}

// La regla de una jerarquía es la lista de proveedores permitidos (vacía = cualquiera)
export const permitido = (reglas, jerarquia, proveedor) => {
  const r = reglas?.[jerarquia] || [];
  return r.length === 0 || r.includes(proveedor);
};

// Servicio sugerido para un pedido: del país pedido (o el de la oficina) y
// que cumpla la regla de la jerarquía.
export function servicioSugerido(datos, jerarquia, pais) {
  const delPais = datos.servicios.filter(s => !pais || s.pais === pais);
  const lista = delPais.length ? delPais : datos.servicios;
  return lista.find(s => permitido(datos.reglas, jerarquia, s.proveedor)) || lista[0] || null;
}

export const etiquetaServicio = (s) => `${s.proveedor} · ${s.dominio}${s.pais ? ` (${s.pais})` : ''}`;
