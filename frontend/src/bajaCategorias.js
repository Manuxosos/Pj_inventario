// Categorías de una baja (equipo o accesorio dañado sin reparación).
export const BAJA_CATEGORIAS = [
  { value: 'laptop',    label: 'Laptop / Equipo' },
  { value: 'audifonos', label: 'Audífonos' },
  { value: 'monitores', label: 'Monitores' },
  { value: 'celulares', label: 'Celulares' },
  { value: 'otro',      label: 'Otro' },
];
export const BAJA_CATEGORIA_LABEL = Object.fromEntries(BAJA_CATEGORIAS.map(c => [c.value, c.label]));
