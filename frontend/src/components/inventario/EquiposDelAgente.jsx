// Kit del puesto del agente (docs/DISENO_UX.md §5): sus equipos y los
// accesorios entregados del stock. Cada equipo abre su ficha; desde aquí se
// asigna un equipo de bodega (con el agente ya elegido), se devuelve, y se
// entrega o recibe un accesorio. Lo monta la ficha del agente.
import { useState, useEffect } from 'react';
import { Laptop, PlusCircle, Undo2, Headphones, Monitor, Smartphone, PackagePlus } from 'lucide-react';
import { FlujoGuiado, Indicador } from '../ui';
import { getKitAgente, entregarAccesorio, devolverAccesorio } from '../../api';
import FilaEquipo from './FilaEquipo';
import FlujoEquipo from './FlujoEquipo';
import { CATEGORIA_ACCESORIO, fmtFecha, errorDe } from './equipo';
import './inventario.css';

const ICONO = { audifonos: Headphones, monitores: Monitor, celulares: Smartphone };

function IconoAccesorio({ categoria }) {
  const Icono = ICONO[categoria] || Headphones;
  return <Icono size={16} />;
}

// Entregar un accesorio del stock: elegir cuál y confirmar
function FlujoEntregar({ agente, stock, onCerrar, onHecho, showToast }) {
  const [elegido, setElegido] = useState(null);
  const [nota, setNota] = useState('');
  return (
    <FlujoGuiado titulo={`Entregar accesorio a ${agente.nombre}`} onCerrar={onCerrar} textoFinal="Entregar"
      pasos={[
        { titulo: 'Accesorio', valido: !!elegido, render: () => (
          !stock.length ? <p className="ui-ayuda">No hay accesorios con stock en su edificio. Cárgalos en Inventario › Stock.</p> : (
            <div className="inv-elegir-lista">
              {stock.map(s => (
                <button key={s.id} type="button" className={`inv-opcion inv-opcion-fila ${elegido?.id === s.id ? 'activa' : ''}`} onClick={() => setElegido(s)}>
                  <IconoAccesorio categoria={s.categoria} />
                  <span><b>{s.modelo}</b><small>{[CATEGORIA_ACCESORIO[s.categoria] || s.categoria, s.atributo, `${s.cantidad} en stock`].filter(Boolean).join(' · ')}</small></span>
                </button>
              ))}
            </div>
          )
        ) },
        { titulo: 'Nota', render: () => (
          <div className="form-group">
            <label className="form-label">Nota</label>
            <textarea className="form-input" rows={3} value={nota} onChange={e => setNota(e.target.value)} placeholder="Opcional" />
          </div>
        ) },
      ]}
      resumen={() => (
        <div className="inv-resumen"><dl>
          <div><dt>Accesorio</dt><dd>{elegido?.modelo}</dd></div>
          <div><dt>Agente</dt><dd>{agente.nombre}</dd></div>
          <div><dt>Stock</dt><dd>Queda en {(elegido?.cantidad ?? 1) - 1}</dd></div>
          {nota && <div><dt>Nota</dt><dd>{nota}</dd></div>}
        </dl></div>
      )}
      onFinalizar={async () => {
        try { await entregarAccesorio(agente.id, { stock_id: elegido.id, nota: nota.trim() }); onHecho(`${elegido.modelo} entregado a ${agente.nombre}`); }
        catch (e) { showToast?.(errorDe(e), 'error'); }
      }} />
  );
}

// Recibir un accesorio de vuelta: ¿vuelve al stock o viene dañado?
function FlujoRecibir({ accesorio, agente, onCerrar, onHecho, showToast }) {
  const [aStock, setAStock] = useState(true);
  const [nota, setNota] = useState('');
  return (
    <FlujoGuiado titulo={`Recibir ${accesorio.modelo}`} onCerrar={onCerrar} textoFinal="Recibir"
      pasos={[{ titulo: 'Estado', render: () => (
        <>
          <div className="inv-opciones" role="radiogroup" aria-label="Estado">
            <button type="button" role="radio" aria-checked={aStock} className={`inv-opcion ${aStock ? 'activa' : ''}`} onClick={() => setAStock(true)}>
              <b>Vuelve al stock</b><small>Está en buen estado</small>
            </button>
            <button type="button" role="radio" aria-checked={!aStock} className={`inv-opcion ${!aStock ? 'activa' : ''}`} onClick={() => setAStock(false)}>
              <b>No vuelve al stock</b><small>Viene dañado o no se recuperó (regístralo en De baja si corresponde)</small>
            </button>
          </div>
          <div className="form-group">
            <label className="form-label">Nota</label>
            <textarea className="form-input" rows={2} value={nota} onChange={e => setNota(e.target.value)} placeholder="Opcional" />
          </div>
        </>
      ) }]}
      resumen={() => (
        <div className="inv-resumen"><dl>
          <div><dt>Accesorio</dt><dd>{accesorio.modelo}</dd></div>
          <div><dt>Lo devuelve</dt><dd>{agente.nombre}</dd></div>
          <div><dt>Queda</dt><dd>{aStock && accesorio.stock_id ? 'De vuelta en el stock' : 'Fuera del stock'}</dd></div>
        </dl></div>
      )}
      onFinalizar={async () => {
        try { await devolverAccesorio(accesorio.id, { a_stock: aStock, nota: nota.trim() }); onHecho(`${accesorio.modelo} recibido`); }
        catch (e) { showToast?.(errorDe(e), 'error'); }
      }} />
  );
}

export default function EquiposDelAgente({ personaId, puedeEditar, onCambio, showToast }) {
  const [recarga, setRecarga] = useState(0);
  const clave = [personaId, recarga].join('|');
  const [carga, setCarga] = useState({ clave: null, datos: null, error: '' });
  const [flujo, setFlujo] = useState(null); // { tipo, equipo?, accesorio? }
  const datos = carga.clave === clave ? carga.datos : (carga.datos?.agente?.id === Number(personaId) ? carga.datos : null);
  const error = carga.clave === clave ? carga.error : '';

  useEffect(() => {
    let vivo = true;
    getKitAgente(personaId)
      .then(d => vivo && setCarga({ clave, datos: d, error: '' }))
      .catch(e => vivo && setCarga({ clave, datos: null, error: errorDe(e, 'No se pudieron cargar sus equipos') }));
    return () => { vivo = false; };
  }, [clave, personaId]);

  if (error) return <p className="ui-ayuda">{error}</p>;
  if (!datos) return <div className="skeleton-bar" style={{ height: 70, borderRadius: 10 }} />;

  const { agente, equipos, accesorios, stock } = datos;
  const puedeRecibir = puedeEditar && !['candidato', 'no_tomado'].includes(agente.estado);
  const terminar = (msg) => { setFlujo(null); showToast?.(msg); setRecarga(r => r + 1); onCambio?.(); };

  return (
    <div className="inv-kit">
      {puedeEditar && (
        <div className="ui-sec-acciones" style={{ marginBottom: 8 }}>
          {puedeRecibir
            ? <>
                <button className="btn btn-secondary btn-sm" onClick={() => setFlujo({ tipo: 'asignar' })}><PlusCircle size={14} /> Asignar equipo</button>
                <button className="btn btn-secondary btn-sm" onClick={() => setFlujo({ tipo: 'entregar' })} disabled={!stock.length} title={stock.length ? '' : 'Sin stock de accesorios en su edificio'}><PackagePlus size={14} /> Entregar accesorio</button>
              </>
            : <Indicador tono="neutro">Se le asignan equipos cuando sea tomado</Indicador>}
        </div>
      )}

      {!equipos.length && !accesorios.length && <p className="ui-ayuda"><Laptop size={13} /> Sin equipos ni accesorios asignados.</p>}

      {equipos.length > 0 && (
        <div className="ui-lista">
          {equipos.map(e => (
            <FilaEquipo key={e.id} eq={e} mostrarAgente={false}>
              {puedeEditar && (
                <button type="button" className="btn btn-ghost btn-sm" title="Devolver a bodega"
                  onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); setFlujo({ tipo: 'devolver', equipo: e }); }}>
                  <Undo2 size={13} /> Devolver
                </button>
              )}
            </FilaEquipo>
          ))}
        </div>
      )}

      {accesorios.length > 0 && (
        <div className="ui-lista" style={{ marginTop: 8 }}>
          {accesorios.map(a => (
            <div key={a.id} className="ui-fila inv-fila-quieta">
              <span className="ui-fila-icono"><IconoAccesorio categoria={a.categoria} /></span>
              <span className="ui-fila-txt">
                <b>{a.modelo}</b>
                <small>{[CATEGORIA_ACCESORIO[a.categoria] || a.categoria, a.atributo, `desde ${fmtFecha(a.desde)}`, a.nota].filter(Boolean).join(' · ')}</small>
              </span>
              {puedeEditar && (
                <span className="ui-fila-extra">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFlujo({ tipo: 'recibir', accesorio: a })}><Undo2 size={13} /> Devolver</button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {flujo?.tipo === 'asignar' && <FlujoEquipo tipo="asignar" agente={agente} onCerrar={() => setFlujo(null)} onHecho={terminar} showToast={showToast} />}
      {flujo?.tipo === 'devolver' && <FlujoEquipo tipo="devolver" equipo={flujo.equipo} onCerrar={() => setFlujo(null)} onHecho={terminar} showToast={showToast} />}
      {flujo?.tipo === 'entregar' && <FlujoEntregar agente={agente} stock={stock} onCerrar={() => setFlujo(null)} onHecho={terminar} showToast={showToast} />}
      {flujo?.tipo === 'recibir' && <FlujoRecibir accesorio={flujo.accesorio} agente={agente} onCerrar={() => setFlujo(null)} onHecho={terminar} showToast={showToast} />}
    </div>
  );
}
