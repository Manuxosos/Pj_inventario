// ── Normalizadores comunes de datos de personas ──────────────────────────────
// Mismas reglas en el formulario de alta y en la carga desde Excel.

// Palabras que van en minúscula dentro de un nombre (salvo al inicio)
const CONECTORES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);

// "  maría  DEL carmen o'neil-pérez " → "María del Carmen O'Neil-Pérez"
function nombrePropio(s) {
  const limpio = String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!limpio) return '';
  return limpio.split(' ').map((palabra, i) => {
    if (i > 0 && CONECTORES.has(palabra)) return palabra;
    return palabra.replace(/(^|['’-])(\p{L})/gu, (_, sep, letra) => sep + letra.toUpperCase());
  }).join(' ');
}

// Documento según su tipo (vacío = cédula).
// Cédula / DNI: solo números (se quitan espacios, puntos y guiones).
// Pasaporte / otros: letras y números, en mayúsculas.
// Devuelve { valor, error } (error = null si está bien; valor '' si vino vacío).
function limpiarDocumento(tipo, valor) {
  const t = String(tipo || '').trim().toLowerCase() || 'cedula';
  const v = String(valor ?? '').replace(/[\s.\-–—]/g, '').toUpperCase();
  if (!v) return { valor: '', error: null };
  if (t === 'cedula' || t === 'dni') {
    if (!/^\d+$/.test(v)) return { valor: v, error: t === 'dni' ? 'el DNI solo lleva números' : 'la cédula solo lleva números' };
    return { valor: v, error: null };
  }
  if (!/^[A-Z0-9]+$/.test(v)) return { valor: v, error: 'el documento solo lleva letras y números' };
  return { valor: v, error: null };
}

// algo@dominio.tld, sin espacios
const RE_CORREO = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
const correoValido = (s) => RE_CORREO.test(String(s ?? '').trim());

module.exports = { nombrePropio, limpiarDocumento, correoValido };
