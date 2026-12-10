import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { jwtDecode } from 'jwt-decode';
import {
  api, getServidorGuardado, setServidor, getToken, setToken, borrarSesion, setOnSesionExpirada, iniciarSesion,
} from '../api/client';
import type { Usuario } from '../api/types';

interface AuthState {
  cargando: boolean;
  servidor: string | null;
  usuario: Usuario | null;
  conectar: (servidor: string) => Promise<void>;
  login: (usuario: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [cargando, setCargando] = useState(true);
  const [servidor, setServidorState] = useState<string | null>(null);
  const [usuario, setUsuario] = useState<Usuario | null>(null);

  useEffect(() => {
    (async () => {
      const srv = await getServidorGuardado();
      if (srv) {
        await setServidor(srv);
        setServidorState(srv);
      }
      const token = await getToken();
      if (token) {
        const u = decodificar(token);
        if (u && u.exp * 1000 > Date.now()) setUsuario(u);
        else await borrarSesion();
      }
      setCargando(false);
    })();
  }, []);

  useEffect(() => {
    setOnSesionExpirada(() => setUsuario(null));
  }, []);

  const conectar = async (url: string) => {
    await setServidor(url);
    setServidorState(url);
  };

  const login = async (usuarioInput: string, password: string) => {
    const token = await iniciarSesion(usuarioInput, password);
    await setToken(token);
    const u = decodificar(token);
    setUsuario(u);
  };

  const logout = async () => {
    await borrarSesion();
    setUsuario(null);
  };

  const value = useMemo(
    () => ({ cargando, servidor, usuario, conectar, login, logout }),
    [cargando, servidor, usuario]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function decodificar(token: string): Usuario | null {
  try {
    return jwtDecode<Usuario>(token);
  } catch {
    return null;
  }
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de <AuthProvider>');
  return ctx;
}

export { api };
