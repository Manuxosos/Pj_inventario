// Pestañas de Administración (las usan el menú, el título y la barra de pestañas)
import { Scale, Users, Wallet, LayoutDashboard, Settings } from 'lucide-react';

// Pestañas: [ruta base, etiqueta, ícono, solo admin, sub-pestañas]
export const PESTANAS_ADMIN = [
  ['/gobernanza', 'Gobernanza', Scale, true, [
    ['/gobernanza', 'Resumen'], ['/gobernanza/organizacion', 'Organización'], ['/gobernanza/politicas', 'Políticas'],
    ['/gobernanza/procesos', 'Procesos'], ['/gobernanza/riesgos', 'Riesgos y controles'], ['/gobernanza/plan', 'Plan de acción'],
  ]],
  ['/usuarios', 'Usuarios', Users, true, null],
  ['/gastos', 'Gastos', Wallet, false, null],
  ['/dashboard', 'Reportes', LayoutDashboard, false, null],
  ['/sistema', 'Configuración', Settings, true, [
    ['/sistema', 'Resumen'], ['/integraciones', 'Telegram'], ['/catalogos', 'Catálogos'],
    ['/sistema/estandarizacion', 'Estandarización de IDs'], ['/sistema/registro', 'Registro técnico'],
  ]],
];

const coincide = (ruta, path) => path === ruta || path.startsWith(`${ruta}/`);
// Pestaña a la que pertenece una dirección (para el menú y el título)
export function pestanaDe(path) {
  return PESTANAS_ADMIN.find(([base, , , , subs]) => coincide(base, path) || subs?.some(([r]) => r === path)) || null;
}

