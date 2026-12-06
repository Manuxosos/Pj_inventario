import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2, ArrowRight, Clock, Mail, ShieldCheck, CheckSquare, Route as RouteIcon,
  SkipForward, PartyPopper, ChevronDown, MapPin, Users,
  Ticket, Armchair, ClipboardList, Ban, LayoutDashboard, Wallet, Building2, RefreshCw, Layers,
} from 'lucide-react';
import EdificioIso from './EdificioIso';
import {
  getTareas, updateTarea, getAgentesEdificios, getAlertasRegistro,
  getSeguridadAcciones, getSeguridadProcedimientos,
} from '../api';
import './Hoy.css';
import { itemsAlertas } from '../alertasRegistro';

// Pantalla "Hoy": la entrada al sistema. En vez de un menú de módulos, junta
// lo pendiente de todos lados (tareas, alertas de Correos, plan de Seguridad),
// lo ordena por urgencia y muestra solo TRES focos: Ahora, Luego, Después.
// Cada foco lleva su guía (el proceso que explica cómo se hace) y abajo el
// mapa de edificios marca dónde hay cosas pendientes.

const POSICIONES = [
  { key: 'ahora',   label: 'Ahora' },
  { key: 'luego',   label: 'Luego' },
  { key: 'despues', label: 'Después' },
];

// Palabras de un foco → palabras del título del proceso que lo explica
const GUIAS = [
  [/audio|aud[ií]fono|micr[oó]fono|sonido|diadema|headset/i, /audio/i],
  [/internet|wi-?fi|\bred\b|conect|vpn|cable|ping|lent/i, /conectividad/i],
  [/entreg|aprovision|laptop nueva|equipo nuevo|ingreso|onboard|alta de/i, /aprovisionamiento|entrega/i],
  [/instal|aplicativ|software|programa|configur/i, /aplicativos/i],
  [/seguridad|incidente|phishing|virus|malware|hacke|filtraci/i, /incidentes de seguridad/i],
];

const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function saludo() {
  const h = new Date().getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}

function cuandoVence(fecha) {
  if (!fecha) return null;
  const f = fecha.slice(0, 10), hoy = hoyISO();
  if (f < hoy) return { txt: 'Vencida', tono: 'rojo' };
  if (f === hoy) return { txt: 'Vence hoy', tono: 'ambar' };
  const dias = Math.round((new Date(f) - new Date(hoy)) / 86400000);
  return { txt: dias === 1 ? 'Vence mañana' : `En ${dias} días`, tono: dias <= 3 ? 'ambar' : 'neutro' };
}

// Puntaje de urgencia de una tarea: vencida > hoy > en curso > con fecha cerca > resto
function puntajeTarea(t, miId) {
  const f = t.fecha_limite?.slice(0, 10), hoy = hoyISO();
  let p = 40;
  if (f && f < hoy) p = 100;
  else if (f === hoy) p = 90;
  else if (t.estado === 'En curso') p = 75;
  else if (f) p = 70 - Math.min(20, Math.round((new Date(f) - new Date(hoy)) / 86400000));
  if (miId && t.asignado_id === miId) p += 5;
  return p;
}

// Todos los módulos, ordenados por para qué sirven. Es el mismo orden del menú.
const GRUPOS_MODULOS = [
  { titulo: 'Atender', tono: 'ambar', modulos: [
    { to: '/tareas', Icono: CheckSquare, nombre: 'Tareas', desc: 'Lo que hay que hacer' },
    { to: '/tickets', Icono: Ticket, nombre: 'Tickets', desc: 'Pedidos y problemas' },
  ] },
  { titulo: 'Lo que cuidamos', tono: 'cian', modulos: [
    { to: '/edificios', Icono: Armchair, nombre: 'Edificios y agentes', desc: 'Edificio, piso, mesa y agente' },
    { to: '/inventario', Icono: ClipboardList, nombre: 'Inventario', desc: 'Equipos y su estado' },
    { to: '/correos', Icono: Mail, nombre: 'Correos', desc: 'Cuentas y dominios', solo: 'super' },
    { to: '/bajas', Icono: Ban, nombre: 'Bajas', desc: 'Equipos dados de baja' },
  ] },
  { titulo: 'Controlar', tono: 'verde', modulos: [
    { to: '/dashboard', Icono: LayoutDashboard, nombre: 'Dashboard', desc: 'Números del parque' },
    { to: '/gastos', Icono: Wallet, nombre: 'Gastos', desc: 'Compras y costos' },
    { to: '/gobernanza/riesgos', Icono: ShieldCheck, nombre: 'Riesgos y controles', desc: 'Riesgos, controles y evidencia', solo: 'admin' },
    { to: '/usuarios', Icono: Users, nombre: 'Usuarios', desc: 'Accesos al sistema', solo: 'admin' },
  ] },
  { titulo: 'Cómo se hace', tono: 'morado', modulos: [
    { to: '/gobernanza', Icono: Layers, nombre: 'Gobernanza', desc: 'Organización, políticas y riesgos', solo: 'admin' },
    { to: '/gobernanza/procesos', Icono: RouteIcon, nombre: 'Procesos', desc: 'Guías paso a paso', solo: 'admin' },
  ] },
];

export default function Hoy({ userInfo, rol, esAdmin, puedeCorreos, refresh, showToast, edificioNombre, onCambiarEdificio }) {
  const navigate = useNavigate();
  const puedeEditar = rol === 'admin' || rol === 'it';
  const [tareas, setTareas] = useState(null);
  const [edificios, setEdificios] = useState([]);
  const [alertasReg, setAlertasReg] = useState(null);
  const [accionesSeg, setAccionesSeg] = useState([]);
  const [procesos, setProcesos] = useState([]);
  const [saltados, setSaltados] = useState([]);   // claves movidas al final por "Ahora no"
  const [cerradas, setCerradas] = useState(0);    // tareas cerradas desde esta pantalla

  const cargar = useCallback(() => {
    getTareas().then(setTareas).catch(() => setTareas([]));
    getAgentesEdificios().then(setEdificios).catch(() => {});
    if (puedeEditar) getAlertasRegistro().then(setAlertasReg).catch(() => {});
    if (esAdmin) {
      getSeguridadAcciones().then(setAccionesSeg).catch(() => {});
      getSeguridadProcedimientos().then(setProcesos).catch(() => {});
    }
  }, [esAdmin, puedeEditar]);

  useEffect(() => { cargar(); }, [cargar, refresh]);

  const guiaDe = useCallback((texto) => {
    for (const [foco, titulo] of GUIAS) {
      if (foco.test(texto)) {
        const p = procesos.find(pr => titulo.test(pr.titulo));
        if (p) return p;
      }
    }
    return null;
  }, [procesos]);

  const nombreEdificio = useCallback(
    (id) => edificios.find(e => e.id === id)?.nombre || '',
    [edificios]
  );

  // Todo lo pendiente, de todos los módulos, en una sola fila ordenada
  const pendientes = useMemo(() => {
    const lista = [];
    for (const t of tareas || []) {
      if (t.estado === 'Finalizado' || t.estado === 'Cancelado') continue;
      const lugar = [nombreEdificio(t.edificio_id), t.piso].filter(Boolean).join(' · ');
      lista.push({
        key: `t${t.id}`, tipo: 'tarea', Icono: CheckSquare, modulo: 'Tareas',
        titulo: t.titulo, detalle: t.descripcion, lugar,
        vence: cuandoVence(t.fecha_limite), estado: t.estado,
        responsable: t.asignado_nombre, puntaje: puntajeTarea(t, userInfo?.id),
        guia: guiaDe(`${t.titulo} ${t.descripcion || ''}`), tarea: t,
        ir: () => navigate('/tareas'),
      });
    }
    // Datos que rompen la correlación (correo sin agente ubicado, etc.)
    for (const x of itemsAlertas(alertasReg)) {
      lista.push({
        key: `reg-${x.key}`, tipo: 'correos', Icono: Mail, modulo: 'Datos por corregir',
        titulo: x.titulo, detalle: x.detalle,
        puntaje: x.tono === 'rojo' ? 80 : 60,
        ir: () => navigate(puedeCorreos ? `/correos?revisor=${x.sec}` : '/edificios'),
      });
    }
    const ahora = accionesSeg.filter(a => !a.completado && a.fase === 'ahora');
    if (ahora.length) {
      lista.push({
        key: 'seg-ahora', tipo: 'seguridad', Icono: ShieldCheck, modulo: 'Seguridad',
        titulo: `${ahora.length} ${ahora.length === 1 ? 'acción de seguridad' : 'acciones de seguridad'} para ahora`,
        detalle: ahora[0].descripcion, puntaje: 65,
        guia: guiaDe('incidente de seguridad'),
        ir: () => navigate('/gobernanza/riesgos'),
      });
    }
    lista.sort((a, b) => b.puntaje - a.puntaje);
    // "Ahora no": lo saltado pasa al final, en el orden en que se saltó
    const normales = lista.filter(x => !saltados.includes(x.key));
    const alFinal = saltados.map(k => lista.find(x => x.key === k)).filter(Boolean);
    return [...normales, ...alFinal];
  }, [tareas, alertasReg, accionesSeg, saltados, guiaDe, nombreEdificio, navigate, userInfo, puedeCorreos]);

  const focos = pendientes.slice(0, 3);
  const resto = pendientes.slice(3);

  const pendientesPorEdificio = useMemo(() => {
    const m = new Map();
    for (const t of tareas || []) {
      if (t.estado === 'Finalizado' || t.estado === 'Cancelado' || t.edificio_id == null) continue;
      m.set(t.edificio_id, (m.get(t.edificio_id) || 0) + 1);
    }
    return m;
  }, [tareas]);

  const marcarHecha = async (item) => {
    const t = item.tarea;
    try {
      await updateTarea(t.id, { ...t, estado: 'Finalizado', fecha_limite: t.fecha_limite?.slice(0, 10) || null });
      setCerradas(c => c + 1);
      setTareas(ts => ts.map(x => (x.id === t.id ? { ...x, estado: 'Finalizado' } : x)));
      showToast?.('Listo, una menos');
    } catch {
      showToast?.('No se pudo marcar como hecha', 'error');
    }
  };

  const ahoraNo = (key) => setSaltados(s => [...s.filter(k => k !== key), key]);
  const abrirGuia = (proc) => navigate('/gobernanza/procesos', { state: { proc: proc.id } });

  const fecha = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  const nombre = (userInfo?.nombre || userInfo?.usuario || '').split(' ')[0];

  return (
    <div className="hoy">
      <header className="hoy-cabecera">
        <div>
          <p className="hoy-fecha">{fecha}</p>
          <h2>{saludo()}{nombre ? `, ${nombre}` : ''}</h2>
          {onCambiarEdificio && (
            <button className="hoy-edificio-actual" onClick={onCambiarEdificio} title="Cambiar de edificio">
              <Building2 size={14} /> {edificioNombre || 'Todos los edificios'} <RefreshCw size={12} />
            </button>
          )}
        </div>
        <div className="hoy-resumen" aria-live="polite">
          <span><b>{pendientes.length}</b> pendientes</span>
          {cerradas > 0 && <span className="hoy-cerradas"><CheckCircle2 size={14} /> {cerradas} cerradas hoy</span>}
        </div>
      </header>

      <section aria-labelledby="hoy-focos-t">
        <h3 id="hoy-focos-t" className="hoy-titulo">Tus focos — uno a la vez</h3>
        {tareas === null ? (
          <p className="hoy-vacio">Cargando…</p>
        ) : focos.length === 0 ? (
          <div className="card hoy-libre">
            <PartyPopper size={28} />
            <div><b>Nada pendiente</b><p>No hay tareas abiertas ni alertas. Buen momento para revisar un proceso.</p></div>
          </div>
        ) : (
          <div className="hoy-focos">
            {focos.map((f, i) => {
              const pos = POSICIONES[i];
              const Icono = f.Icono;
              return (
                <article key={f.key} className={`card hoy-foco hoy-foco-${pos.key}`}>
                  <div className="hoy-foco-top">
                    <span className={`hoy-pos hoy-pos-${pos.key}`}>{pos.label}</span>
                    <span className="hoy-modulo"><Icono size={13} /> {f.modulo}</span>
                  </div>
                  <h4>{f.titulo}</h4>
                  {f.detalle && <p className="hoy-detalle">{f.detalle}</p>}
                  <ul className="hoy-meta">
                    {f.lugar && <li><MapPin size={13} /> {f.lugar}</li>}
                    {f.vence && <li className={`hoy-vence-${f.vence.tono}`}><Clock size={13} /> {f.vence.txt}</li>}
                    {f.responsable && <li><Users size={13} /> {f.responsable}</li>}
                  </ul>
                  {f.guia && (
                    <button className="hoy-guia" onClick={() => abrirGuia(f.guia)}>
                      <RouteIcon size={14} />
                      <span><small>Cómo se hace</small>{f.guia.titulo.replace(/^Procedimiento:\s*/i, '')}</span>
                      <ArrowRight size={14} />
                    </button>
                  )}
                  <div className="hoy-acciones">
                    {f.tipo === 'tarea' && puedeEditar && (
                      <button className="btn btn-primary" onClick={() => marcarHecha(f)}><CheckCircle2 size={14} /> Hecho</button>
                    )}
                    <button className="btn btn-secondary" onClick={f.ir}>Abrir <ArrowRight size={14} /></button>
                    {pendientes.length > 1 && (
                      <button className="btn btn-ghost btn-sm hoy-ahorano" onClick={() => ahoraNo(f.key)} title="Mandar al final de la fila">
                        <SkipForward size={13} /> Ahora no
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {resto.length > 0 && (
          <details className="card hoy-resto">
            <summary><ChevronDown size={14} /> Hay {resto.length} más en la fila (no hace falta verlas ahora)</summary>
            <ol>
              {resto.map(r => (
                <li key={r.key}>
                  <button onClick={r.ir}>
                    <r.Icono size={13} /> <span>{r.titulo}</span>
                    {r.vence && <em className={`hoy-vence-${r.vence.tono}`}>{r.vence.txt}</em>}
                  </button>
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>

      <section aria-labelledby="hoy-modulos-t">
        <h3 id="hoy-modulos-t" className="hoy-titulo">Módulos</h3>
        <div className="hoy-modulos">
          {GRUPOS_MODULOS.map(g => {
            const visibles = g.modulos.filter(m => !m.solo || (m.solo === 'admin' ? esAdmin : puedeCorreos));
            if (!visibles.length) return null;
            return (
              <div key={g.titulo} className={`hoy-grupo hoy-grupo-${g.tono}`}>
                <p className="hoy-grupo-t">{g.titulo}</p>
                <div className="hoy-grupo-mods">
                  {visibles.map(m => (
                    <button key={m.to} className="card hoy-mod" onClick={() => navigate(m.to, m.to === '/inventario' ? { state: { filtros: null } } : undefined)}>
                      <span className="hoy-mod-icono"><m.Icono size={22} /></span>
                      <b>{m.nombre}</b>
                      <small>{m.desc}</small>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {edificios.length > 0 && (
        <section aria-labelledby="hoy-mapa-t">
          <h3 id="hoy-mapa-t" className="hoy-titulo">Dónde está pasando</h3>
          <div className="hoy-mapa">
            {edificios.map(ed => {
              const n = pendientesPorEdificio.get(ed.id) || 0;
              return (
                <button key={ed.id} className={`card hoy-edificio ${n ? 'con-pendientes' : ''}`} onClick={() => navigate(`/edificios/${ed.id}`)}>
                  {n > 0 && <span className="hoy-badge" aria-label={`${n} pendientes`}>{n}</span>}
                  <EdificioIso nombre={ed.nombre} pisos={ed.pisos.length || 1} size={96} activo={n > 0} />
                  <b>{ed.nombre}</b>
                  <small>{ed.agentes} agentes · {ed.pisos.length} pisos</small>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
