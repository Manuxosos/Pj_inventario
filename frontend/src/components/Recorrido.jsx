// Recorrido de Operación: Edificios → Edificio → Piso → Mesa → (ficha del agente)
// Cada nivel muestra lo mismo: migas, cabecera, "qué falta aquí", resumen y
// la lista del nivel siguiente. Tocar un pendiente muestra exactamente a
// quiénes se refiere, cada uno con su ficha.
import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Building2, Layers, Users, Laptop, Mail, UserPlus, Wrench, Package, Armchair } from 'lucide-react';
import { getRecorridoEdificios, getRecorridoEdificio, getRecorridoPiso, getRecorridoMesa } from '../api';
import { Migas, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador, Pagina } from './ui';
import AlertasRegistro from './AlertasRegistro';
import { migasDe, rutaEdificio, rutaPiso, rutaMesa, rutaAgente } from '../recorrido';

const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const ESTADO_AGENTE = { candidato: ['Candidato', 'neutro'], tomado: ['En ingreso', 'ambar'], activo: ['Activo', 'ok'] };

// Fila de un agente con sus indicadores: equipo, correo, sistemas, tickets
export function FilaAgente({ a, mostrarUbicacion }) {
  const [estado, tono] = ESTADO_AGENTE[a.estado] || [a.estado, 'neutro'];
  return (
    <FilaFicha to={rutaAgente(a.id)} icono={iniciales(a.nombre)} titulo={a.nombre} codigo={a.codigo}
      detalle={[a.jerarquia, a.estado !== 'activo' ? estado : null, mostrarUbicacion ? [a.piso, a.mesa].filter(Boolean).join(' › ') : null].filter(Boolean).join(' · ')}>
      <Indicador tono={a.equipos ? 'ok' : 'rojo'}>{a.equipos ? `${a.equipos} ${a.equipos === 1 ? 'equipo' : 'equipos'}` : 'Sin equipo'}</Indicador>
      <Indicador tono={{ ok: 'ok', pedido: 'ambar', falta: 'rojo' }[a.correo]}>{{ ok: 'Correo', pedido: 'Correo pedido', falta: 'Sin correo' }[a.correo]}</Indicador>
      <Indicador tono={a.sistemas >= a.sistemas_total ? 'ok' : a.sistemas ? 'ambar' : 'neutro'}>Sistemas {a.sistemas}/{a.sistemas_total}</Indicador>
      {a.tickets_abiertos > 0 && <Indicador tono="ambar">{a.tickets_abiertos} {a.tickets_abiertos === 1 ? 'ticket' : 'tickets'}</Indicador>}
      {a.estado !== 'activo' && <Indicador tono={tono}>{estado}</Indicador>}
    </FilaFicha>
  );
}

function resumenTarjetas(r, eq, navigate, edificioId) {
  const l = [
    { key: 'ag', icono: Users, etiqueta: 'Agentes', valor: `${r.agentes}${r.en_ingreso ? ` · ${r.en_ingreso} en ingreso` : ''}`, tono: 'info' },
    { key: 'eq', icono: Laptop, etiqueta: 'Con equipo', valor: `${r.con_equipo} de ${r.agentes}`, tono: r.con_equipo >= r.agentes ? 'ok' : 'rojo' },
    { key: 'co', icono: Mail, etiqueta: 'Con correo', valor: `${r.con_correo} de ${r.agentes}`, tono: r.con_correo >= r.agentes ? 'ok' : 'rojo' },
  ];
  if (eq) {
    const filtros = (extra) => ({ state: { filtros: { edificio: edificioId, ...extra } } });
    l.push({ key: 'inv', icono: Package, etiqueta: 'Equipos', valor: `${eq.total} · ${eq.sin_agente} sin asignar`, tono: 'neutro', onClick: () => navigate('/inventario', filtros({})) });
    if (eq.en_revision) l.push({ key: 'rev', icono: Wrench, etiqueta: 'En revisión', valor: eq.en_revision, tono: 'ambar', onClick: () => navigate('/inventario', filtros({ estado: 'En revisión' })) });
  }
  return l;
}

function AccionPendiente({ item, navigate, edificioId }) {
  if (item.key === 'revision') navigate('/inventario', { state: { filtros: { edificio: edificioId, estado: 'En revisión' } } });
  else if (item.key === 'inventario') navigate('/correos?revisor=sinEnlazar');
}

export default function Recorrido({ refresh, puedeCorreos }) {
  const { edificioId, piso, mesa } = useParams();
  const nivel = mesa != null ? 'mesa' : piso != null ? 'piso' : edificioId != null ? 'edificio' : 'edificios';
  const navigate = useNavigate();
  // Cada nivel se identifica por su clave; al cambiar de nivel lo anterior
  // deja de valer sin tener que limpiarlo a mano.
  const clave = [nivel, edificioId, piso, mesa, refresh].join('|');
  const [carga, setCarga] = useState({ clave: null, datos: null, error: '' });
  const vigente = carga.clave === clave;
  const datos = vigente ? carga.datos : null;
  const error = vigente ? carga.error : '';
  const [pendienteSel, setPendienteSel] = useState(null); // { clave, item }
  const pendiente = pendienteSel?.clave === clave ? pendienteSel.item : null;
  const setPendiente = (item) => setPendienteSel(item ? { clave, item } : null);
  const agentesPendiente = pendiente && datos?.agentes ? datos.agentes.filter(a => pendiente.ids.includes(a.id)) : null;

  useEffect(() => {
    let vivo = true;
    const p = nivel === 'edificios' ? getRecorridoEdificios()
      : nivel === 'edificio' ? getRecorridoEdificio(edificioId)
      : nivel === 'piso' ? getRecorridoPiso(edificioId, piso)
      : getRecorridoMesa(edificioId, piso, mesa);
    p.then(d => vivo && setCarga({ clave, datos: d, error: '' }))
      .catch(e => vivo && setCarga({ clave, datos: null, error: e?.response?.data?.error || 'No se pudo cargar' }));
    return () => { vivo = false; };
  }, [clave, nivel, edificioId, piso, mesa]);

  if (error) return <Pagina><Migas items={migasDe(null)} /><div className="table-empty card"><p>{error}</p></div></Pagina>;
  if (!datos) return <Pagina><div className="skeleton-bar" style={{ height: 140, borderRadius: 14 }} /></Pagina>;

  const elegirPendiente = (it) => {
    if (it.ids?.length) {
      if (it.ids.length === 1) { navigate(rutaAgente(it.ids[0])); return; }
      setPendiente(pendiente?.key === it.key ? null : it);
      setTimeout(() => document.getElementById('rc-pendiente')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    } else AccionPendiente({ item: it, navigate, edificioId: Number(edificioId) });
  };
  const listaPendiente = agentesPendiente && (
    <Seccion id="rc-pendiente" icono={Users} titulo={pendiente.titulo} contador={agentesPendiente.length}
      ayuda={`Toca un agente para abrir su ficha y ${pendiente.accion.toLowerCase()} ahí mismo.`}
      acciones={<button className="btn btn-ghost btn-sm" onClick={() => setPendiente(null)}>Cerrar</button>}>
      <div className="ui-lista">{agentesPendiente.map(a => <FilaAgente key={a.id} a={a} mostrarUbicacion={nivel !== 'mesa'} />)}</div>
    </Seccion>
  );

  // ── Todos los edificios ──
  if (nivel === 'edificios') {
    return (
      <Pagina>
        <Migas items={[{ label: 'Edificios', icono: <Building2 size={13} /> }]} />
        <AlertasRegistro esSuperAdmin={puedeCorreos} refresh={refresh} />
        <Seccion icono={Building2} titulo="Elige un edificio"
          acciones={<button className="btn btn-ghost btn-sm" onClick={() => navigate('/ingresos')}><UserPlus size={14} /> Candidatos, ingresos y bajas</button>}
          ayuda="Todo se recorre igual: edificio, piso, mesa y agente. En cada nivel ves primero lo que falta resolver.">
          <div className="ui-lista">
            {datos.map(e => (
              <FilaFicha key={e.id} to={rutaEdificio(e.id)} icono={<Building2 size={16} />} titulo={e.nombre} codigo={e.sigla}
                detalle={`${e.resumen.agentes} agentes · ${e.equipos.total} equipos${e.resumen.candidatos ? ` · ${e.resumen.candidatos} candidatos` : ''}`}>
                {e.pendientes.length === 0
                  ? <Indicador tono="ok">Todo en orden</Indicador>
                  : e.pendientes.slice(0, 3).map(p => <Indicador key={p.key} tono={p.tono}>{p.titulo}</Indicador>)}
              </FilaFicha>
            ))}
          </div>
        </Seccion>
      </Pagina>
    );
  }

  const ed = datos.edificio;
  // ── Edificio: pisos ──
  if (nivel === 'edificio') {
    return (
      <Pagina>
        <Migas items={migasDe({ edificio_id: ed.id, edificio: ed.nombre })} />
        <CabeceraFicha icono={Building2} titulo={ed.nombre} codigo={ed.sigla}
          subtitulo={`${datos.pisos.length} ${datos.pisos.length === 1 ? 'piso' : 'pisos'} · ${datos.resumen.agentes} agentes · ${datos.equipos.total} equipos`}
          acciones={<button className="btn btn-secondary btn-sm" onClick={() => navigate('/ingresos', { state: { nuevo: true } })}><UserPlus size={14} /> Nuevo candidato</button>} />
        <Seccion titulo="Qué falta aquí"><ListaPendientes items={datos.pendientes} activo={pendiente?.key} onElegir={elegirPendiente} /></Seccion>
        {listaPendiente}
        <TarjetasResumen items={resumenTarjetas(datos.resumen, datos.equipos, navigate, ed.id)} />
        <Seccion icono={Layers} titulo="Pisos" contador={datos.pisos.length}>
          <div className="ui-lista">
            {datos.pisos.map(p => (
              <FilaFicha key={p.piso} to={rutaPiso(ed.id, p.piso)} icono={<Layers size={16} />} titulo={p.piso}
                detalle={`${p.resumen.agentes} agentes · ${p.mesas} ${p.mesas === 1 ? 'mesa' : 'mesas'} · ${p.equipos.total} equipos`}>
                {p.pendientes.length === 0 ? <Indicador tono="ok">Todo en orden</Indicador> : p.pendientes.slice(0, 3).map(x => <Indicador key={x.key} tono={x.tono}>{x.titulo}</Indicador>)}
              </FilaFicha>
            ))}
          </div>
        </Seccion>
      </Pagina>
    );
  }

  // ── Piso: mesas ──
  if (nivel === 'piso') {
    return (
      <Pagina>
        <Migas items={migasDe({ edificio_id: ed.id, edificio: ed.nombre, piso })} />
        <CabeceraFicha icono={Layers} titulo={`${ed.nombre} · ${piso}`}
          subtitulo={`${datos.mesas.length} ${datos.mesas.length === 1 ? 'mesa' : 'mesas'} · ${datos.resumen.agentes} agentes · ${datos.equipos.total} equipos`} />
        <Seccion titulo="Qué falta aquí"><ListaPendientes items={datos.pendientes} activo={pendiente?.key} onElegir={elegirPendiente} /></Seccion>
        {listaPendiente}
        <TarjetasResumen items={resumenTarjetas(datos.resumen, datos.equipos, navigate, ed.id)} />
        <Seccion icono={Armchair} titulo="Mesas" contador={datos.mesas.length}>
          <div className="ui-lista">
            {datos.mesas.map(m => (
              <FilaFicha key={m.mesa} to={rutaMesa(ed.id, piso, m.mesa)} icono={<Armchair size={16} />} titulo={m.mesa}
                detalle={[m.area, m.team_leader ? `TL ${m.team_leader}` : 'Sin TL', `${m.resumen.agentes} agentes`].filter(Boolean).join(' · ')}>
                {m.pendientes.length === 0 ? <Indicador tono="ok">Todo en orden</Indicador> : m.pendientes.slice(0, 3).map(x => <Indicador key={x.key} tono={x.tono}>{x.titulo}</Indicador>)}
              </FilaFicha>
            ))}
          </div>
        </Seccion>
      </Pagina>
    );
  }

  // ── Mesa: agentes ──
  return (
    <Pagina>
      <Migas items={migasDe({ edificio_id: ed.id, edificio: ed.nombre, piso, mesa })} />
      <CabeceraFicha icono={Armchair} titulo={mesa}
        subtitulo={`${ed.nombre} · ${piso} · ${datos.resumen.agentes} agentes${datos.resumen.candidatos ? ` · ${datos.resumen.candidatos} candidatos` : ''}`} />
      <Seccion titulo="Qué falta aquí"><ListaPendientes items={datos.pendientes} activo={pendiente?.key} onElegir={elegirPendiente} /></Seccion>
      {listaPendiente}
      <Seccion icono={Users} titulo="Agentes" contador={datos.agentes.length}>
        <div className="ui-lista">{datos.agentes.map(a => <FilaAgente key={a.id} a={a} />)}</div>
      </Seccion>
    </Pagina>
  );
}
