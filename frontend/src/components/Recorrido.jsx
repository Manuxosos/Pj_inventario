// Recorrido de Operación: Edificios → Edificio → Piso → Mesa → (ficha del agente)
// Cada nivel muestra lo mismo: migas, cabecera, "qué falta aquí", resumen y
// la lista del nivel siguiente. Tocar un pendiente muestra exactamente a
// quiénes se refiere, cada uno con su ficha.
import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Building2, Layers, Users, Laptop, Mail, UserPlus, Wrench, Package, Armchair, KeyRound, Ticket, ArrowRight, UserMinus } from 'lucide-react';
import { Link } from 'react-router-dom';
import EdificioIso from './EdificioIso';
import { getRecorridoEdificios, getRecorridoEdificio, getRecorridoPiso, getRecorridoMesa, getFichaCatalogos } from '../api';
import { DialogoEstado } from './FichaAgente';
import { Migas, CabeceraFicha, TarjetasResumen, Seccion, FilaFicha, Indicador, Pagina, Progreso, Checks, SiguientePaso } from './ui';
import AltaAgente from './AltaAgente';
import AlertasRegistro from './AlertasRegistro';
import { TorrePisos, PlantaIso, Escenario3D, AtencionAhora } from './ui/Vista3D';
import { migasDe, rutaEdificio, rutaPiso, rutaMesa, rutaAgente } from '../recorrido';

const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
// Primero lo que necesita atención: rojo, ámbar, en orden y al final los vacíos
const urgencia = (e) => (!e.resumen.agentes && !e.resumen.candidatos ? 0
  : e.pendientes.some(p => p.tono === 'rojo') ? 3 : e.pendientes.length ? 2 : 1);
const LEYENDA = 'La pastilla dice qué falta y de quién es el turno (IT o Credenciales).';
// Color de una persona en los modelos 3D. Verde solo con equipo + correo +
// credenciales de los tres sistemas; rojo si falta todo, está de baja o se venció.
const tonoAgente = (a) => (a.estado === 'candidato' ? 'neutro'
  : a.en_baja || a.vencido ? 'rojo'
  : a.equipos > 0 && a.correo === 'ok' && a.sistemas >= a.sistemas_total ? 'ok'
  : a.equipos > 0 || a.correo === 'ok' || a.sistemas > 0 ? 'ambar' : 'rojo');
const tonoResumen = (r) => (!r.agentes ? 'neutro' : r.listos >= r.agentes ? 'ok' : r.listos >= r.agentes * 0.6 ? 'ambar' : 'rojo');
const turnoTxt = (a) => `${a.turno}${a.turno_de ? ` · ${a.turno_de}` : ''}`;
// Modo foco: qué puestos se resaltan en el plano
const FOCO = {
  falta_correo: (a) => !a.en_baja && a.estado !== 'candidato' && a.correo !== 'ok',
  falta_cred: (a) => !a.en_baja && a.correo === 'ok' && a.sistemas < a.sistemas_total,
  en_baja: (a) => a.en_baja,
  sin_equipo: (a) => !a.en_baja && a.estado !== 'candidato' && !a.equipos,
};
const filtrosFoco = (agentes) => [
  ['todos', 'Todos'],
  ['falta_correo', 'Falta correo', agentes.filter(FOCO.falta_correo).length],
  ['falta_cred', 'Falta credenciales', agentes.filter(FOCO.falta_cred).length],
  ['en_baja', 'En baja', agentes.filter(FOCO.en_baja).length],
  ['sin_equipo', 'Sin equipo', agentes.filter(FOCO.sin_equipo).length],
];
const LEYENDA_3D = [['ok', 'Listo'], ['ambar', 'En preparación'], ['rojo', 'Falta o vencido'], ['salida', 'En baja'], ['neutro', 'Candidato']];
const puestoDe = (filtro) => (a) => ({ key: a.id, tono: tonoAgente(a), sigla: iniciales(a.nombre), salida: a.en_baja,
  atenuado: !!FOCO[filtro] && !FOCO[filtro](a),
  titulo: `${a.nombre} (${a.codigo}) · ${turnoTxt(a)}` });

// Inspector de una persona: qué le falta y de quién es el turno
function InspectorAgente({ a, navigate, onBaja }) {
  return (
    <section className="card v3d-inspector" aria-live="polite">
      <h4>{a.nombre} <span className="ui-codigo">{a.codigo}</span></h4>
      <Indicador tono={a.turno_tono}>{turnoTxt(a)}</Indicador>
      <ChecksAgente a={a} />
      <div className="rc-acciones">
        <button className="btn btn-secondary btn-sm" onClick={() => navigate(rutaAgente(a.id))}><ArrowRight size={14} /> Abrir su ficha</button>
        {/* El IT da de baja sin salir del plano; la ficha muestra después lo que falta cerrar */}
        {onBaja && !a.en_baja && ['tomado', 'activo'].includes(a.estado) && (
          <button className="btn btn-ghost btn-sm rc-baja" onClick={() => onBaja(a)}><UserMinus size={14} /> Dar de baja</button>
        )}
      </div>
    </section>
  );
}
// Inspector de un piso o una mesa: avance y quiénes no están listos
function InspectorGrupo({ titulo, resumen, agentes, entrar, navigate }) {
  const faltan = agentes.filter(a => a.turno !== 'Listo' && a.estado !== 'candidato');
  return (
    <section className="card v3d-inspector" aria-live="polite">
      <h4>{titulo}</h4>
      <Progreso valor={resumen.listos} total={resumen.agentes} etiqueta="listos" />
      {faltan.length === 0 ? <Indicador tono="ok">Todos listos</Indicador> : (
        <div className="ui-lista">
          {faltan.slice(0, 5).map(a => (
            <FilaFicha key={a.id} to={rutaAgente(a.id)} icono={iniciales(a.nombre)} titulo={a.nombre}>
              <Indicador tono={a.turno_tono}>{turnoTxt(a)}</Indicador>
            </FilaFicha>
          ))}
          {faltan.length > 5 && <small className="ui-ayuda">y {faltan.length - 5} más</small>}
        </div>
      )}
      {entrar && <button className="btn btn-secondary btn-sm" onClick={() => navigate(entrar.to)}><ArrowRight size={14} /> {entrar.label}</button>}
    </section>
  );
}
const InspectorVacio = ({ texto }) => <section className="card v3d-inspector"><p className="v3d-inspector-vacio">{texto}</p></section>;

function ChecksAgente({ a }) {
  return (
    <Checks items={[
      { key: 'eq', icono: Laptop, tono: a.equipos ? 'ok' : 'rojo', label: a.equipos ? `${a.equipos} ${a.equipos === 1 ? 'equipo' : 'equipos'}` : 'Sin equipo' },
      { key: 'co', icono: Mail, tono: { ok: 'ok', pedido: 'ambar', falta: 'rojo' }[a.correo], label: { ok: 'Tiene correo', pedido: 'Correo pedido', falta: 'Sin correo' }[a.correo] },
      { key: 'si', icono: KeyRound, tono: a.sistemas >= a.sistemas_total ? 'ok' : a.sistemas ? 'ambar' : 'rojo', label: `Sistemas ${a.sistemas} de ${a.sistemas_total}` },
      { key: 'ti', icono: Ticket, tono: a.tickets_abiertos ? 'ambar' : 'neutro', label: a.tickets_abiertos ? `${a.tickets_abiertos} tickets abiertos` : 'Sin tickets abiertos' },
    ]} />
  );
}
const ESTADO_AGENTE = { candidato: ['Candidato', 'neutro'], tomado: ['En ingreso', 'ambar'], activo: ['Activo', 'ok'] };

// Fila de un agente con sus indicadores: equipo, correo, sistemas, tickets
export function FilaAgente({ a, mostrarUbicacion }) {
  const [estado, tono] = ESTADO_AGENTE[a.estado] || [a.estado, 'neutro'];
  return (
    <FilaFicha to={rutaAgente(a.id)} icono={iniciales(a.nombre)} titulo={a.nombre} codigo={a.codigo}
      detalle={[a.jerarquia, a.estado !== 'activo' ? estado : null, mostrarUbicacion ? [a.piso, a.mesa].filter(Boolean).join(' › ') : null].filter(Boolean).join(' · ')}>
      <ChecksAgente a={a} />
      {/* Siguiente turno en palabras: no hace falta memorizar la leyenda */}
      {a.turno && <Indicador tono={a.turno_tono}>{turnoTxt(a)}</Indicador>}
      {a.estado !== 'activo' && a.estado !== 'baja' && <Indicador tono={tono}>{estado}</Indicador>}
    </FilaFicha>
  );
}

// Lo que pasa en un edificio dicho en palabras: "2 esperan correo", "1 baja por cerrar"
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
function etiquetasDe(r) {
  const l = [];
  if (r.bajas) l.push(['rojo', plural(r.bajas, 'baja por cerrar', 'bajas por cerrar')]);
  if (r.vencidos) l.push(['rojo', plural(r.vencidos, 'ticket vencido', 'tickets vencidos')]);
  if (r.agentes - r.con_equipo > 0) l.push(['rojo', plural(r.agentes - r.con_equipo, 'sin equipo', 'sin equipo')]);
  if (r.esperan_correo) l.push(['ambar', plural(r.esperan_correo, 'espera correo', 'esperan correo')]);
  if (r.en_credenciales) l.push(['ambar', plural(r.en_credenciales, 'en credenciales', 'en credenciales')]);
  if (!l.length) l.push(['ok', 'Todo listo']);
  return l.slice(0, 3);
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
  // Inspector (lo que se está mirando en el 3D) y modo foco, ambos por lugar
  const [verSel, setVerSel] = useState(null); // { lugar, tipo: 'piso'|'mesa'|'agente', key }
  const ver = verSel?.lugar === lugar ? verSel : null;
  const mirar = (tipo) => (key) => setVerSel({ lugar, tipo, key });
  const [focoSel, setFocoSel] = useState({ lugar: null, k: 'todos' });
  const foco = focoSel.lugar === lugar ? focoSel.k : 'todos';
  const setFoco = (k) => setFocoSel({ lugar, k });
  // Dar de baja desde el plano (mismo diálogo que la ficha del agente)
  const [bajaDe, setBajaDe] = useState(null); // { a, cat }
  const abrirBaja = soloLectura ? null : (a) => getFichaCatalogos().then(cat => setBajaDe({ a, cat })).catch(() => showToast?.('No se pudieron cargar los motivos de baja', 'error'));
  const dialogoBaja = bajaDe && (
    <DialogoEstado accion="baja" onClose={() => setBajaDe(null)}
      ctx={{ p: { id: bajaDe.a.id, nombre: bajaDe.a.nombre }, cat: bajaDe.cat,
        guardar: async (promesa, msg) => {
          try { await promesa; showToast?.(`${bajaDe.a.nombre}: ${msg === 'Estado actualizado' ? 'dado de baja. Falta suspender su correo y recuperar el equipo.' : msg}`); setRecarga(n => n + 1); window.dispatchEvent(new Event('ot:refresh-badges')); return true; }
          catch (e) { showToast?.(e?.response?.data?.error || 'No se pudo dar de baja', 'error'); return false; }
        } }} />
  );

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
          ayuda="Primero los que necesitan atención. Todo se recorre igual: edificio, piso, mesa y agente.">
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
                  <span className="rc-etiquetas">{etiquetasDe(e.resumen).map(([t, txt]) => <Indicador key={txt} tono={t}>{txt}</Indicador>)}</span>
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
  // "Qué falta aquí": si no falta nada basta un chip en la cabecera, no una caja entera
  // Panel derecho del escenario: acción principal, "Atención ahora" (máx. 3) e inspector
  const panel = (botonTexto, inspector) => (
    <>
      {!soloLectura && <button className="btn btn-primary" onClick={() => setAlta(true)}><UserPlus size={15} /> {botonTexto}</button>}
      <AtencionAhora items={datos.pendientes} activo={pendiente?.key} onElegir={elegirPendiente} />
      {inspector}
    </>
  );
  const agenteVisto = ver?.tipo === 'agente' && datos.agentes?.find(a => a.id === ver.key);
  const alCrear = (r) => {
    setAlta(false);
    const msg = r.sin_sistemas ? 'Agente creado · no usa sistemas: no hace falta ticket de credenciales'
      : r.esperando_correo
        ? `Agente creado · falta su correo: cárgalo en Correos y el ticket #${r.ticket_id} de credenciales se abre solo`
        : `Agente creado · ticket #${r.ticket_id} de credenciales abierto`;
    showToast?.(msg);
    setCreadoSel({ lugar, r: { ...r, msg } });
    setRecarga(n => n + 1);
    window.dispatchEvent(new Event('ot:refresh-badges'));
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
  // ── Edificio: torre 3D + panel ──
  if (nivel === 'edificio') {
    const pisoVisto = ver?.tipo === 'piso' && datos.pisos.find(p => p.piso === ver.key);
    return (
      <Pagina>
        <Migas items={migasDe({ edificio_id: ed.id, edificio: ed.nombre })} />
        <CabeceraFicha icono={Building2} titulo={ed.nombre} codigo={ed.sigla}
          subtitulo={`${datos.pisos.length} ${datos.pisos.length === 1 ? 'piso' : 'pisos'} · ${datos.resumen.agentes} agentes · ${datos.equipos.total} equipos`} />
        {altaYAviso}
      {dialogoBaja}
        <Escenario3D icono={Layers} titulo="Torre del edificio"
          leyenda={[['ok', 'Todos listos'], ['ambar', 'Más de la mitad'], ['rojo', 'Falta mucho']]}
          escena={(
            <TorrePisos onElegir={(k) => navigate(rutaPiso(ed.id, k))} onVer={mirar('piso')} activo={pisoVisto?.piso}
              pisos={[...datos.pisos].filter(p => p.piso !== 'SIN PISO').reverse().map(p => {
                const alertas = p.resumen.agentes - p.resumen.listos + (p.resumen.bajas || 0);
                return { key: p.piso, nombre: p.piso, tono: tonoResumen(p.resumen), detalle: `${p.resumen.listos} de ${p.resumen.agentes} listos`,
                  alertas, alertaTono: p.resumen.bajas || p.resumen.vencidos ? 'rojo' : 'ambar' };
              })} />
          )}
          panel={panel('Nuevo agente', pisoVisto
            ? <InspectorGrupo titulo={pisoVisto.piso} resumen={pisoVisto.resumen} navigate={navigate}
                agentes={datos.agentes.filter(a => a.piso === pisoVisto.piso)} entrar={{ to: rutaPiso(ed.id, pisoVisto.piso), label: 'Entrar al piso' }} />
            : <InspectorVacio texto="Pasa el cursor (o usa Tab) sobre un piso para ver qué falta ahí antes de entrar." />)} />
        {listaPendiente}
        <TarjetasResumen items={resumenTarjetas(datos.resumen, datos.equipos, navigate, ed.id)} />
        <Seccion icono={Layers} titulo="Pisos" contador={datos.pisos.length} ayuda="La misma torre, en lista.">
          <div className="ui-lista">
            {datos.pisos.map(p => (
              <FilaFicha key={p.piso} to={rutaPiso(ed.id, p.piso)} icono={<Layers size={16} />} titulo={p.piso}
                detalle={`${p.mesas} ${p.mesas === 1 ? 'mesa' : 'mesas'} · ${p.equipos.total} equipos${p.pendientes.length ? ` · ${p.pendientes[0].titulo}` : ''}`}>
                <Progreso compacto valor={p.resumen.listos} total={p.resumen.agentes} />
              </FilaFicha>
            ))}
          </div>
        </Seccion>
      </Pagina>
    );
  }

  // ── Piso: planta 3D con modo foco + panel ──
  if (nivel === 'piso') {
    const mesaVista = ver?.tipo === 'mesa' && datos.mesas.find(m => m.mesa === ver.key);
    return (
      <Pagina>
        <Migas items={migasDe({ edificio_id: ed.id, edificio: ed.nombre, piso })} />
        <CabeceraFicha icono={Layers} titulo={`${ed.nombre} · ${piso}`}
          subtitulo={`${datos.mesas.length} ${datos.mesas.length === 1 ? 'mesa' : 'mesas'} · ${datos.resumen.agentes} agentes · ${datos.equipos.total} equipos`} />
        {altaYAviso}
      {dialogoBaja}
        <Escenario3D icono={Armchair} titulo="Planta del piso" leyenda={LEYENDA_3D}
          filtros={filtrosFoco(datos.agentes)} filtro={foco} onFiltro={setFoco}
          escena={(
            <PlantaIso onGrupo={(k) => navigate(rutaMesa(ed.id, piso, k))} onVerGrupo={mirar('mesa')}
              onPuesto={(id) => navigate(rutaAgente(id))} onVerPuesto={mirar('agente')}
              activo={agenteVisto?.id ?? mesaVista?.mesa}
              grupos={datos.mesas.map(m => ({ key: m.mesa, nombre: m.mesa, tono: tonoResumen(m.resumen),
                puestos: datos.agentes.filter(a => (a.mesa || 'Sin mesa') === m.mesa).map(puestoDe(foco)) }))} />
          )}
          panel={panel('Nuevo agente', agenteVisto ? <InspectorAgente a={agenteVisto} navigate={navigate} onBaja={abrirBaja} />
            : mesaVista ? <InspectorGrupo titulo={mesaVista.mesa} resumen={mesaVista.resumen} navigate={navigate}
                agentes={datos.agentes.filter(a => (a.mesa || 'Sin mesa') === mesaVista.mesa)} entrar={{ to: rutaMesa(ed.id, piso, mesaVista.mesa), label: 'Entrar a la mesa' }} />
            : <InspectorVacio texto="Pasa el cursor sobre una mesa o un puesto para ver qué falta. Usa los filtros de arriba para resaltar dónde actuar." />)} />
        {listaPendiente}
        <TarjetasResumen items={resumenTarjetas(datos.resumen, datos.equipos, navigate, ed.id)} />
        <Seccion icono={Armchair} titulo="Mesas" contador={datos.mesas.length} ayuda="El mismo plano, en lista.">
          <div className="ui-lista">
            {datos.mesas.map(m => (
              <FilaFicha key={m.mesa} to={rutaMesa(ed.id, piso, m.mesa)} icono={<Armchair size={16} />} titulo={m.mesa}
                detalle={[m.area, m.team_leader ? `TL ${m.team_leader}` : 'Sin TL', m.pendientes[0]?.titulo].filter(Boolean).join(' · ')}>
                <Progreso compacto valor={m.resumen.listos} total={m.resumen.agentes} />
              </FilaFicha>
            ))}
          </div>
        </Seccion>
      </Pagina>
    );
  }

  // ── Mesa: puestos grandes + panel ──
  return (
    <Pagina>
      <Migas items={migasDe({ edificio_id: ed.id, edificio: ed.nombre, piso, mesa })} />
      <CabeceraFicha icono={Armchair} titulo={mesa}
        subtitulo={`${ed.nombre} · ${piso} · ${datos.resumen.agentes} agentes${datos.resumen.candidatos ? ` · ${datos.resumen.candidatos} candidatos` : ''}`} />
      {altaYAviso}
      {dialogoBaja}
      <Escenario3D icono={Armchair} titulo="La mesa" leyenda={LEYENDA_3D}
        filtros={filtrosFoco(datos.agentes)} filtro={foco} onFiltro={setFoco}
        escena={(
          <PlantaIso onPuesto={(id) => navigate(rutaAgente(id))} onVerPuesto={mirar('agente')} activo={agenteVisto?.id}
            grupos={[{ key: mesa, nombre: mesa, tono: tonoResumen(datos.resumen), puestos: datos.agentes.map(puestoDe(foco)) }]} />
        )}
        panel={panel('Nuevo agente en esta mesa', agenteVisto ? <InspectorAgente a={agenteVisto} navigate={navigate} onBaja={abrirBaja} />
          : <InspectorVacio texto="Pasa el cursor (o usa Tab) sobre un puesto para ver qué le falta a esa persona." />)} />
      {listaPendiente}
      <Seccion icono={Users} titulo="Agentes" contador={datos.agentes.length} ayuda={LEYENDA}>
        <div className="ui-lista">{datos.agentes.map(a => <FilaAgente key={a.id} a={a} />)}</div>
      </Seccion>
    </Pagina>
  );
}
