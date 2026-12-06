// Sistema › Estandarización e importación: dejar los datos con un formato
// único. Hoy: IDs de activo SIGLA-TIPO-NNNN (el asistente de siempre, que
// antes solo se abría desde Inventario) y dónde se importan datos.
import { useState, useEffect, useCallback } from 'react';
import { Hash, Wrench, CheckCircle2, AlertTriangle, Upload, ListChecks, Building2 } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha } from '../ui';
import EstandarizarIds from '../EstandarizarIds';
import { getEstandarizarIds } from '../../api';
import { Cargando } from '../gobernanza/piezas';
import { RUTAS_SIS } from '../gobernanza/comun';

export default function Estandarizacion({ showToast }) {
  const toast = showToast || (() => {});
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [abierto, setAbierto] = useState(false);
  const cargar = useCallback(() => {
    getEstandarizarIds().then(setD).catch(() => setError('No se pudo calcular qué equipos faltan estandarizar.'));
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  if (!d) return <Cargando error={error} />;

  const sinSigla = d.edificios.filter(e => !e.sigla);
  const pendientes = [
    ...(d.pendientes ? [{ key: 'ids', tono: 'ambar', titulo: `${d.pendientes} de ${d.total} equipos todavía no tienen su ID estándar`, accion: 'Revisar y renumerar' }] : []),
    ...sinSigla.map(e => ({ key: `s${e.id}`, tono: 'ambar', titulo: `El edificio ${e.nombre} no tiene sigla`, accion: 'Revisar' })),
  ];

  return (
    <Pagina>
      <CabeceraFicha icono={Wrench} titulo="Estandarización e importación"
        subtitulo={<><span>Deja los datos con un formato único para que se puedan buscar y cruzar.</span></>}
        acciones={d.pendientes > 0 && <button className="btn btn-primary btn-sm" onClick={() => setAbierto(true)}><Hash size={14} /> Estandarizar IDs</button>} />

      <TarjetasResumen items={[
        { key: 'tot', icono: Hash, etiqueta: 'Equipos', valor: d.total },
        { key: 'pen', icono: d.pendientes ? AlertTriangle : CheckCircle2, etiqueta: 'Sin ID estándar', valor: d.pendientes, tono: d.pendientes ? 'ambar' : 'ok', onClick: () => setAbierto(true) },
        { key: 'mod', icono: ListChecks, etiqueta: 'Modelos por revisar', valor: d.modelos.length, tono: d.modelos.length ? 'ambar' : 'ok', onClick: d.modelos.length ? () => setAbierto(true) : undefined },
        { key: 'eds', icono: Building2, etiqueta: 'Edificios con sigla', valor: `${d.edificios.length - sinSigla.length} de ${d.edificios.length}`, tono: sinSigla.length ? 'ambar' : 'ok', onClick: () => setAbierto(true) },
      ]} />

      <Seccion icono={AlertTriangle} titulo="Qué falta aquí" contador={pendientes.length || null}>
        <ListaPendientes items={pendientes} onElegir={() => setAbierto(true)} vacio={`Los ${d.total} equipos ya tienen su ID estándar.`} />
      </Seccion>

      <Seccion icono={Hash} titulo="IDs de activo" ayuda="Formato SIGLA-TIPO-NNNN (ej. JAP-LAP-0012): sigla del edificio, tipo de dispositivo y correlativo. El ID anterior queda guardado y se sigue pudiendo buscar.">
        {d.ejemplos?.length > 0 && (
          <div className="ui-lista">
            {d.ejemplos.map(e => <FilaFicha key={e.actual} onClick={() => setAbierto(true)} icono={<Hash size={16} />} titulo={e.actual || '(sin ID)'} detalle={`${e.edificio || 'Sin edificio'} · pasará a ${e.sigla || '???'}-…`} />)}
          </div>
        )}
        <div><button className="btn btn-ghost btn-sm" onClick={() => setAbierto(true)}>Abrir el asistente</button></div>
      </Seccion>

      <Seccion icono={Upload} titulo="Importación de datos">
        <div className="ui-lista">
          <FilaFicha to="/correos" icono={<Upload size={16} />} titulo="Correos desde Zoho (Excel o CSV)" detalle="Se hace en Correos › Importar, donde se revisa cada cuenta antes de guardarla." />
          <FilaFicha to={RUTAS_SIS.catalogos} icono={<ListChecks size={16} />} titulo="Unificar valores repetidos de un catálogo" detalle="Catálogos › Revisar: junta variantes como «Lenovo T14» y «lenovo t14»." />
        </div>
      </Seccion>

      {abierto && <EstandarizarIds onClose={() => setAbierto(false)}
        onHecho={(n) => { setAbierto(false); toast(`${n} equipos renumerados`); cargar(); }} />}
    </Pagina>
  );
}
