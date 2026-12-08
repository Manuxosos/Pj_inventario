// ID único del agente (mismo formato que personas.js en el servidor)
export const codigoAgente = (id) => (id == null ? '' : `AG-${String(id).padStart(4, '0')}`);
