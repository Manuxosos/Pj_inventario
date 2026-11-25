// Conector Zoho Mail API (OAuth Self Client con refresh token), traído del
// Gestor de Correos. Docs: https://www.zoho.com/mail/help/api/
// Los secretos (client secret, refresh token) llegan cifrados y se descifran
// con la función que pasa correos.js; nunca salen del servidor.

const DCS = {
  com:      { accounts: 'https://accounts.zoho.com',     mail: 'https://mail.zoho.com',     nombre: 'Estados Unidos (.com)' },
  eu:       { accounts: 'https://accounts.zoho.eu',      mail: 'https://mail.zoho.eu',      nombre: 'Europa (.eu)' },
  in:       { accounts: 'https://accounts.zoho.in',      mail: 'https://mail.zoho.in',      nombre: 'India (.in)' },
  'com.au': { accounts: 'https://accounts.zoho.com.au',  mail: 'https://mail.zoho.com.au',  nombre: 'Australia (.com.au)' },
  jp:       { accounts: 'https://accounts.zoho.jp',      mail: 'https://mail.zoho.jp',      nombre: 'Japón (.jp)' },
  ca:       { accounts: 'https://accounts.zohocloud.ca', mail: 'https://mail.zohocloud.ca', nombre: 'Canadá (.ca)' },
  sa:       { accounts: 'https://accounts.zoho.sa',      mail: 'https://mail.zoho.sa',      nombre: 'Arabia Saudita (.sa)' },
  uk:       { accounts: 'https://accounts.zoho.uk',      mail: 'https://mail.zoho.uk',      nombre: 'Reino Unido (.uk)' },
};

const SCOPES = [
  'ZohoMail.organization.accounts.ALL',
  'ZohoMail.organization.domains.READ',
  'ZohoMail.partner.organization.READ',
].join(',');

module.exports = function crearZoho(descifrar) {
  const tokens = new Map(); // cuentaId -> { token, exp }

  const configurada = (c) => Boolean(c && c.client_id && c.client_secret_enc && c.refresh_token_enc);

  async function accessToken(c) {
    const t = tokens.get(c.id);
    if (t && t.exp > Date.now() + 60_000) return t.token;
    const dc = DCS[c.dc] || DCS.com;
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: c.client_id,
      client_secret: descifrar(c.client_secret_enc),
      refresh_token: descifrar(c.refresh_token_enc),
    });
    const res = await fetch(`${dc.accounts}/oauth/v2/token`, { method: 'POST', body });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) {
      throw new Error(`Zoho OAuth: ${j.error || res.status}. Revisa Client ID, Client Secret, el código de conexión y el data center.`);
    }
    tokens.set(c.id, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
    return j.access_token;
  }

  const olvidarToken = (id) => tokens.delete(id);

  // Canjea el código de "Generate Code" (Self Client) por un refresh token.
  async function canjearCodigo(c, code) {
    if (!c.client_id || !c.client_secret_enc) throw new Error('Zoho OAuth: carga primero el Client ID y el Client Secret.');
    const dc = DCS[c.dc] || DCS.com;
    const body = new URLSearchParams({
      grant_type: 'authorization_code', code, client_id: c.client_id, client_secret: descifrar(c.client_secret_enc),
    });
    const res = await fetch(`${dc.accounts}/oauth/v2/token`, { method: 'POST', body });
    const j = await res.json().catch(() => ({}));
    if (!j.refresh_token) {
      throw new Error(`Zoho OAuth: ${j.error || res.status}. El código vence a los pocos minutos y se usa una sola vez: genera otro.`);
    }
    if (j.access_token) tokens.set(c.id, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
    return j.refresh_token;
  }

  async function call(c, method, ruta, body) {
    if (!configurada(c)) throw new Error(`La cuenta Zoho "${c?.nombre}" no tiene la conexión completa.`);
    const dc = DCS[c.dc] || DCS.com;
    const res = await fetch(`${dc.mail}/api${ruta}`, {
      method,
      headers: {
        Authorization: `Zoho-oauthtoken ${await accessToken(c)}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await res.json().catch(() => ({}));
    const code = j?.status?.code ?? res.status;
    if (!res.ok || code >= 400) {
      if (res.status === 401) olvidarToken(c.id);
      const info = j?.data?.moreInfo || j?.data?.errorCode || j?.status?.description || res.statusText;
      throw new Error(`Zoho ${code}: ${info}`);
    }
    return j.data;
  }

  const comoLista = (d) => (Array.isArray(d) ? d : d ? [d] : []);

  return {
    DCS, SCOPES, configurada, olvidarToken, canjearCodigo,
    async organizacion(c) {
      const d = await call(c, 'GET', c.zoid ? `/organization/${c.zoid}` : '/organization');
      return comoLista(d)[0] || d;
    },
    async dominios(c) {
      const d = await call(c, 'GET', `/organization/${c.zoid}/domains`);
      return comoLista(d?.domainVO ?? d);
    },
    async usuarios(c) {
      const out = new Map();
      const limit = 100;
      for (let start = 0, page = 0; page < 100; page++, start += limit) {
        const lote = comoLista(await call(c, 'GET', `/organization/${c.zoid}/accounts?start=${start}&limit=${limit}`));
        let nuevos = 0;
        for (const u of lote) if (u?.zuid != null && !out.has(String(u.zuid))) { out.set(String(u.zuid), u); nuevos++; }
        if (lote.length < limit || nuevos === 0) break;
      }
      return [...out.values()];
    },
    crearUsuario(c, { email, password, firstName, lastName, displayName }) {
      const body = { primaryEmailAddress: email, password, oneTimePassword: false, role: 'member' };
      if (firstName) body.firstName = firstName;
      if (lastName) body.lastName = lastName;
      if (displayName) body.displayName = displayName;
      return call(c, 'POST', `/organization/${c.zoid}/accounts`, body);
    },
    resetPassword(c, zuid, password) {
      return call(c, 'PUT', `/organization/${c.zoid}/accounts/${zuid}`, {
        zuid: Number(zuid), mode: 'resetPassword', password, oneTimePassword: false,
      });
    },
    habilitar(c, accountId, zuid) {
      return call(c, 'PUT', `/organization/${c.zoid}/accounts/${accountId}`, {
        zuid: Number(zuid), mode: 'enableUser', unblockIncoming: true,
      });
    },
    deshabilitar(c, accountId, zuid) {
      return call(c, 'PUT', `/organization/${c.zoid}/accounts/${accountId}`, {
        zuid: Number(zuid), mode: 'disableUser', blockIncoming: true,
      });
    },
  };
};
