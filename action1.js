// Integración con Action1 (RMM) para "Botón Mágico": trae el estado en vivo
// de los equipos gestionados y dispara el script de wipe remoto. Las
// credenciales viven solo en el .env del servidor — el frontend nunca habla
// directo con Action1, siempre pasa por nuestro propio backend.
require('dotenv').config();

const BASE_URL = process.env.ACTION1_BASE_URL;       // ej: https://app.na-2.action1.com
const CLIENT_ID = process.env.ACTION1_CLIENT_ID;
const CLIENT_SECRET = process.env.ACTION1_CLIENT_SECRET;
const ORG_ID = process.env.ACTION1_ORG_ID;
const WIPE_SCRIPT_ID = process.env.ACTION1_WIPE_SCRIPT_ID;

function configurado() {
  return !!(BASE_URL && CLIENT_ID && CLIENT_SECRET && ORG_ID && WIPE_SCRIPT_ID);
}

let tokenCache = { token: null, expiraEn: 0 };

async function obtenerToken() {
  if (tokenCache.token && Date.now() < tokenCache.expiraEn) return tokenCache.token;

  const res = await fetch(`${BASE_URL}/api/3.0/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET }).toString(),
  });
  if (!res.ok) throw new Error(`No se pudo autenticar con el servicio de wipe remoto (HTTP ${res.status})`);
  const data = await res.json();
  // Renovamos 60s antes de que expire de verdad, para no quedarnos sin margen a mitad de una llamada.
  tokenCache = { token: data.access_token, expiraEn: Date.now() + (data.expires_in - 60) * 1000 };
  return tokenCache.token;
}

async function llamar(path, opciones = {}) {
  const token = await obtenerToken();
  const res = await fetch(`${BASE_URL}/api/3.0${path}`, {
    ...opciones,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opciones.headers || {}) },
  });
  const texto = await res.text();
  let data;
  try { data = texto ? JSON.parse(texto) : {}; } catch { data = { raw: texto }; }
  if (!res.ok) {
    const msg = data?.user_message || data?.developer_message || `HTTP ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status, data });
  }
  return data;
}

// Trae todos los endpoints gestionados (pagina sola si hay más de una página).
async function listarEndpoints() {
  const items = [];
  const limit = 100;
  let from = 0;
  for (;;) {
    const data = await llamar(`/endpoints/managed/${ORG_ID}?fields=*&limit=${limit}&from=${from}`);
    items.push(...(data.items || []));
    const total = parseInt(data.total_items || '0', 10);
    from += limit;
    if (!data.items?.length || from >= total) break;
  }
  return items;
}

// Dispara el script de wipe sobre uno o varios endpoints de Action1 (sus IDs
// de Action1, no los nuestros) en una sola automatización. `endpointIds` debe
// venir ya resuelto y verificado por el llamador — este módulo no valida
// permisos ni a qué equipo de nuestro inventario corresponde cada uno.
async function dispararWipe(endpointIds, nombre) {
  const body = {
    name: nombre || `Wipe remoto (${new Date().toISOString()})`,
    endpoints: endpointIds.map(id => ({ id, type: 'Endpoint' })),
    actions: [
      {
        name: 'Remote Wipe',
        template_id: 'run_script',
        params: { run_script_id: WIPE_SCRIPT_ID },
      },
    ],
  };
  return llamar(`/automations/instances/${ORG_ID}`, { method: 'POST', body: JSON.stringify(body) });
}

module.exports = { configurado, listarEndpoints, dispararWipe };
