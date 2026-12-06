// ── Cifrado de datos sensibles en la BD (AES-256-GCM) ────────────────────────
// Llave por contexto: cada uso (documentos de identidad de los agentes, ...)
// tiene su propia llave derivada con HKDF de CORREOS_CLAVE_KEY (o de
// JWT_SECRET si no está), así una llave nunca descifra datos de otro uso.
// Las claves de correo (correos.js) siguen con su propio esquema "v1".
const crypto = require('crypto');

const llaves = new Map();
function llave(contexto) {
  if (!llaves.has(contexto)) {
    const base = process.env.CORREOS_CLAVE_KEY || process.env.JWT_SECRET;
    if (!base) throw new Error('Falta CORREOS_CLAVE_KEY o JWT_SECRET para cifrar');
    llaves.set(contexto, Buffer.from(crypto.hkdfSync('sha256', base, 'officetech', contexto, 32)));
  }
  return llaves.get(contexto);
}

// Devuelve un Buffer: versión (1 byte) | iv (12) | tag (16) | datos cifrados
function cifrarBuffer(datos, contexto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', llave(contexto), iv);
  const cifrado = Buffer.concat([c.update(datos), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), cifrado]);
}

function descifrarBuffer(guardado, contexto) {
  const b = Buffer.from(guardado);
  if (b[0] !== 1) throw new Error('formato de cifrado desconocido');
  const d = crypto.createDecipheriv('aes-256-gcm', llave(contexto), b.subarray(1, 13));
  d.setAuthTag(b.subarray(13, 29));
  return Buffer.concat([d.update(b.subarray(29)), d.final()]);
}

module.exports = { cifrarBuffer, descifrarBuffer };
