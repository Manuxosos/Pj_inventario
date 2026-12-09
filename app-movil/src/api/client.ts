import axios from 'axios';
import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'officetech_token';
const SERVIDOR_KEY = 'officetech_servidor';

// La URL del backend es configurable porque cada instalación de OfficeTech
// vive en un servidor distinto (IP de LAN, túnel de Cloudflare, etc. — ver
// DESPLIEGUE.md). El usuario la ingresa una vez en el login y queda guardada.
let servidorActual: string | null = null;

export async function getServidorGuardado(): Promise<string | null> {
  if (servidorActual) return servidorActual;
  servidorActual = await SecureStore.getItemAsync(SERVIDOR_KEY);
  return servidorActual;
}

export async function setServidor(url: string) {
  const limpia = url.trim().replace(/\/+$/, '');
  servidorActual = limpia;
  await SecureStore.setItemAsync(SERVIDOR_KEY, limpia);
  api.defaults.baseURL = `${limpia}/api`;
}

export async function getToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function setToken(token: string) {
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

export async function borrarSesion() {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export const api = axios.create();

api.interceptors.request.use(async (cfg) => {
  const token = await getToken();
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

// Cuando el servidor dice que la sesión ya no vale, se limpia el token y se
// avisa mediante este callback (lo fija AuthContext) para volver al login.
let onSesionExpirada: (() => void) | null = null;
export function setOnSesionExpirada(cb: () => void) {
  onSesionExpirada = cb;
}

api.interceptors.response.use(
  (r) => r,
  async (err) => {
    if (err.response?.status === 401) {
      await borrarSesion();
      onSesionExpirada?.();
    }
    return Promise.reject(err);
  }
);

export async function iniciarSesion(usuario: string, password: string) {
  const { data } = await api.post('/login', { usuario, password });
  return data.token as string;
}
