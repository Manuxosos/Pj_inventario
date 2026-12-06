import { useState } from 'react';
import { Plus, Send, X } from 'lucide-react';
import { crearValorCatalogo, pedirValorCatalogo } from '../api';
import { useCatalogo, useCatalogos, claveCatalogo, recargarCatalogos, usuarioActual } from '../catalogos';
import './CampoCatalogo.css';

const NUEVO = '__nuevo_valor__';

// Select de un catálogo (ver catalogos.js del servidor). Reemplaza a los
// inputs de texto libre de las opciones repetibles.
// - Un valor viejo que no está en la lista se sigue mostrando ("no está en
//   la lista") y se puede guardar tal cual: no se pierde al editar.
// - Si el valor guardado coincide con uno de la lista salvo mayúsculas o
//   espacios, se muestra el de la lista pero se conserva la escritura
//   guardada (no cambia el registro por solo abrirlo y guardar).
// - Admin: "Agregar a la lista…" crea el valor ahí mismo y lo elige.
// - IT: "¿No está? Pedir que lo agreguen…" deja un pedido con nota para el
//   admin (sección Catálogos). Mientras tanto puede guardar sin ese dato.
export default function CampoCatalogo({
  tipo, value, onChange, padre, disabled = false, className = 'form-input',
  placeholder = '—', ariaLabel, id, contexto = '', vacio = true,
}) {
  const datos = useCatalogos();
  const opciones = useCatalogo(tipo, padre);
  const rol = usuarioActual().rol;
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [nota, setNota] = useState('');
  const [aviso, setAviso] = useState(null); // { ok, msg }
  const [enviando, setEnviando] = useState(false);

  const def = datos?.tipos?.[tipo];
  const nombre = def?.nombre || tipo;
  const faltaPadre = !!def?.padre && (padre == null || padre === '');
  const actual = value ?? '';
  const coincide = actual ? opciones.find(o => claveCatalogo(o) === claveCatalogo(actual)) : null;
  const puedeAgregar = rol === 'admin';
  const puedePedir = rol === 'it';

  const cerrar = () => { setAbierto(false); setTexto(''); setNota(''); };

  const enviar = async () => {
    const valor = texto.trim();
    if (!valor) return;
    setEnviando(true);
    setAviso(null);
    try {
      if (puedeAgregar) {
        const fila = await crearValorCatalogo({ tipo, valor, padre: padre == null ? '' : String(padre) });
        await recargarCatalogos();
        onChange(fila.valor);
        setAviso({ ok: true, msg: fila.reactivado ? `«${fila.valor}» se volvió a activar en la lista.` : `«${fila.valor}» agregado a la lista.` });
      } else {
        const r = await pedirValorCatalogo({ tipo, valor, nota, contexto, padre: padre == null ? '' : String(padre) });
        setAviso({ ok: true, msg: r.yaPedido
          ? `«${valor}» ya estaba pedido. Cuando el admin lo apruebe aparecerá en la lista.`
          : `Pedido enviado al admin. Cuando apruebe «${valor}» aparecerá en la lista; mientras tanto puedes guardar sin este dato.` });
      }
      cerrar();
    } catch (err) {
      setAviso({ ok: false, msg: err.response?.data?.error || 'No se pudo guardar' });
    } finally {
      setEnviando(false);
    }
  };

  const alTeclear = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); enviar(); }
    // Escape cierra solo este recuadro, no el modal que lo contiene
    if (e.key === 'Escape') { e.preventDefault(); e.nativeEvent.stopPropagation(); cerrar(); }
  };

  return (
    <div className="campo-catalogo">
      <select
        id={id}
        className={`${className} ${actual && !coincide ? 'cc-fuera' : ''}`}
        value={actual}
        aria-label={ariaLabel || nombre}
        disabled={disabled || faltaPadre}
        title={actual && !coincide ? `«${actual}» no está en el catálogo de ${nombre}` : undefined}
        onChange={e => {
          if (e.target.value === NUEVO) { setAbierto(true); setAviso(null); return; }
          onChange(e.target.value);
        }}
      >
        {(vacio || !actual) && <option value="">{faltaPadre ? (def.padre === 'edificio' ? 'Elige primero el edificio' : 'Elige primero la categoría') : placeholder}</option>}
        {actual && !coincide && <option value={actual}>{actual} (no está en la lista)</option>}
        {opciones.map(o => <option key={o} value={o === coincide ? actual : o}>{o}</option>)}
        {(puedeAgregar || puedePedir) && !faltaPadre && (
          <option value={NUEVO}>{puedeAgregar ? '＋ Agregar a la lista…' : '¿No está? Pedir que lo agreguen…'}</option>
        )}
      </select>

      {abierto && (
        <div className="cc-nuevo" role="group" aria-label={puedeAgregar ? `Agregar a ${nombre}` : `Pedir valor para ${nombre}`}>
          <input className="form-input" autoFocus value={texto} maxLength={120} onChange={e => setTexto(e.target.value)} onKeyDown={alTeclear}
            placeholder={puedeAgregar ? `Nuevo valor de ${nombre}` : `¿Qué ${nombre.toLowerCase()} falta?`} aria-label="Valor nuevo" />
          {puedePedir && (
            <input className="form-input" value={nota} maxLength={500} onChange={e => setNota(e.target.value)} onKeyDown={alTeclear}
              placeholder="Nota para el admin (opcional)" aria-label="Nota para el admin" />
          )}
          <div className="cc-nuevo-acciones">
            <button type="button" className="btn btn-primary btn-sm" disabled={enviando || !texto.trim()} onClick={enviar}>
              {puedeAgregar ? <><Plus size={13} /> Agregar</> : <><Send size={13} /> Pedir</>}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={cerrar} aria-label="Cancelar"><X size={13} /></button>
          </div>
        </div>
      )}
      {aviso && <p className={`cc-aviso ${aviso.ok ? 'cc-aviso-ok' : 'cc-aviso-error'}`} role="status">{aviso.msg}</p>}
    </div>
  );
}
