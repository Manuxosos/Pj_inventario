// Recorrido de Operación: Edificios → Edificio → Piso → Mesa → (ficha del agente)
// Cada nivel muestra lo mismo: migas, cabecera, "qué falta aquí", resumen y
// la lista del nivel siguiente. Tocar un pendiente muestra exactamente a
// quiénes se refiere, cada uno con su ficha.
import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Building2, Layers, Users, Laptop, Mail, UserPlus, Wrench, Package, Armchair, KeyRound, Ticket } from 'lucide-react';
import { Link } from 'react-router-dom';
import EdificioIso from './EdificioIso';
import { getRecorridoEdificios, getRecorridoEdificio, getRecorridoPiso, getRecorridoMesa } from '../api';
import { Migas, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador, Pagina, Progreso, Checks, SiguientePaso } from './ui';
import AltaAgente from './AltaAgente';
import AlertasRegistro from './AlertasRegistro';
import { TorrePisos, PlantaIso } from './ui/Vista3D';
import { migasDe, rutaEdificio, rutaPiso, rutaMesa, rutaAgente } from '../recorrido';

const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
// Primero lo que necesita atención: rojo, ámbar, en orden y al final los vacíos
const urgencia = (e) => (!e.resumen.agentes && !e.resumen.candidatos ? 0
  : e.pendientes.some(p => p.tono === 'rojo') ? 3 : e.pendientes.length ? 2 : 1);
const LEYENDA = 'Íconos: equipo · correo · sistemas · tickets. Verde = listo · ámbar = a medias · rojo = falta.';
// Color de una persona en los modelos 3D: listo / a medias / falta / candidato
// (listo = equipo + correo + credenciales de los tres sistemas)
const tonoAgente = (a) => (a.estado === 'candidato' ? 'neutro'
  : a.equipos > 0 && a.correo === 'ok' && a.sistemas >= a.sistemas_total ? 'ok'
  : a.equipos > 0 || a.correo === 'ok' || a.sistemas > 0 ? 'ambar' : 'rojo');
const tonoResumen = (r) => (!r.agentes ? 'neutro' : r.listos >= r.agentes ? 'ok' : r.listos >= r.agentes * 0.6 ? 'ambar' : 'rojo');
const puestoDe = (a) => ({ key: a.id, tono: tonoAgente(a), sigla: iniciales(a.nombre),
  titulo: `${a.nombre} (${a.codigo}) · ${a.equipos ? 'con equipo' : 'sin equipo'} · ${a.correo === 'ok' ? 'con correo' : 'sin correo'}` });
const ESTADO_AGENTE = { candidato: ['Candidato', 'neutro'], tomado: ['En ingreso', 'ambar'], activo: ['Activo', 'ok'] };

// Fila de un agente con sus indicadores: equipo, correo, sistemas, tickets
export function FilaAgente({ a, mostrarUbicacion }) {
  const [estado, tono] = ESTADO_AGENTE[a.estado] || [a.estado, 'neutro'];
  return (
    <FilaFicha to={rutaAgente(a.id)} icono={iniciales(a.nombre)} titulo={a.nombre} codigo={a.codigo}
      detalle={[a.jerarquia, a.estado !== 'activo' ? estado : null, mostrarUbicacion ? [a.piso, a.mesa].filter(Boolean).join(' › ') : null].filter(Boolean).join(' · ')}>
      <Checks items={[
        { key: 'eq', icono: Laptop, tono: a.equipos ? 'ok' : 'rojo', label: a.equipos ? `${a.equipos} ${a.equipos === 1 ? 'equipo' : 'equipos'}` : 'Sin equipo' },
        { key: 'co', icono: Mail, tono: { ok: 'ok', pedido: 'ambar', falta: 'rojo' }[a.correo], label: { ok: 'Tiene correo', pedido: 'Correo pedido', falta: 'Sin correo' }[a.correo] },
        { key: 'si', icono: KeyRound, tono: a.sistemas >= a.sistemas_total ? 'ok' : a.sistemas ? 'ambar' : 'rojo', label: `Sistemas ${a.sistemas} de ${a.sistemas_total}` },
        { key: 'ti', icono: Ticket, tono: a.tickets_abiertos ? 'ambar' : 'neutro', label: a.tickets_abiertos ? `${a.tickets_abiertos} tickets abiertos` : 'Sin tickets abiertos' },
      ]} />
      {a.estado !== 'activo' && <Indicador tono={tono}>{estado}</Indicador>}
    </FilaFicha>
  );
}

function resumenTarjetas(r, eq, navigate, edificioId) {
  const l = [
    { key: 'ag', icono: Users, etiqueta: 'Listos para trabajar', valor: `${r.listos} de ${r.agentes}`, tono: r.listos >= r.agentes ? 'ok' : r.listos >= r.agentes * 0.6 ? 'ambar' : 'rojo' },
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
  else if (item.key === 'bajas' && item.agente_id) navigate(`/agentes/${item.agente_id}#sec-baja`);
}

export default function Recorrido({ refresh, puedeCorreos, soloLectura, showToast }) {
  const { edificioId, piso, mesa } = useParams();
  const nivel = mesa != null ? 'mesa' : piso != null ? 'piso' : edificioId != null ? 'edificio' : 'edificios';
  const navigate = useNavigate();
  // Cada nivel se identifica por su clave; al cambiar de nivel lo anterior
  // deja de valer sin tener que limpiarlo a mano.
  const lugar = [nivel, edificioId, piso, mesa].join('|');
  const [recarga, setRecarga] = useState(0);
  const clave = [lugar, refresh, recarga].join('|');
  const [carga, setCarga] = useState({ clave: null, datos: null, error: '' });
  const vigente = carga.clave === clave;
  const datos = vigente ? carga.datos : null;
  const error = vigente ? carga.error : '';
  const [pendienteSel, setPendienteSel] = useState(null); // { clave, item }
  const pendiente = pendienteSel?.clave === clave ? pendienteSel.item : null;
  const setPendiente = (item) => setPendienteSel(item ? { clave, item } : null);
  // Alta de agente: el modal abierto y el aviso del último creado (por lugar)
  const [alta, setAlta] = useState(false);
  const [creadoSel, setCreadoSel] = useState(null); // { lugar, r }
  const creado = creadoSel?.lugar === lugar ? creadoSel.r : null;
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
      ayuda={`Toca un agente para abrir su ficha y ${pendiente.accion.toLowerCase()} ahí mismo. ${LEYENDA}`}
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
          acciones={<button className="btn btn-ghost btn-sm" onClick={() => navigate('/ingresos')}><UserPlus size={14} /> Ingresos y bajas</button>}
          ayuda="Todo se recorre igual: edificio, piso, mesa y agente. En cada nivel ves primero lo que falta resolver.">
          <div className="ui-grid-tarjetas">
            {[...datos].sort((a, b) => urgencia(b) - urgencia(a)).map(e => {
              const vacio = !e.resumen.agentes && !e.resumen.candidatos;
              const tono = vacio ? 'neutro' : e.pendientes.some(p => p.tono === 'rojo') ? 'rojo' : e.pendientes.length ? 'ambar' : 'ok';
              return (
                <Link key={e.id} to={rutaEdificio(e.id)} className={`ui-tarjeta-grande ui-tono-${tono}`}>
                  <EdificioIso nombre={e.nombre} pisos={Math.max(1, Math.min(6, e.pisos || 3))} size={92} activo={tono !== 'ok'} />
                  <h4>{e.nombre}</h4>
                  {vacio ? <Indicador tono="neutro">Sin agentes todavía</Indicador> : <>
                  <Progreso valor={e.resumen.listos} total={e.resumen.agentes} etiqueta="agentes listos" />
                  {e.pendientes.length === 0
                    ? <Indicador tono="ok">Todo en orden</Indicador>
                    : <Indicador tono={e.pendientes[0].tono}>{e.pendientes[0].titulo}{e.pendientes.length > 1 ? ` y ${e.pendientes.length - 1} más` : ''}</Indicador>}
                  </>}
                </Link>
              );
            })}
          </div>
        </Seccion>
      </Pagina>
    );
  }

  const ed = datos.edificio;
  // La acción principal del IT: botón primario, sin achicar
  const botonAlta = !soloLectura && <button className="btn btn-primary" onClick={() => setAlta(true)}><UserPlus size={15} /> Nuevo agente</button>;
  // "Qué falta aquí": si no falta nada basta un chip en la cabecera, no una caja entera
  const sinPendientes = !datos.pendientes.length;
  const chipEnOrden = sinPendientes && <Indicador tono="ok">Todo en orden</Indicador>;
  const queFalta = !sinPendientes && <Seccion titulo="Qué falta aquí"><ListaPendientes items={datos.pendientes} activo={pendiente?.key} onElegir={elegirPendiente} /></Seccion>;
  const alCrear = (r) => {
    setAlta(false);
    const msg = r.esperando_correo
      ? `Agente creado · falta su correo: cárgalo en Correos y el ticket #${r.ticket_id} de credenciales se abre solo`
      : `Agente creado · ticket #${r.ticket_id} de credenciales abierto`;
    showToast?.(msg);
    setCreadoSel({ lugar, r: { ...r, msg } });
    setRecarga(n => n + 1);
  };
  // Modal "Nuevo agente" y aviso del recién creado, con el piso/mesa del nivel
  const altaYAviso = (
    <>
      {creado && (
        <SiguientePaso tono="ok" etiqueta="Listo" texto={creado.msg} detalle={`${creado.codigo || ''} ${creado.nombre || ''}`.trim()}
          accion={{ label: 'Abrir su ficha', onClick: () => navigate(rutaAgente(creado.id)) }} />
      )}
      {alta && <AltaAgente edificio={{ id: ed.id, nombre: ed.nombre }} piso={piso && piso !== 'SIN PISO' ? piso : ''} mesa={mesa && mesa !== 'Sin mesa' ? mesa : ''} onCerrar={() => setAlta(false)} onCreado={alCrear} />}
    </>
  );
  // ── Edificio: pisos ──
  if (nivel === 'edificio') {
    return (
      <Pagina>
        <Migas items={migasDe({ edificio_id: ed.id, edificio: ed.nombre })} />
        <CabeceraFicha icono={Building2} titulo={ed.nombre} codigo={ed.sigla}
          subtitulo={`${datos.pisos.length} ${datos.pisos.length === 1 ? 'piso' : 'pisos'} · ${datos.resumen.agentes} agentes · ${datos.equipos.total} equipos`}
          chips={chipEnOrden} acciones={botonAlta} />
        {altaYAviso}
        {queFalta}
        {listaPendiente}
        <TarjetasResumen items={resumenTarjetas(datos.resumen, datos.equipos, navigate, ed.id)} />
        <Seccion icono={Layers} titulo="Pisos" contador={datos.pisos.length} ayuda="Toca un piso del edificio para entrar. El color dice cuántos agentes están listos.">
          <div className="v3d-con-lista">
          <TorrePisos onElegir={(k) => navigate(rutaPiso(ed.id, k))}
            pisos={[...datos.pisos].filter(p => p.piso !== 'SIN PISO').reverse().map(p => ({
              key: p.piso, nombre: p.piso, tono: tonoResumen(p.resumen), detalle: `${p.resumen.listos} de ${p.resumen.agentes} listos` }))} />
          <div className="ui-lista">
            {datos.pisos.map(p => (
              <FilaFicha key={p.piso} to={rutaPiso(ed.id, p.piso)} icono={<Layers size={16} />} titulo={p.piso}
                detalle={`${p.mesas} ${p.mesas === 1 ? 'mesa' : 'mesas'} · ${p.equipos.total} equipos${p.pendientes.length ? ` · ${p.pendientes[0].titulo}` : ''}`}>
                <Progreso compacto valor={p.resumen.listos} total={p.resumen.agentes} />
              </FilaFicha>
            ))}
          </div>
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
          subtitulo={`${datos.mesas.length} ${datos.mesas.length === 1 ? 'mesa' : 'mesas'} · ${datos.resumen.agentes} agentes · ${datos.equipos.total} equipos`}
          chips={chipEnOrden} acciones={botonAlta} />
        {altaYAviso}
        {queFalta}
        {listaPendiente}
        <TarjetasResumen items={resumenTarjetas(datos.resumen, datos.equipos, navigate, ed.id)} />
        <Seccion icono={Armchair} titulo="Mesas" contador={datos.mesas.length} ayuda="Cada bloque del plano es un puesto con su agente. Toca una mesa para entrar.">
          <div className="v3d-con-lista">
          <PlantaIso onGrupo={(k) => navigate(rutaMesa(ed.id, piso, k))}
            grupos={datos.mesas.map(m => ({ key: m.mesa, nombre: m.mesa, tono: tonoResumen(m.resumen),
              puestos: datos.agentes.filter(a => (a.mesa || 'Sin mesa') === m.mesa).map(puestoDe) }))} />
          <div className="ui-lista">
            {datos.mesas.map(m => (
              <FilaFicha key={m.mesa} to={rutaMesa(ed.id, piso, m.mesa)} icono={<Armchair size={16} />} titulo={m.mesa}
                detalle={[m.area, m.team_leader ? `TL ${m.team_leader}` : 'Sin TL', m.pendientes[0]?.titulo].filter(Boolean).join(' · ')}>
                <Progreso compacto valor={m.resumen.listos} total={m.resumen.agentes} />
              </FilaFicha>
            ))}
          </div>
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
        subtitulo={`${ed.nombre} · ${piso} · ${datos.resumen.agentes} agentes${datos.resumen.candidatos ? ` · ${datos.resumen.candidatos} candidatos` : ''}`}
        chips={chipEnOrden} acciones={botonAlta} />
      {altaYAviso}
      {queFalta}
      {listaPendiente}
      <Seccion icono={Armchair} titulo="La mesa" ayuda="Cada puesto es un agente. Tócalo para abrir su ficha.">
        <PlantaIso onPuesto={(id) => navigate(rutaAgente(id))}
          grupos={[{ key: mesa, nombre: mesa, tono: tonoResumen(datos.resumen), puestos: datos.agentes.map(puestoDe) }]} />
      </Seccion>
      <Seccion icono={Users} titulo="Agentes" contador={datos.agentes.length} ayuda={LEYENDA}>
        <div className="ui-lista">{datos.agentes.map(a => <FilaAgente key={a.id} a={a} />)}</div>
      </Seccion>
    </Pagina>
  );
}
