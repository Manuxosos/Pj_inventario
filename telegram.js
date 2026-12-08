// ── Cliente mínimo de la Bot API de Telegram ─────────────────────────────────
// Solo lo que usa OfficeTech: getMe (estado), sendMessage (avisos) y
// getUpdates (detectar los grupos donde está el bot). Usa el fetch de Node,
// sin dependencias.
//
// El token sale de TELEGRAM_BOT_TOKEN en el .env del servidor y nunca se
// loguea ni se devuelve al navegador. Sin token todo funciona en modo
// SIMULADO: no se llama a la red y el aviso queda registrado como "simulado".
//
// Los envíos van en fila (uno a la vez, con una pausa corta) para no pasarse
// del límite de Telegram; si igual responde 429, se espera lo que pide
// (retry_after) y se reintenta un número limitado de veces.

const API = 'https://api.telegram.org';
const TIMEOUT_MS = 10000;
const INTENTOS = 3;
const ESPERA_MAX_MS = 30000;   // nunca esperar más que esto por un 429
const PAUSA_ENTRE_ENVIOS_MS = 350;
const LARGO_MAX = 4096;        // límite de Telegram por mensaje

const token = () => String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const modo  = () => (token() ? 'real' : 'simulado');

// Escape para parse_mode HTML: Telegram solo exige &, < y >.
const escapar = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const dormir = (ms) => new Promise(r => setTimeout(r, ms));

// Cualquier texto de error pasa por acá antes de guardarse o devolverse, por
// si alguna capa (fetch, proxy) llegara a incluir la URL con el token.
function sinToken(texto) {
  const t = token();
  let s = String(texto ?? '');
  if (t) s = s.split(t).join('***');
  return s.replace(/bot\d+:[A-Za-z0-9_-]{20,}/g, 'bot***');
}

class ErrorTelegram extends Error {
  constructor(mensaje, { codigo = null, parametros = null } = {}) {
    super(sinToken(mensaje));
    this.codigo = codigo;          // error_code de Telegram (400, 403, 429…) o null si fue de red
    this.parametros = parametros;  // p. ej. { migrate_to_chat_id } o { retry_after }
  }
}

// Una llamada a la API con timeout y reintentos limitados. Reintenta ante
// fallas de red, 5xx y 429; un 4xx distinto (chat inexistente, bot expulsado,
// texto inválido) no se reintenta porque volvería a fallar igual.
async function llamar(metodo, params = {}, { intentos = INTENTOS, timeoutMs = TIMEOUT_MS } = {}) {
  const t = token();
  if (!t) throw new ErrorTelegram('Sin TELEGRAM_BOT_TOKEN (modo simulado)');
  let ultimo;
  for (let i = 1; i <= intentos; i++) {
    let resp, datos;
    try {
      resp = await fetch(`${API}/bot${t}/${metodo}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(timeoutMs),
      });
      datos = await resp.json().catch(() => null);
    } catch (err) {
      const motivo = err.name === 'TimeoutError' ? `sin respuesta en ${timeoutMs / 1000} s` : (err.cause?.code || err.message);
      ultimo = new ErrorTelegram(`No se pudo conectar con Telegram: ${motivo}`);
      if (i < intentos) { await dormir(1000 * i); continue; }
      throw ultimo;
    }
    if (datos?.ok) return datos.result;

    const codigo = datos?.error_code ?? resp.status;
    const parametros = datos?.parameters || null;
    ultimo = new ErrorTelegram(datos?.description || `HTTP ${resp.status}`, { codigo, parametros });
    if (codigo === 429 && i < intentos) {
      const espera = Math.min(ESPERA_MAX_MS, Math.max(1, Number(parametros?.retry_after) || 1) * 1000);
      await dormir(espera);
      continue;
    }
    if (codigo >= 500 && i < intentos) { await dormir(1000 * i); continue; }
    throw ultimo;
  }
  throw ultimo;
}

// Fila de envíos: una promesa encadenada que nunca queda rechazada.
let fila = Promise.resolve();
function enFila(tarea) {
  const p = fila.then(tarea);
  fila = p.then(() => dormir(PAUSA_ENTRE_ENVIOS_MS), () => dormir(PAUSA_ENTRE_ENVIOS_MS));
  return p;
}

function recortar(texto) {
  const s = String(texto ?? '');
  return s.length <= LARGO_MAX ? s : `${s.slice(0, LARGO_MAX - 20)}\n…(recortado)`;
}

// Envía un mensaje HTML. Devuelve { estado: 'enviado', message_id } o
// { estado: 'simulado' } sin token. Lanza ErrorTelegram si Telegram falla.
async function enviarMensaje({ chatId, texto, hiloId = null, responderA = null }) {
  const cuerpo = {
    chat_id: chatId,
    text: recortar(texto),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (hiloId) cuerpo.message_thread_id = Number(hiloId);
  if (responderA) cuerpo.reply_parameters = { message_id: Number(responderA), allow_sending_without_reply: true };
  if (modo() === 'simulado') return { estado: 'simulado', message_id: null };
  const r = await enFila(() => llamar('sendMessage', cuerpo));
  return { estado: 'enviado', message_id: r?.message_id ?? null };
}

// Datos públicos del bot (nombre y @usuario), o null en modo simulado.
async function datosBot() {
  if (modo() === 'simulado') return null;
  const r = await llamar('getMe', {}, { intentos: 1 });
  return { usuario: r.username, nombre: r.first_name };
}

// Chats donde el bot vio actividad en las últimas 24 h (Telegram guarda los
// updates ese tiempo). Se leen sin confirmarlos para que "Detectar" se pueda
// repetir; solo si hay más de 100 se avanza de página.
async function detectarChats() {
  if (modo() === 'simulado') return [];
  const chats = new Map();
  const anotar = (chat, hilo = null, tituloHilo = null) => {
    if (!chat?.id) return;
    const k = String(chat.id);
    const actual = chats.get(k) || {
      chat_id: k, tipo: chat.type,
      titulo: chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || k,
      hilos: [],
    };
    if (hilo && !actual.hilos.some(h => h.id === hilo)) actual.hilos.push({ id: hilo, nombre: tituloHilo || `Tema ${hilo}` });
    chats.set(k, actual);
  };
  let offset;
  for (let pagina = 0; pagina < 5; pagina++) {
    const ups = await llamar('getUpdates', {
      timeout: 0, limit: 100, ...(offset != null ? { offset } : {}),
      allowed_updates: ['message', 'channel_post', 'my_chat_member', 'edited_message'],
    }, { intentos: 2 });
    for (const u of ups) {
      const m = u.message || u.edited_message || u.channel_post;
      if (m) {
        const hilo = m.is_topic_message ? m.message_thread_id : null;
        anotar(m.chat, hilo, m.forum_topic_created?.name || m.reply_to_message?.forum_topic_created?.name);
      }
      if (u.my_chat_member) anotar(u.my_chat_member.chat);
    }
    if (ups.length < 100) break;
    offset = ups[ups.length - 1].update_id + 1;
  }
  return [...chats.values()].sort((a, b) => a.titulo.localeCompare(b.titulo, 'es'));
}

module.exports = { modo, escapar, sinToken, enviarMensaje, datosBot, detectarChats, ErrorTelegram, LARGO_MAX };
