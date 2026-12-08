// Flujos guiados del ciclo de vida de un equipo: Asignar a un agente,
// Devolver a bodega, Enviar a reparación, Registrar resultado y Dar de baja.
// Cada uno es una acción del servidor (/api/inventario/...) que deja su
// historial en el equipo y en la ficha del agente.
import { useState, useEffect, useMemo } from 'react';
import { Search } from 'lucide-react';
import { FlujoGuiado, Indicador } from '../ui';
import SelectorAgente from '../SelectorAgente';
import { getAgentesRegistro, getInventario, asignarEquipo, devolverEquipo, enviarAReparacion, registrarReparacion, darDeBajaEquipo } from '../../api';
import { MOTIVOS_REPARACION, MOTIVOS_DEVOLUCION, MOTIVOS_BAJA, cicloDe, tituloEquipo, tieneResponsable, hoyLocal, errorDe, textoDias } from './equipo';
import { IconoEquipo } from './FilaEquipo';
import './inventario.css';

const nombreEquipo = (eq) => `${eq.id_activo || 'Sin ID'} · ${tituloEquipo(eq)}`;
const nombreAgente = (eq) => eq.agente || String(eq.responsable || '').trim() || 'nadie';

function Opciones({ opciones, valor, onElegir, nombre }) {
  return (
    <div className="inv-opciones" role="radiogroup" aria-label={nombre}>
      {opciones.map(o => {
        const [v, label, ayuda] = Array.isArray(o) ? o : [o, o];
        return (
          <button key={v} type="button" role="radio" aria-checked={valor === v} className={`inv-opcion ${valor === v ? 'activa' : ''}`} onClick={() => onElegir(v)}>
            <b>{label}</b>{ayuda && <small>{ayuda}</small>}
          </button>
        );
      })}
    </div>
  );
}

function Nota({ valor, onCambio, placeholder = 'Opcional: algo que el próximo deba saber' }) {
  return (
    <div className="form-group">
      <label className="form-label">Nota</label>
      <textarea className="form-input" rows={3} value={valor} onChange={e => onCambio(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

function Resumen({ filas, aviso }) {
  return (
    <div className="inv-resumen">
      <dl>{filas.filter(Boolean).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>
      {aviso && <p className="inv-aviso">{aviso}</p>}
    </div>
  );
}

// Elegir un equipo disponible (cuando el agente ya está elegido)
function ElegirEquipo({ elegido, onElegir }) {
  const [lista, setLista] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    let vivo = true;
    getInventario().then(l => vivo && setLista(l.filter(e => cicloDe(e) === 'bodega'))).catch(() => vivo && setLista([]));
    return () => { vivo = false; };
  }, []);
  const filtrados = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (lista || []).filter(e => !s || [e.id_activo, e.numero_serie, e.marca_modelo, e.piso].some(x => String(x || '').toLowerCase().includes(s)));
  }, [lista, q]);
  if (!lista) return <div className="skeleton-bar" style={{ height: 80, borderRadius: 10 }} />;
  if (!lista.length) return <p className="ui-ayuda">No hay equipos disponibles en bodega. Devuelve o registra uno primero.</p>;
  return (
    <div className="inv-elegir">
      <label className="sa-buscar"><Search size={14} />
        <input className="form-input" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="ID de activo, serie o modelo" />
      </label>
      <div className="inv-elegir-lista">
        {filtrados.map(e => (
          <button key={e.id} type="button" className={`inv-opcion inv-opcion-fila ${elegido?.id === e.id ? 'activa' : ''}`} onClick={() => onElegir(e)}>
            <IconoEquipo tipo={e.tipo} />
            <span><b>{nombreEquipo(e)}</b><small>{[e.numero_serie && `S/N ${e.numero_serie}`, e.ram, e.piso].filter(Boolean).join(' · ')}</small></span>
          </button>
        ))}
        {!filtrados.length && <p className="ui-ayuda">Ningún equipo disponible coincide.</p>}
      </div>
    </div>
  );
}

// Elegir al agente con el selector del registro
function ElegirAgente({ agente, onElegir }) {
  const [registro, setRegistro] = useState(null);
  useEffect(() => {
    let vivo = true;
    getAgentesRegistro().then(r => vivo && setRegistro(r)).catch(() => vivo && setRegistro({ agentes: [], equipos: [] }));
    return () => { vivo = false; };
  }, []);
  if (!registro) return <div className="skeleton-bar" style={{ height: 60, borderRadius: 10 }} />;
  // Solo se ofrecen agentes que pueden recibir equipos
  const agentes = registro.agentes.filter(a => !['candidato', 'no_tomado'].includes(a.estado));
  return (
    <SelectorAgente agentes={agentes} equipos={registro.equipos} agente={agente} autoFocus
      onElegir={(a) => onElegir(a)}
      onRegistrado={async (nuevo) => { const r = await getAgentesRegistro(); setRegistro(r); onElegir(r.agentes.find(a => a.id === nuevo.id) || nuevo); }} />
  );
}

export default function FlujoEquipo({ tipo, equipo, agente: agenteFijo, onCerrar, onHecho, showToast }) {
  const [eq, setEq] = useState(equipo || null);
  const [agente, setAgente] = useState(agenteFijo || null);
  const [motivo, setMotivo] = useState('');
  const [nota, setNota] = useState('');
  const [opcion, setOpcion] = useState(null);
  const [fecha, setFecha] = useState(hoyLocal);

  const ejecutar = async (fn, mensaje) => {
    try {
      await fn();
      onHecho?.(mensaje);
    } catch (e) {
      showToast?.(errorDe(e), 'error');
    }
  };
  const notaCon = (extra) => [extra, nota.trim()].filter(Boolean).join(' · ');

  const pasoNota = (titulo = 'Nota', placeholder) => ({ titulo, render: () => <Nota valor={nota} onCambio={setNota} placeholder={placeholder} /> });

  // ── Asignar a un agente ──
  if (tipo === 'asignar') {
    const pasos = agenteFijo
      ? [{ titulo: 'Equipo', valido: !!eq, render: () => <><p className="ui-ayuda">¿Qué equipo de bodega recibe {agenteFijo.nombre}?</p><ElegirEquipo elegido={eq} onElegir={setEq} /></> }]
      : [{ titulo: 'Agente', valido: !!agente, render: () => (
          <>
            <p className="ui-ayuda">¿Quién recibe {nombreEquipo(eq)}?{tieneResponsable(eq) ? ` Hoy lo tiene ${nombreAgente(eq)}: se le retira.` : ''}</p>
            <ElegirAgente agente={agente} onElegir={setAgente} />
          </>
        ) }];
    return (
      <FlujoGuiado titulo={agenteFijo ? `Asignar equipo a ${agenteFijo.nombre}` : 'Asignar a un agente'} onCerrar={onCerrar}
        pasos={[...pasos, pasoNota('Nota', 'Ej: con cargador y mouse')]} textoFinal="Asignar"
        resumen={() => <Resumen filas={[['Equipo', eq && nombreEquipo(eq)], ['Agente', agente?.nombre], tieneResponsable(eq || {}) && ['Se le retira a', nombreAgente(eq)], ['Estado', 'En uso'], nota && ['Nota', nota]]} />}
        onFinalizar={() => ejecutar(() => asignarEquipo(eq.id, { persona_id: agente.id, nota: nota.trim() }), `${eq.id_activo || 'Equipo'} asignado a ${agente.nombre}`)} />
    );
  }

  // ── Devolver a bodega ──
  if (tipo === 'devolver') {
    const aBodega = opcion !== 'piso';
    return (
      <FlujoGuiado titulo="Devolver a bodega" onCerrar={onCerrar} textoFinal="Devolver"
        pasos={[
          { titulo: 'Motivo', valido: !!motivo, render: () => (
            <><p className="ui-ayuda">{nombreAgente(eq)} devuelve {nombreEquipo(eq)}. ¿Por qué?</p>
              <Opciones nombre="Motivo" opciones={MOTIVOS_DEVOLUCION} valor={motivo} onElegir={setMotivo} /></>
          ) },
          { titulo: 'Destino', render: () => (
            <><Opciones nombre="Destino" valor={aBodega ? 'bodega' : 'piso'} onElegir={setOpcion}
              opciones={[['bodega', 'A bodega', equipo?.tiene_bodega === false ? 'Este edificio no tiene bodega en su catálogo de pisos: queda en su piso' : 'Queda disponible en la bodega del edificio'],
                ['piso', 'Queda en su piso', `Disponible en ${eq?.piso || 'su piso'}`]]} />
              <Nota valor={nota} onCambio={setNota} /></>
          ) },
        ]}
        resumen={() => <Resumen filas={[['Equipo', nombreEquipo(eq)], ['Lo devuelve', nombreAgente(eq)], ['Motivo', motivo], ['Queda', aBodega ? 'Disponible en bodega' : `Disponible en ${eq.piso || 'su piso'}`], nota && ['Nota', nota]]}
          aviso={eq.estado === 'En revisión' ? 'El equipo sigue en reparación: al repararse quedará disponible.' : null} />}
        onFinalizar={() => ejecutar(() => devolverEquipo(eq.id, { nota: notaCon(motivo), a_bodega: aBodega }), `${eq.id_activo || 'Equipo'} devuelto${aBodega ? ' a bodega' : ''}`)} />
    );
  }

  // ── Enviar a reparación ──
  if (tipo === 'reparacion') {
    const conAgente = tieneResponsable(eq);
    const quitar = opcion === 'quitar';
    return (
      <FlujoGuiado titulo="Enviar a reparación" onCerrar={onCerrar} textoFinal="Enviar a reparación"
        pasos={[
          { titulo: 'Motivo', valido: !!motivo, render: () => (
            <><p className="ui-ayuda">¿Qué le pasa a {nombreEquipo(eq)}?</p>
              <Opciones nombre="Motivo" opciones={MOTIVOS_REPARACION} valor={motivo} onElegir={setMotivo} />
              <Nota valor={nota} onCambio={setNota} placeholder="Opcional: qué se probó, quién lo repara, ticket…" /></>
          ) },
          ...(conAgente ? [{ titulo: 'Agente', render: () => (
            <Opciones nombre="Agente" valor={quitar ? 'quitar' : 'mantener'} onElegir={setOpcion}
              opciones={[['mantener', `Sigue asignado a ${nombreAgente(eq)}`, 'Al repararse vuelve a sus manos'],
                ['quitar', 'Se le retira', 'Al repararse queda disponible en bodega (puedes asignarle otro mientras)']]} />
          ) }] : []),
        ]}
        resumen={() => <Resumen filas={[['Equipo', nombreEquipo(eq)], ['Motivo', motivo], conAgente && ['Agente', quitar ? `Se le retira a ${nombreAgente(eq)}` : `Sigue con ${nombreAgente(eq)}`], ['Estado', 'En revisión'], nota && ['Nota', nota]]} />}
        onFinalizar={() => ejecutar(() => enviarAReparacion(eq.id, { motivo, nota: nota.trim(), quitar_agente: quitar }), `${eq.id_activo || 'Equipo'} enviado a reparación`)} />
    );
  }

  // ── Registrar resultado de la reparación ──
  if (tipo === 'resultado') {
    const sinArreglo = opcion === 'baja';
    const conAgente = tieneResponsable(eq);
    return (
      <FlujoGuiado titulo="Registrar resultado de la reparación" onCerrar={onCerrar} textoFinal={sinArreglo ? 'Dar de baja' : 'Registrar'}
        pasos={[
          { titulo: 'Resultado', valido: !!opcion, render: () => (
            <><p className="ui-ayuda">{nombreEquipo(eq)} está en reparación {textoDias(eq.dias_estado)}{eq.estado_nota ? ` (${eq.estado_nota})` : ''}.</p>
              <Opciones nombre="Resultado" valor={opcion} onElegir={setOpcion}
                opciones={[['reparado', 'Quedó reparado', conAgente ? `Vuelve a ${nombreAgente(eq)}` : 'Queda disponible en bodega'],
                  ['baja', 'No tiene reparación', 'Se da de baja y sale del inventario']]} /></>
          ) },
          sinArreglo
            ? { titulo: 'Baja', valido: !!motivo, render: () => (
                <><Opciones nombre="Motivo de la baja" opciones={MOTIVOS_BAJA} valor={motivo} onElegir={setMotivo} />
                  <Nota valor={nota} onCambio={setNota} placeholder="Ej: placa madre quemada, no conviene repararla" /></>
              ) }
            : pasoNota('Detalle', 'Ej: se cambió la batería'),
        ]}
        resumen={() => <Resumen filas={[['Equipo', nombreEquipo(eq)], ['Resultado', sinArreglo ? 'Sin reparación: dar de baja' : 'Reparado'],
          sinArreglo ? ['Motivo', motivo] : ['Queda', conAgente ? `En uso por ${nombreAgente(eq)}` : 'Disponible en bodega'], nota && ['Nota', nota]]}
          aviso={sinArreglo ? 'La baja retira el equipo del inventario activo. Solo un administrador puede deshacerla.' : null} />}
        onFinalizar={() => ejecutar(
          () => sinArreglo ? darDeBajaEquipo(eq.id, { motivo, nota: notaCon('Sin reparación') }) : registrarReparacion(eq.id, { resultado: 'reparado', nota: nota.trim() }),
          sinArreglo ? `${eq.id_activo || 'Equipo'} dado de baja` : `${eq.id_activo || 'Equipo'} reparado`)} />
    );
  }

  // ── Dar de baja ──
  return (
    <FlujoGuiado titulo="Dar de baja el equipo" onCerrar={onCerrar} textoFinal="Dar de baja"
      pasos={[
        { titulo: 'Motivo', valido: !!motivo, render: () => (
          <><p className="ui-ayuda">{nombreEquipo(eq)} sale del inventario activo y queda en «De baja».</p>
            <Opciones nombre="Motivo" opciones={MOTIVOS_BAJA} valor={motivo} onElegir={setMotivo} />
            <Nota valor={nota} onCambio={setNota} placeholder="Ej: se cayó y no enciende más" /></>
        ) },
        { titulo: 'Fecha', valido: !!fecha, render: () => (
          <div className="form-group">
            <label className="form-label">Fecha de la baja</label>
            <input type="date" className="form-input" value={fecha} max={hoyLocal()} onChange={e => setFecha(e.target.value)} />
          </div>
        ) },
      ]}
      resumen={() => <Resumen filas={[['Equipo', nombreEquipo(eq)], tieneResponsable(eq) && ['Lo tenía', nombreAgente(eq)], ['Motivo', motivo], ['Fecha', fecha], nota && ['Nota', nota]]}
        aviso={<>Sale del inventario activo. {tieneResponsable(eq) && <Indicador tono="ambar">Recupera el equipo de {nombreAgente(eq)}</Indicador>} Solo un administrador puede deshacer la baja.</>} />}
      onFinalizar={() => ejecutar(() => darDeBajaEquipo(eq.id, { motivo, nota: nota.trim(), fecha }), `${eq.id_activo || 'Equipo'} dado de baja`)} />
  );
}
