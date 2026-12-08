// "Stock": accesorios en bodega del edificio (audífonos, monitores,
// celulares) y los que ya están entregados a agentes como parte de su kit.
// Solo lectura: aquí no se agrega ni se edita stock (rol fijo de observador).
import { useState, useEffect } from 'react';
import { Headphones, Monitor, Smartphone, UserCheck } from 'lucide-react';
import { Seccion, FilaFicha } from '../ui';
import AccesorioCard from '../AccesorioCard';
import { AUDIFONO_TIPOS } from '../../accesorioConfig';
import { getAccesoriosEntregados } from '../../api';
import { rutaAgente } from '../../recorrido';
import { CATEGORIA_ACCESORIO, fmtFecha } from './equipo';

const CATEGORIAS = [
  { categoria: 'audifonos', titulo: 'Audífonos en stock', Icono: Headphones, atributoOptions: AUDIFONO_TIPOS },
  { categoria: 'monitores', titulo: 'Monitores en stock', Icono: Monitor },
  { categoria: 'celulares', titulo: 'Celulares en stock', Icono: Smartphone },
];
const ICONO = { audifonos: Headphones, monitores: Monitor, celulares: Smartphone };

export default function VistaStock({ esGlobal, edificio, refresh }) {
  const clave = [edificio, refresh].join('|');
  const [carga, setCarga] = useState({ clave: null, lista: null });
  const entregados = carga.clave === clave ? carga.lista : null;

  useEffect(() => {
    let vivo = true;
    getAccesoriosEntregados(edificio).then(l => vivo && setCarga({ clave, lista: l })).catch(() => vivo && setCarga({ clave, lista: [] }));
    return () => { vivo = false; };
  }, [clave, edificio]);

  return (
    <div className="inv-stock">
      {CATEGORIAS.map(c => (
        <AccesorioCard key={c.categoria} {...c} rol="observador" esGlobal={esGlobal} edificioSel={edificio ?? null} refresh={refresh} />
      ))}
      <Seccion icono={UserCheck} titulo="Entregados a agentes" contador={entregados?.length}
        ayuda="Se entregan y se devuelven desde la ficha del agente (Equipos y accesorios): así el stock baja y sube solo.">
        {!entregados ? <div className="skeleton-bar" style={{ height: 60, borderRadius: 10 }} />
          : !entregados.length ? <p className="ui-ayuda">Todavía no hay accesorios entregados desde el stock.</p>
          : (
            <div className="ui-lista">
              {entregados.map(a => {
                const Icono = ICONO[a.categoria] || Headphones;
                return (
                  <FilaFicha key={a.id} to={rutaAgente(a.persona_id)} icono={<Icono size={16} />} titulo={a.modelo} codigo={a.codigo_agente}
                    detalle={[CATEGORIA_ACCESORIO[a.categoria] || a.categoria, a.agente, `desde ${fmtFecha(a.desde)}`, esGlobal && edificio == null && a.edificio].filter(Boolean).join(' · ')} />
                );
              })}
            </div>
          )}
      </Seccion>
    </div>
  );
}
