// Módulos con pestañas internas (vistas hermanas del mismo tema). Cada uno
// es su propia entrada visible del menú; las pestañas solo agrupan lo que
// trata de lo mismo. [ruta, etiqueta]
export const HUBS = {
  gobierno: {
    label: 'Gobernanza 3D',
    pestanas: [
      ['/gobernanza', 'Resumen'], ['/gobernanza/organizacion', 'Organización'], ['/gobernanza/politicas', 'Políticas'],
      ['/gobernanza/procesos', 'Procesos'], ['/gobernanza/riesgos', 'Riesgos y controles'], ['/gobernanza/plan', 'Plan de acción'],
    ],
  },
  sistema: {
    label: 'Usuarios y sistema',
    pestanas: [
      ['/usuarios', 'Usuarios y accesos'], ['/integraciones', 'Telegram'], ['/catalogos', 'Catálogos'],
      ['/sistema/estandarizacion', 'Estandarización'], ['/sistema/registro', 'Registro técnico'], ['/sistema', 'Estado del sistema'],
    ],
  },
  pendientes: {
    label: 'Pendientes',
    pestanas: [['/pendientes', 'Hoy'], ['/tareas', 'Todas las tareas']],
  },
};

// Módulo con pestañas al que pertenece una dirección (o null)
export function hubDe(path) {
  return Object.entries(HUBS).find(([, h]) => h.pestanas.some(([r]) => r === path))?.[0] || null;
}
