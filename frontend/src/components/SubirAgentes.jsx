import { useState } from 'react';
import { Download, Upload, UserPlus, UserCog, Laptop, KeyRound } from 'lucide-react';
import { subirAgentesExcel } from '../api';
import { FlujoGuiado, TarjetasResumen, ListaPendientes } from './ui';
import './SubirAgentes.css';

// Subir agentes desde Excel: una fila = un agente con todo lo suyo (lugar,
// datos, correo, CRM, CROCO, Voiso, Theatlant y equipo). Primero se revisa
// (nada se guarda) y después se carga.
const errorDe = (e, txt) => e?.response?.data?.error || txt;

export default function SubirAgentes({ onCerrar, onHecho, showToast }) {
  const [archivo, setArchivo] = useState(null); // { nombre, base64 }
  const [previa, setPrevia] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  const leer = (file) => {
    if (!file) return;
    setPrevia(null); setError('');
    if (!/\.(xlsx|csv)$/i.test(file.name)) { setError('El archivo debe ser un Excel (.xlsx).'); return; }
    if (file.size > 700 * 1024) { setError('El archivo es muy grande (máximo 700 KB).'); return; }
    const r = new FileReader();
    r.onload = async () => {
      const base64 = String(r.result).split(',')[1];
      setArchivo({ nombre: file.name, base64 });
      setCargando(true);
      try { setPrevia(await subirAgentesExcel({ nombre: file.name, archivo: base64, aplicar: false })); }
      catch (e) { setError(errorDe(e, 'No se pudo leer el archivo.')); }
      finally { setCargando(false); }
    };
    r.readAsDataURL(file);
  };

  // Filas que se pueden cargar (las que tienen error se saltan)
  const conError = new Set((previa?.errores || []).map(e => e.match(/^Fila (\d+)/)?.[1]));
  const validas = previa ? Math.max(0, previa.filas - conError.size) : 0;

  const cargar = async () => {
    const res = await subirAgentesExcel({ nombre: archivo.nombre, archivo: archivo.base64, aplicar: true });
    const partes = [res.nuevos.length && `${res.nuevos.length} nuevos`, res.actualizados.length && `${res.actualizados.length} actualizados`,
      res.equiposAsignados && `${res.equiposAsignados} equipos`].filter(Boolean);
    showToast?.(`Agentes cargados${partes.length ? `: ${partes.join(', ')}` : ''}`);
    onHecho?.();
    onCerrar();
  };

  const pasos = [
    {
      titulo: 'Descargar la plantilla',
      render: () => (
        <div className="sub-paso">
          <a className="btn btn-ghost" href="/plantillas/plantilla-subir-agentes.xlsx" download><Download size={14} /> Descargar la plantilla</a>
          <ul className="sub-lineas">
            <li>Una fila = un agente, con todo lo suyo: lugar, datos, correo, CRM, CROCO, Voiso, Theatlant y equipo.</li>
            <li>Solo el <b>Nombre real</b> es obligatorio. Una celda vacía no cambia nada.</li>
            <li>Las contraseñas se guardan cifradas. Borra el archivo cuando termines.</li>
          </ul>
        </div>
      ),
    },
    {
      titulo: 'Subir el archivo',
      valido: !!previa && !cargando,
      render: () => (
        <div className="sub-paso">
          <label className="sub-archivo" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); leer(e.dataTransfer.files[0]); }}>
            <Upload size={20} />
            <span>{archivo ? archivo.nombre : 'Arrastra el archivo aquí o haz clic para elegirlo'}</span>
            <input type="file" accept=".xlsx,.csv" onChange={e => { leer(e.target.files[0]); e.target.value = ''; }} />
          </label>
          {cargando && <p className="ui-ayuda">Revisando el archivo…</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          {previa && !cargando && <p className="ui-ayuda">Listo: {previa.filas} {previa.filas === 1 ? 'agente' : 'agentes'} en el archivo. Toca «Siguiente» para revisar.</p>}
        </div>
      ),
    },
    {
      titulo: 'Revisar',
      valido: validas > 0,
      render: () => previa && (
        <div className="sub-paso">
          <p className="ui-ayuda">Todavía no se guardó nada. Esto es lo que va a pasar:</p>
          <TarjetasResumen items={[
            { key: 'n', icono: UserPlus, etiqueta: 'Nuevos', valor: previa.nuevos.length, tono: previa.nuevos.length ? 'ok' : 'neutro' },
            { key: 'a', icono: UserCog, etiqueta: 'Actualizados', valor: previa.actualizados.length, tono: previa.actualizados.length ? 'info' : 'neutro' },
            { key: 'e', icono: Laptop, etiqueta: 'Equipos asignados', valor: previa.equiposAsignados },
            { key: 'c', icono: KeyRound, etiqueta: 'Contraseñas', valor: previa.contrasenas, detalle: 'Se guardan cifradas' },
          ]} />
          <h4 className="sub-titulo">Revisa esto</h4>
          <ListaPendientes vacio="El archivo no tiene problemas."
            items={[
              ...previa.errores.map((t, i) => ({ key: `e${i}`, tono: 'rojo', titulo: t, detalle: 'Esta fila no se carga. Corrígela y vuelve a subir el archivo.' })),
              ...previa.avisos.map((t, i) => ({ key: `a${i}`, tono: 'ambar', titulo: t })),
            ]} />
          {previa.faltantes.length > 0 && (
            <>
              <h4 className="sub-titulo">Quedan para Credenciales</h4>
              <ul className="sub-faltan">
                {previa.faltantes.map(f => <li key={f.codigo || f.nombre}><b>{f.nombre}</b> · le falta {f.falta.join(', ')}</li>)}
              </ul>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <FlujoGuiado titulo="Subir agentes (Excel)" pasos={pasos} onCerrar={onCerrar} onFinalizar={cargar}
      textoFinal={`Cargar ${validas} ${validas === 1 ? 'agente' : 'agentes'}`} />
  );
}
