// Reglas de los datos de una persona: las mismas en el alta, la ficha y las
// importaciones (el servidor aplica las mismas en validar.js de la raíz).

// Conectores que quedan en minúscula salvo al inicio: "María de la Cruz"
const MENORES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'do', 'dos', 'van', 'von']);

// "juan  PÉREZ-gómez" → "Juan Pérez-Gómez". Solo letras, espacios, guion y apóstrofo.
export function nombrePropio(texto) {
  const limpio = String(texto || '').replace(/[^\p{L}\s'’-]/gu, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase('es');
  return limpio.split(' ').map((p, i) => (i > 0 && MENORES.has(p) ? p
    : p.replace(/(^|[-'’])(\p{L})/gu, (_, sep, l) => sep + l.toLocaleUpperCase('es')))).join(' ');
}

// Mientras escribe: quita lo que no puede ir en un nombre (números, símbolos)
export const soloLetras = (texto) => String(texto || '').replace(/[^\p{L}\s'’-]/gu, '');

// Cédula y DNI: solo números. Pasaporte y otros: letras y números en mayúscula.
export const SOLO_NUMEROS = new Set(['cedula', 'dni']);
export function limpiarDocumento(tipo, valor) {
  const v = String(valor || '');
  return SOLO_NUMEROS.has(tipo || 'cedula') ? v.replace(/\D/g, '') : v.replace(/[^0-9a-z]/gi, '').toUpperCase();
}
export const documentoValido = (tipo, valor) => (SOLO_NUMEROS.has(tipo || 'cedula') ? /^\d{5,20}$/ : /^[0-9A-Z]{4,20}$/).test(String(valor || ''));

// nombre@dominio.ext, sin espacios ni tildes en la dirección
const CORREO = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
export const limpiarCorreo = (c) => String(c || '').trim().toLowerCase();
export const correoValido = (c) => CORREO.test(limpiarCorreo(c));
