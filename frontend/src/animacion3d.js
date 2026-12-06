// Animaciones de "armado 3D" al entrar y salir de una página: desactivadas.
// Distraen y cansan (el sistema tiene que servir a personas con TDAH), así
// que quedan como funciones vacías con la misma firma para quien las llama.
export function vigilarArmado() { return () => {}; }
export function desarmar() { return Promise.resolve(() => {}); }
export const PIEZAS_PAGINA = '.tab-fade > * > *';
