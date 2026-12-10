export type Rol = 'admin' | 'it' | 'observador' | 'credenciales';

export interface Usuario {
  id: number;
  usuario: string;
  nombre: string;
  rol: Rol;
  edificio_id: number | null;
  super_admin: boolean;
  exp: number;
}

export interface Equipo {
  id: number;
  tipo: string;
  marca: string | null;
  modelo: string | null;
  serie: string | null;
  responsable: string | null;
  piso: string | null;
  estado: string;
  edificio_id: number | null;
  edificio?: string;
  [extra: string]: unknown;
}
