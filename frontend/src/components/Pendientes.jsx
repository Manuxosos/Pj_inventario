// Pendientes: todo lo que hay que hacer, de todos lados, en una sola fila
// ordenada por urgencia (reemplaza Hoy, Tareas y Tickets en el menú).
// Fuentes: tickets abiertos, tareas, lo que falta en cada edificio (agentes
// sin equipo o correo, equipos en reparación…), datos por corregir y el plan
// de seguridad. Lo primero se muestra como "Siguiente paso"; cada fila lleva
// a donde se resuelve.
import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckSquare, Ticket, Building2, Mail, ShieldCheck, CheckCircle2, SkipForward, ListTodo, PlusCircle } from 'lucide-react';
import {
  getTareas, updateTarea, getAlertasRegistro, getSeguridadAcciones, getColaTickets, getRecorridoEdificios,
} from '../api';
import { itemsAlertas } from '../alertasRegistro';
import { CabeceraFicha, SiguientePaso, Seccion, FilaFicha, Indicador, TarjetasResumen, Pagina } from './ui';
import { tituloTicket, agenteTicket, equipoTicket, PRIORIDADES } from './tickets/comun';

const hoyISO = () => new Date().toLocaleDateString('en-CA');
const SIGUIENTES = 4; // cuántas se ven sin desplegar: pocas, para no abrumar
const PUNTAJE_PRIORIDAD = { urgente: 100, alta: 85, media: 60, baja: 40 };

function vence(fecha) {
  if (!fecha) return null;
  const f = fecha.slice(0, 10), hoy = hoyISO();
  if (f < hoy) return { txt: 'Vencida', tono: 'rojo', p: 100 };
  if (f === hoy) return { txt: 'Vence hoy', tono: 'ambar', p: 90 };
  const dias = Math.round((new Date(f) - new Date(hoy)) / 864e5);
  return { txt: dias === 1 ? 'Vence mañana' : `En ${dias} días`, tono: dias <= 3 ? 'ambar' : 'neutro', p: 70 - Math.min(20, dias) };
}

export default function Pendientes({ userInfo, rol, esAdmin, puedeCorreos, refresh, showToast }) {
  const navigate = useNavigate();
  const puedeEditar = rol === 'admin' || rol === 'it';
  const miId = userInfo?.id;
  const [datos, setDatos] = useState(null);
  const [saltados, setSaltados] = useState([]);
  const [verTodo, setVerTodo] = useState(false);

  const cargar = useCallback(() => Promise.all([
    getTareas().catch(() => []),
    getColaTickets({ estado: `abierto,en_curso,esperando${puedeEditar ? ',esperando_correo' : ''}` }).then(d => d.tickets).catch(() => []),
    getRecorridoEdificios().catch(() => []),
    puedeEditar ? getAlertasRegistro().catch(() => null) : null,
    esAdmin ? getSeguridadAcciones().catch(() => []) : [],
  ]).then(([tareas, tickets, edificios, alertas, acciones]) => setDatos({ tareas, tickets, edificios, alertas, acciones })),
  [puedeEditar, esAdmin]);
  useEffect(() => { cargar(); }, [cargar, refresh]);

  const fila = useMemo(() => {
    if (!datos) return [];
    const l = [];
    for (const t of datos.tickets) {
      // Alta sin correo: le toca al IT crear el correo; recién ahí se piden las credenciales
      if (t.estado === 'esperando_correo') {
        l.push({
          key: `c${t.id}`, Icono: Mail, origen: 'Correo pendiente', titulo: `Crear el correo de ${agenteTicket(t) || 'un agente nuevo'}`,
          detalle: [t.edificio_nombre, 'sin correo no se pueden pedir sus credenciales'].filter(Boolean).join(' · '),
          tono: 'ambar', etiqueta: 'Correo', p: 68,
          ir: () => navigate(`/agentes/${t.persona_id}#sec-correo`), accion: 'Cargar correo',
        });
        continue;
      }
      const lugar = [t.edificio_nombre, agenteTicket(t) || equipoTicket(t)].filter(Boolean).join(' · ');
      const sinAsignar = !t.asignado_id;
      l.push({
        key: `k${t.id}`, Icono: Ticket, origen: `Ticket #${t.id}`, titulo: tituloTicket(t),
        detalle: [lugar, sinAsignar ? 'sin asignar' : t.asignado_nombre].filter(Boolean).join(' · '),
        tono: t.prioridad === 'urgente' ? 'rojo' : t.prioridad === 'alta' || sinAsignar ? 'ambar' : 'neutro',
        etiqueta: PRIORIDADES[t.prioridad]?.label || t.prioridad,
        p: (PUNTAJE_PRIORIDAD[t.prioridad] || 50) + (t.asignado_id === miId ? 5 : 0) + (sinAsignar ? 5 : 0),
        ir: () => navigate(`/tickets/${t.id}`), accion: 'Atender',
      });
    }
    for (const t of datos.tareas) {
      if (t.estado === 'Finalizado' || t.estado === 'Cancelado') continue;
      const v = vence(t.fecha_limite);
      l.push({
        key: `t${t.id}`, Icono: CheckSquare, origen: 'Tarea', titulo: t.titulo,
        detalle: [t.asignado_nombre, t.descripcion].filter(Boolean).join(' · '),
        tono: v?.tono || 'neutro', etiqueta: v?.txt || t.estado,
        p: (v?.p ?? (t.estado === 'En curso' ? 75 : 50)) + (t.asignado_id === miId ? 5 : 0),
        ir: () => navigate('/tareas'), accion: 'Abrir', tarea: t,
      });
    }
    for (const e of datos.edificios) {
      for (const x of e.pendientes) {
        l.push({
          key: `e${e.id}-${x.key}`, Icono: Building2, origen: e.nombre, titulo: x.titulo, detalle: x.accion,
          tono: x.tono, etiqueta: e.nombre, p: x.tono === 'rojo' ? 70 : 55,
          ir: () => navigate(`/edificios/${e.id}`), accion: x.accion || 'Ver',
        });
      }
    }
    for (const x of itemsAlertas(datos.alertas)) {
      l.push({
        key: `r${x.key}`, Icono: Mail, origen: 'Datos por corregir', titulo: x.titulo, detalle: x.detalle,
        tono: x.tono, etiqueta: 'Corregir', p: x.tono === 'rojo' ? 65 : 45,
        ir: () => navigate(puedeCorreos ? `/correos?revisor=${x.sec}` : '/edificios'), accion: 'Corregir',
      });
    }
    const ahora = datos.acciones.filter(a => !a.completado && a.fase === 'ahora');
    if (ahora.length) {
      l.push({
        key: 'seg', Icono: ShieldCheck, origen: 'Seguridad',
        titulo: `${ahora.length} ${ahora.length === 1 ? 'acción de seguridad' : 'acciones de seguridad'} para ahora`,
        detalle: ahora[0].descripcion, tono: 'ambar', etiqueta: 'Plan', p: 62,
        ir: () => navigate('/gobernanza/plan'), accion: 'Ver plan',
      });
    }
    l.sort((a, b) => b.p - a.p);
    return [...l.filter(x => !saltados.includes(x.key)), ...saltados.map(k => l.find(x => x.key === k)).filter(Boolean)];
  }, [datos, saltados, miId, navigate, puedeCorreos]);

  const marcarHecha = async (item) => {
    const t = item.tarea;
    try {
      await updateTarea(t.id, { ...t, estado: 'Finalizado', fecha_limite: t.fecha_limite?.slice(0, 10) || null });
      showToast?.('Listo, una menos');
      cargar();
    } catch { showToast?.('No se pudo marcar como hecha', 'error'); }
  };

  const nombre = (userInfo?.nombre || userInfo?.usuario || '').split(' ')[0];
  const fecha = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  const primero = fila[0];
  const cuenta = (pref) => fila.filter(x => x.key.startsWith(pref)).length;

  return (
    <Pagina>
      <CabeceraFicha icono={ListTodo} titulo={`Pendientes${nombre ? ` de ${nombre}` : ''}`}
        subtitulo={`${fecha} · ${datos ? `${fila.length} ${fila.length === 1 ? 'cosa' : 'cosas'} por hacer` : 'cargando…'}`}
        acciones={puedeEditar && <>
          <button className="btn btn-secondary btn-sm" onClick={() => navigate('/tickets', { state: { nuevo: 'pedido' } })}><PlusCircle size={14} /> Abrir un pedido</button>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate('/tareas')}><CheckSquare size={14} /> Nueva tarea</button>
        </>} />

      {!datos ? <div className="skeleton-bar" style={{ height: 80, borderRadius: 12 }} />
        : !primero ? <SiguientePaso hecho texto="Nada pendiente" detalle="No hay tickets abiertos, tareas ni avisos. Todo en orden." />
        : <SiguientePaso etiqueta={`Ahora · ${primero.origen}`} tono={primero.tono === 'rojo' ? 'rojo' : primero.tono === 'ambar' ? 'ambar' : 'info'}
            texto={primero.titulo} detalle={primero.detalle} accion={{ label: primero.accion, onClick: primero.ir }} />}

      {datos && (
        <TarjetasResumen items={[
          ...(cuenta('c') ? [{ key: 'c', icono: Mail, etiqueta: 'Correos por crear', valor: cuenta('c'), tono: 'ambar', onClick: () => navigate('/correos') }] : []),
          { key: 'k', icono: Ticket, etiqueta: 'Tickets abiertos', valor: cuenta('k'), tono: cuenta('k') ? 'ambar' : 'ok', onClick: () => navigate('/tickets') },
          { key: 't', icono: CheckSquare, etiqueta: 'Tareas', valor: cuenta('t'), tono: cuenta('t') ? 'ambar' : 'ok', onClick: () => navigate('/tareas') },
          { key: 'e', icono: Building2, etiqueta: 'En los edificios', valor: cuenta('e'), tono: cuenta('e') ? 'rojo' : 'ok', onClick: () => navigate('/edificios') },
          { key: 'r', icono: Mail, etiqueta: 'Datos por corregir', valor: cuenta('r'), tono: cuenta('r') ? 'ambar' : 'ok' },
        ]} />
      )}

      {fila.length > 1 && (
        <Seccion icono={ListTodo} titulo="Lo que sigue" contador={fila.length - 1} ayuda="Termina lo de arriba primero. «Ahora no» lo manda al final.">
          <div className="ui-lista">
            {fila.slice(1, verTodo ? undefined : SIGUIENTES).map(x => (
              <div key={x.key} className="pend-fila">
                <FilaFicha onClick={x.ir} icono={<x.Icono size={16} />} titulo={x.titulo} detalle={[x.origen, x.detalle].filter(Boolean).join(' · ')}>
                  <Indicador tono={x.tono}>{x.etiqueta}</Indicador>
                </FilaFicha>
                {x.tarea && puedeEditar && <button className="btn btn-ghost btn-sm" title="Marcar hecha" onClick={() => marcarHecha(x)}><CheckCircle2 size={14} /></button>}
                <button className="btn btn-ghost btn-sm" title="Ahora no" onClick={() => setSaltados(s => [...s.filter(k => k !== x.key), x.key])}><SkipForward size={14} /></button>
              </div>
            ))}
          </div>
          {fila.length - 1 > SIGUIENTES && (
            <button className="btn btn-ghost btn-sm" onClick={() => setVerTodo(v => !v)}>
              {verTodo ? 'Ver menos' : `Ver ${fila.length - 1 - SIGUIENTES} más`}
            </button>
          )}
        </Seccion>
      )}
    </Pagina>
  );
}
