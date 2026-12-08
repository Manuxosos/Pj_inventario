// Alta de un agente desde el recorrido Edificio › Piso › Mesa.
// El IT lo crea ya activo, en su lugar, con su correo y su dispositivo, en un
// solo flujo. Al guardar, el servidor abre el ticket "Asignar credenciales
// CRM, CROCO y VOISO". Si el correo quedó pendiente, el ticket espera: se
// abre solo (y avisa por Telegram) cuando el IT carga el correo en Correos.
import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Search, PackageCheck, PackagePlus, PackageX, AlertTriangle, IdCard, MailCheck, MailQuestion } from 'lucide-react';
import { FlujoGuiado, Indicador } from './ui';
import CampoCatalogo from './CampoCatalogo';
import { getFichaCatalogos, getInventario, crearAgente, buscarAntecedente } from '../api';
import { TIPOS_EQUIPO, tituloEquipo } from './inventario/equipo';
import { IconoEquipo } from './inventario/FilaEquipo';
import { rutaAgente } from '../recorrido';
import { errorDe } from '../fichaAgente';
import { nombrePropio, soloLetras, limpiarDocumento, documentoValido, SOLO_NUMEROS, limpiarCorreo, correoValido as correoBienEscrito } from '../validar';
import './FichaAgente.css';
import './inventario/inventario.css';
import './SelectorAgente.css';
import './AltaAgente.css';

const NUEVO_VACIO = { tipo: 'LAP', marca_modelo: '', numero_serie: '', procesador: '', ram: '', disco_duro: '', so: '' };
const ACCESORIOS = [['cargador', 'Cargador'], ['mouse', 'Mouse'], ['audifonos', 'Audífonos']];
const nombreEquipo = (eq) => `${eq.id_activo || 'Sin ID'} · ${tituloEquipo(eq)}`;

// "Esta persona ya pasó por la empresa…": el documento ya tiene ficha
function AvisoAntecedente({ a }) {
  return (
    <div className="aa-aviso aa-aviso-rojo" role="alert">
      <AlertTriangle size={16} />
      <span>
        <b>Esta persona ya pasó por la empresa.</b> Su documento ya está en la ficha {a.codigo} {a.nombre_real || a.nombre}
        {a.estado_nombre && <> · {a.estado_nombre}</>}{a.motivo_nombre && <> · {a.motivo_nombre}</>}{a.edificio && <> · {a.edificio}</>}.
        {a.id != null && <> <Link to={rutaAgente(a.id)} className="aa-enlace"><IdCard size={13} /> Ver su ficha</Link></>}
      </span>
    </div>
  );
}

function Campo({ label, children, ancho }) {
  return (
    <label className={`form-group ${ancho ? 'full-width' : ''}`}>
      <span className="form-label">{label}</span>
      {children}
    </label>
  );
}

// Equipos del edificio sin agente y que no están en reparación
function ElegirDisponible({ edificioId, piso, elegido, onElegir }) {
  const [lista, setLista] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    let vivo = true;
    getInventario(edificioId)
      .then(l => vivo && setLista(l.filter(e => !e.persona_id && e.estado !== 'En revisión')))
      .catch(() => vivo && setLista([]));
    return () => { vivo = false; };
  }, [edificioId]);
  const filtrados = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (lista || [])
      .filter(e => !s || [e.id_activo, e.numero_serie, e.marca_modelo, e.piso].some(x => String(x || '').toLowerCase().includes(s)))
      // Primero los que ya están en su piso
      .sort((a, b) => (b.piso === piso) - (a.piso === piso));
  }, [lista, q, piso]);
  if (!lista) return <div className="skeleton-bar" style={{ height: 80, borderRadius: 10 }} />;
  if (!lista.length) return <p className="ui-ayuda">No hay equipos libres en este edificio. Registra uno nuevo.</p>;
  return (
    <div className="inv-elegir">
      <label className="sa-buscar"><Search size={14} />
        <input className="form-input" value={q} onChange={e => setQ(e.target.value)} placeholder="ID de activo, serie o modelo" />
      </label>
      <div className="inv-elegir-lista">
        {filtrados.map(e => (
          <button key={e.id} type="button" className={`inv-opcion inv-opcion-fila ${elegido?.id === e.id ? 'activa' : ''}`} onClick={() => onElegir(e)}>
            <IconoEquipo tipo={e.tipo} />
            <span><b>{nombreEquipo(e)}</b>
              <small>{[TIPOS_EQUIPO[e.tipo] || e.tipo, e.numero_serie && `S/N ${e.numero_serie}`, e.piso].filter(Boolean).join(' · ')}</small></span>
          </button>
        ))}
        {!filtrados.length && <p className="ui-ayuda">Ningún equipo libre coincide.</p>}
      </div>
    </div>
  );
}

// edificio: { id, nombre }; piso y mesa vienen precargados según el nivel
export default function AltaAgente({ edificio, piso: pisoInicial = '', mesa: mesaInicial = '', onCerrar, onCreado }) {
  const [cat, setCat] = useState(null);
  const [errorCat, setErrorCat] = useState('');
  const [f, setF] = useState({
    nombre_real: '', nombre: '', doc_tipo: 'cedula', doc_numero: '', jerarquia: 'Agente', area: '', team_leader_id: '',
    piso: pisoInicial || '', mesa: mesaInicial || '', nota: '',
  });
  const [modo, setModo] = useState(null); // 'elegir' | 'nuevo' | 'sin'
  const [equipo, setEquipo] = useState(null);
  const [nuevo, setNuevo] = useState(NUEVO_VACIO);
  const [acc, setAcc] = useState({ cargador: false, mouse: false, audifonos: false });
  const [correo, setCorreo] = useState({ modo: null, direccion: '' }); // modo: 'ahora' | 'pendiente'
  // Servicios que va a usar: no todos usan todos (vienen marcados los habituales)
  const [sistemas, setSistemas] = useState(['crm', 'croco', 'voiso']);
  const alternarSistema = (id) => setSistemas(l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]));
  const correoValido = correo.modo === 'pendiente' || (correo.modo === 'ahora' && correoBienEscrito(correo.direccion));
  const docOk = documentoValido(f.doc_tipo, f.doc_numero);
  // Qué le falta al paso "Persona" (no deja seguir hasta que esté bien)
  const SOLO_LETRAS = /^[\p{L}\s'’-]*$/u;
  const faltaPersona = [
    !cat && 'esperando las opciones',
    !nombrePropio(f.nombre_real).includes(' ') && 'nombre y apellido',
    !SOLO_LETRAS.test(f.nombre_real) && 'el nombre real solo lleva letras',
    !SOLO_LETRAS.test(f.nombre) && 'el nombre de uso solo lleva letras',
    !docOk && (SOLO_NUMEROS.has(f.doc_tipo) ? 'cédula: solo números (mínimo 5)' : 'documento: letras y números (mínimo 4)'),
    !correo.modo && 'elige qué pasa con el correo',
    correo.modo === 'ahora' && !correoValido && 'el correo debe ser nombre@dominio.com',
  ].filter(Boolean);
  const [antecedente, setAntecedente] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let vivo = true;
    getFichaCatalogos().then(c => vivo && setCat(c)).catch(() => vivo && setErrorCat('No se pudieron cargar las opciones'));
    return () => { vivo = false; };
  }, []);

  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }));
  const setN = (k) => (v) => setNuevo(x => ({ ...x, [k]: v }));
  const edId = Number(edificio.id);

  const pisos = useMemo(() => {
    const l = cat?.pisos?.[edId] || [];
    return f.piso && !l.includes(f.piso) ? [f.piso, ...l] : l;
  }, [cat, edId, f.piso]);
  const lideres = useMemo(() => {
    if (!cat) return [];
    const ofis = new Set(cat.oficinas.filter(o => o.edificio_id === edId).map(o => o.id));
    const propios = cat.lideres.filter(l => ofis.has(l.oficina_id));
    return propios.length ? propios : cat.lideres;
  }, [cat, edId]);
  const lider = lideres.find(l => l.id === Number(f.team_leader_id));
  const nombreDe = (lista, id) => (lista || []).find(x => x.id === id)?.nombre || id;

  const revisarDoc = async () => {
    if (f.doc_numero.replace(/[^0-9a-z]/gi, '').length < 4) { setAntecedente(null); return; }
    try { setAntecedente((await buscarAntecedente(f.doc_numero)).antecedente || null); } catch { setAntecedente(null); }
  };

  const datosEquipo = modo === 'elegir' && equipo ? { id: equipo.id }
    : modo === 'nuevo' ? { nuevo: Object.fromEntries(Object.entries(nuevo).map(([k, v]) => [k, String(v || '').trim()])) }
    : null;
  const textoEquipo = modo === 'elegir' && equipo ? nombreEquipo(equipo)
    : modo === 'nuevo' ? `Nuevo: ${[TIPOS_EQUIPO[nuevo.tipo], nuevo.marca_modelo, nuevo.numero_serie && `S/N ${nuevo.numero_serie}`].filter(Boolean).join(' · ')}`
    : 'Todavía no tiene equipo';
  const textoAcc = ACCESORIOS.filter(([k]) => acc[k]).map(([, l]) => l).join(', ') || 'Ninguno';

  const crear = async () => {
    setError('');
    try {
      const r = await crearAgente({
        edificio_id: edId, piso: f.piso, mesa: f.mesa.trim(),
        nombre_real: nombrePropio(f.nombre_real), nombre: nombrePropio(f.nombre), doc_tipo: f.doc_tipo, doc_numero: limpiarDocumento(f.doc_tipo, f.doc_numero),
        jerarquia: f.jerarquia, area: f.area, team_leader_id: f.team_leader_id ? Number(f.team_leader_id) : null, nota: f.nota.trim(),
        equipo: datosEquipo, accesorios: acc,
        correo: correo.modo === 'ahora' ? { modo: 'ahora', direccion: limpiarCorreo(correo.direccion) } : { modo: 'pendiente' },
        sistemas,
      });
      onCreado?.({ ...r, nombre: nombrePropio(f.nombre) || nombrePropio(f.nombre_real) });
    } catch (e) {
      setError(errorDe(e, 'No se pudo crear el agente'));
      if (e.response?.data?.antecedente) setAntecedente(e.response.data.antecedente);
    }
  };

  const cargando = !cat
    ? (errorCat ? <p className="form-error">{errorCat}</p> : <div className="skeleton-bar" style={{ height: 120, borderRadius: 10 }} />)
    : null;

  const pasos = [
    { titulo: 'Persona', valido: faltaPersona.length === 0, falta: faltaPersona, render: () => cargando || (
      <div className="fa-form">
        <Campo label="Nombre real (como en el documento)" ancho>
          <input className="form-input" autoFocus value={f.nombre_real} placeholder="Nombre y apellido" autoComplete="off"
            onChange={e => setF(x => ({ ...x, nombre_real: soloLetras(e.target.value) }))}
            onBlur={() => setF(x => ({ ...x, nombre_real: nombrePropio(x.nombre_real) }))} />
          {f.nombre_real.trim() && !nombrePropio(f.nombre_real).includes(' ') && <small className="form-error-txt">Escribe nombre y apellido</small>}
        </Campo>
        <Campo label="Nombre de uso (opcional)" ancho><input className="form-input" value={f.nombre} placeholder="Si se deja vacío, el nombre real" autoComplete="off"
          onChange={e => setF(x => ({ ...x, nombre: soloLetras(e.target.value) }))} onBlur={() => setF(x => ({ ...x, nombre: nombrePropio(x.nombre) }))} /></Campo>
        <Campo label="Tipo de documento">
          <select className="form-input" value={f.doc_tipo} onChange={e => setF(x => ({ ...x, doc_tipo: e.target.value, doc_numero: limpiarDocumento(e.target.value, x.doc_numero) }))}>{cat.tiposDocumento.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select>
        </Campo>
        <Campo label="Número de documento">
          <input className="form-input" value={f.doc_numero} maxLength={20} autoComplete="off"
            inputMode={SOLO_NUMEROS.has(f.doc_tipo) ? 'numeric' : 'text'} placeholder={SOLO_NUMEROS.has(f.doc_tipo) ? 'Solo números' : 'Letras y números'}
            onChange={e => setF(x => ({ ...x, doc_numero: limpiarDocumento(x.doc_tipo, e.target.value) }))} onBlur={revisarDoc} />
          {f.doc_numero && !docOk && <small className="form-error-txt">{SOLO_NUMEROS.has(f.doc_tipo) ? 'La cédula lleva solo números (mínimo 5)' : 'Mínimo 4 letras o números'}</small>}
        </Campo>
        {antecedente && <div className="full-width"><AvisoAntecedente a={antecedente} /></div>}
        <Campo label="Jerarquía">
          <select className="form-input" value={f.jerarquia} onChange={set('jerarquia')}>{cat.jerarquias.map(j => <option key={j.id} value={j.id}>{j.nombre}</option>)}</select>
        </Campo>
        <Campo label="Área (opcional)">
          <select className="form-input" value={f.area} onChange={set('area')}><option value="">Sin área</option>{cat.areas.map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}</select>
        </Campo>
        <Campo label="Team Leader (opcional)" ancho>
          <select className="form-input" value={f.team_leader_id} onChange={set('team_leader_id')}>
            <option value="">Sin Team Leader</option>
            {lideres.map(l => <option key={l.id} value={l.id}>{l.nombre} · {l.codigo}</option>)}
          </select>
        </Campo>
        <fieldset className="full-width aa-correo">
          <legend className="form-label">Correo corporativo (Zoho o Google)</legend>
          <div className="aa-modos" role="radiogroup" aria-label="Correo corporativo">
            <button type="button" role="radio" aria-checked={correo.modo === 'ahora'} className={`inv-opcion aa-modo ${correo.modo === 'ahora' ? 'activa' : ''}`}
              onClick={() => setCorreo(c => ({ ...c, modo: 'ahora' }))}>
              <MailCheck size={24} /><b>Ya tiene correo</b><small>Lo escribo ahora: credenciales arranca al instante</small>
            </button>
            <button type="button" role="radio" aria-checked={correo.modo === 'pendiente'} className={`inv-opcion aa-modo ${correo.modo === 'pendiente' ? 'activa' : ''}`}
              onClick={() => setCorreo(c => ({ ...c, modo: 'pendiente' }))}>
              <MailQuestion size={24} /><b>Lo creo después</b><small>Queda pendiente en Correos y en mis Pendientes</small>
            </button>
          </div>
          {correo.modo === 'ahora' && (
            <input className="form-input" type="email" autoComplete="off" value={correo.direccion} placeholder="nombre@dominio.com"
              aria-label="Correo corporativo" onChange={e => setCorreo(c => ({ ...c, direccion: e.target.value.replace(/\s/g, '') }))}
              onBlur={() => setCorreo(c => ({ ...c, direccion: limpiarCorreo(c.direccion) }))} />
          )}
          {correo.modo === 'ahora' && correo.direccion.trim() && !correoBienEscrito(correo.direccion) && <p className="form-error">Escribe el correo completo (nombre@dominio)</p>}
          {correo.modo === 'pendiente' && (
            <p className="ui-ayuda">El ticket de credenciales <b>espera</b> hasta que cargues el correo en Correos; recién ahí se avisa al encargado.</p>
          )}
        </fieldset>
        <fieldset className="aa-sistemas full-width">
          <legend className="form-label">Sistemas que va a usar</legend>
          <div className="aa-sistemas-lista">
            {(cat?.sistemas || []).filter(x => ['crm', 'croco', 'voiso', 'theatlant'].includes(x.id)).map(x => (
              <label key={x.id} className={`aa-sistema ${sistemas.includes(x.id) ? 'activo' : ''}`}>
                <input type="checkbox" checked={sistemas.includes(x.id)} onChange={() => alternarSistema(x.id)} /> {x.nombre}
              </label>
            ))}
          </div>
          <p className="ui-ayuda">Credenciales carga solo los marcados. {sistemas.length ? '' : 'Sin ninguno, no se abre ticket de credenciales.'}</p>
        </fieldset>
      </div>
    ) },
    { titulo: 'Lugar', valido: !!(cat && f.piso), falta: f.piso ? [] : ['elige el piso'], render: () => cargando || (
      <div className="fa-form">
        <Campo label="Edificio" ancho><input className="form-input" value={edificio.nombre} disabled /></Campo>
        <Campo label="Piso">
          <select className="form-input" value={f.piso} onChange={set('piso')}>
            <option value="">Elegir…</option>
            {pisos.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </Campo>
        {/* Mesa de la lista estándar (catálogo "Equipo / mesa"), no texto libre: así
            todas se llaman igual en el plano. Si falta, el admin la agrega ahí
            mismo y el IT pide que la agreguen. */}
        <Campo label="Mesa">
          <CampoCatalogo tipo="mesa" value={f.mesa} onChange={(v) => setF(x => ({ ...x, mesa: v || '' }))}
            placeholder="Sin mesa" ariaLabel="Mesa" contexto={`Alta en ${edificio.nombre}${f.piso ? ` · ${f.piso}` : ''}`} />
        </Campo>
        {!f.mesa.trim() && <p className="ui-ayuda full-width">Sin mesa queda en «Sin mesa» del piso. Puedes ponerla después en su ficha.</p>}
      </div>
    ) },
    { titulo: 'Dispositivo', valido: modo === 'sin' || (modo === 'elegir' && !!equipo) || (modo === 'nuevo' && !!nuevo.tipo && !!(nuevo.marca_modelo.trim() || nuevo.numero_serie.trim())),
      render: () => (
        <>
          <p className="ui-ayuda">¿Con qué equipo va a trabajar?</p>
          <div className="aa-modos" role="radiogroup" aria-label="Dispositivo">
            <button type="button" role="radio" aria-checked={modo === 'elegir'} className={`inv-opcion aa-modo ${modo === 'elegir' ? 'activa' : ''}`} onClick={() => setModo('elegir')}>
              <PackageCheck size={26} /><b>Elegir uno disponible</b><small>Un equipo libre de {edificio.nombre}</small>
            </button>
            <button type="button" role="radio" aria-checked={modo === 'nuevo'} className={`inv-opcion aa-modo ${modo === 'nuevo' ? 'activa' : ''}`} onClick={() => setModo('nuevo')}>
              <PackagePlus size={26} /><b>Registrar uno nuevo</b><small>Se agrega al inventario y queda asignado</small>
            </button>
          </div>
          <button type="button" className={`btn btn-ghost btn-sm aa-sin ${modo === 'sin' ? 'activa' : ''}`} aria-pressed={modo === 'sin'} onClick={() => setModo('sin')}>
            <PackageX size={14} /> Todavía no tiene equipo
          </button>

          {modo === 'elegir' && <ElegirDisponible edificioId={edId} piso={f.piso} elegido={equipo} onElegir={setEquipo} />}
          {modo === 'nuevo' && (
            <div className="fa-form">
              <Campo label="Tipo de dispositivo">
                <select className="form-input" value={nuevo.tipo} onChange={e => setN('tipo')(e.target.value)}>
                  {Object.entries(TIPOS_EQUIPO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Campo>
              <Campo label="Marca y modelo"><CampoCatalogo tipo="marca_modelo" value={nuevo.marca_modelo} onChange={setN('marca_modelo')} ariaLabel="Marca y modelo" contexto={`Equipo de ${f.nombre_real || 'agente nuevo'}`} /></Campo>
              <Campo label="Número de serie"><input className="form-input" value={nuevo.numero_serie} onChange={e => setN('numero_serie')(e.target.value)} /></Campo>
              <Campo label="Procesador"><CampoCatalogo tipo="procesador" value={nuevo.procesador} onChange={setN('procesador')} ariaLabel="Procesador" /></Campo>
              <Campo label="RAM"><CampoCatalogo tipo="ram" value={nuevo.ram} onChange={setN('ram')} ariaLabel="RAM" /></Campo>
              <Campo label="Disco"><CampoCatalogo tipo="disco" value={nuevo.disco_duro} onChange={setN('disco_duro')} ariaLabel="Disco" /></Campo>
              <Campo label="Sistema operativo"><CampoCatalogo tipo="so" value={nuevo.so} onChange={setN('so')} ariaLabel="Sistema operativo" /></Campo>
              <p className="ui-ayuda full-width">Basta con la marca y modelo o el número de serie; lo demás se puede completar después.</p>
            </div>
          )}
          {modo === 'sin' && (
            <div className="aa-aviso aa-aviso-ambar"><AlertTriangle size={16} /><span>Quedará <b>sin equipo</b> y aparecerá en rojo en «Qué falta aquí» hasta que se le asigne uno.</span></div>
          )}

          {modo && (
            <fieldset className="aa-accesorios">
              <legend className="form-label">Accesorios entregados</legend>
              {ACCESORIOS.map(([k, l]) => (
                <label key={k} className={`aa-check ${acc[k] ? 'activa' : ''}`}>
                  <input type="checkbox" checked={acc[k]} onChange={e => setAcc(x => ({ ...x, [k]: e.target.checked }))} /> {l}
                </label>
              ))}
            </fieldset>
          )}
        </>
      ) },
  ];

  return (
    <FlujoGuiado titulo="Nuevo agente" onCerrar={onCerrar} pasos={pasos} textoFinal="Crear agente" tituloResumen="Revisar y crear" onFinalizar={crear}
      resumen={() => (
        <div className="inv-resumen">
          <dl>
            <div><dt>Nombre real</dt><dd>{f.nombre_real}</dd></div>
            {f.nombre.trim() && <div><dt>Nombre de uso</dt><dd>{f.nombre}</dd></div>}
            <div><dt>Documento</dt><dd>{nombreDe(cat?.tiposDocumento, f.doc_tipo)} {f.doc_numero}</dd></div>
            <div><dt>Puesto</dt><dd>{[nombreDe(cat?.jerarquias, f.jerarquia), f.area && nombreDe(cat?.areas, f.area), lider && `TL ${lider.nombre}`].filter(Boolean).join(' · ')}</dd></div>
            <div><dt>Lugar</dt><dd>{[edificio.nombre, f.piso, f.mesa.trim() || 'Sin mesa'].join(' › ')}</dd></div>
            <div><dt>Dispositivo</dt><dd>{modo === 'sin' ? <Indicador tono="ambar">Todavía no tiene equipo</Indicador> : textoEquipo}</dd></div>
            <div><dt>Accesorios</dt><dd>{textoAcc}</dd></div>
            <div><dt>Sistemas</dt><dd>{sistemas.length ? (cat?.sistemas || []).filter(x => sistemas.includes(x.id)).map(x => x.nombre).join(' · ') : 'Ninguno'}</dd></div>
            <div><dt>Correo</dt><dd>{correo.modo === 'ahora' ? correo.direccion.trim() : <Indicador tono="ambar">Pendiente: lo creo después en Correos</Indicador>}</dd></div>
            <div><dt>Estado</dt><dd><Indicador tono="ok">Activo</Indicador></dd></div>
          </dl>
          <div className="form-group aa-nota">
            <label className="form-label">Nota (opcional)</label>
            <textarea className="form-input" rows={2} value={f.nota} onChange={set('nota')} placeholder="Algo que el encargado deba saber" />
          </div>
          {antecedente && <AvisoAntecedente a={antecedente} />}
          {error && <p className="form-error">{error}</p>}
          <p className="ui-ayuda aa-pie">
            {correo.modo === 'ahora'
              ? 'Al crear, se abre el ticket para que el encargado cargue sus credenciales de CRM, CROCO y VOISO, y se avisa por Telegram.'
              : 'Al crear, el ticket de credenciales queda esperando el correo. Cuando lo cargues en Correos se abre solo y se avisa por Telegram.'}
          </p>
        </div>
      )} />
  );
}
