// Portada del espacio Sistema (docs/DISENO_UX.md §8): cómo están las
// integraciones (Telegram, Zoho), los pedidos de catálogo y los datos por
// estandarizar, con el camino a cada pantalla.
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Cpu, Send, Mail, ListChecks, Hash, ScrollText, ClipboardList, Compass, AlertTriangle } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador } from '../ui';
import { getSistemaResumen, getEstandarizarIds } from '../../api';
import { Cargando } from '../gobernanza/piezas';
import { RUTAS_SIS, haceCuanto } from '../gobernanza/comun';

export default function InicioSistema() {
  const navigate = useNavigate();
  const [r, setR] = useState(null);
  const [ids, setIds] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getSistemaResumen().then(setR).catch(() => setError('No se pudo cargar el estado del sistema.'));
    getEstandarizarIds().then(setIds).catch(() => {});
  }, []);
  if (!r) return <Cargando error={error} />;

  const tg = r.telegram;
  const real = tg.modo === 'real';
  const zoho = r.zoho.cuentas;
  const zohoOk = zoho.filter(z => z.conectada).length;
  const pedidos = r.catalogos.pendientes;

  const pendientes = [
    !real && { key: 'tgt', tono: 'ambar', titulo: 'Telegram está en modo simulado: falta TELEGRAM_BOT_TOKEN en el servidor, los avisos se registran pero no se envían', accion: 'Ver integraciones', ruta: RUTAS_SIS.integraciones },
    !tg.destinos.activos && { key: 'tgd', tono: 'ambar', titulo: 'No hay ningún chat de Telegram configurado para recibir avisos', accion: 'Agregar destino', ruta: RUTAS_SIS.integraciones },
    tg.mensajes7d.error && { key: 'tge', tono: 'rojo', titulo: `${tg.mensajes7d.error} mensajes de Telegram fallaron en los últimos 7 días`, accion: 'Ver registro', ruta: `${RUTAS_SIS.registro}?estado=error` },
    pedidos && { key: 'cat', tono: 'ambar', titulo: `${pedidos} ${pedidos === 1 ? 'pedido' : 'pedidos'} de valores nuevos para los catálogos esperan respuesta`, accion: 'Responder', ruta: RUTAS_SIS.catalogos },
    zoho.length > zohoOk && { key: 'zoho', tono: 'ambar', titulo: `${zoho.length - zohoOk} cuentas admin de correo sin conectar`, accion: 'Ver en Correos', ruta: '/correos' },
    ids?.pendientes && { key: 'ids', tono: 'neutro', titulo: `${ids.pendientes} equipos sin ID de activo estándar`, accion: 'Estandarizar', ruta: RUTAS_SIS.estandarizacion },
  ].filter(Boolean);

  return (
    <Pagina>
      <CabeceraFicha icono={Cpu} titulo="Sistema"
        subtitulo={<><span>Integraciones con otros servicios, listas de opciones, formato de los datos y registro técnico.</span></>} />

      <TarjetasResumen items={[
        { key: 'tg', icono: Send, etiqueta: 'Telegram', valor: real ? `Enviando · ${tg.destinos.activos} chats` : 'Simulado', tono: real && tg.destinos.activos ? 'ok' : 'ambar', onClick: () => navigate(RUTAS_SIS.integraciones) },
        { key: 'msg', icono: ScrollText, etiqueta: 'Avisos en 7 días', valor: tg.mensajes7d.enviado + tg.mensajes7d.simulado + tg.mensajes7d.error, tono: tg.mensajes7d.error ? 'rojo' : 'neutro', onClick: () => navigate(RUTAS_SIS.registro) },
        { key: 'zoho', icono: Mail, etiqueta: 'Cuentas de correo (Zoho / Google)', valor: zoho.length ? `${zohoOk} de ${zoho.length} conectadas` : 'Ninguna', tono: zoho.length && zohoOk === zoho.length ? 'ok' : 'ambar', onClick: () => navigate('/correos') },
        { key: 'cat', icono: ListChecks, etiqueta: 'Pedidos de catálogo', valor: pedidos, tono: pedidos ? 'ambar' : 'ok', onClick: () => navigate(RUTAS_SIS.catalogos) },
        { key: 'ids', icono: Hash, etiqueta: 'Equipos sin ID estándar', valor: ids ? ids.pendientes : '…', tono: ids?.pendientes ? 'ambar' : 'ok', onClick: () => navigate(RUTAS_SIS.estandarizacion) },
      ]} />

      <Seccion icono={ClipboardList} titulo="Qué falta aquí" contador={pendientes.length || null}>
        <ListaPendientes items={pendientes} onElegir={p => navigate(p.ruta)} vacio="Las integraciones funcionan y no hay pedidos pendientes." />
      </Seccion>

      <Seccion icono={Mail} titulo="Integraciones">
        <div className="ui-lista">
          <FilaFicha to={RUTAS_SIS.integraciones} icono={<Send size={16} />} titulo="Telegram"
            detalle={tg.ultimo ? `Último aviso ${haceCuanto(tg.ultimo.creado_en)} a ${tg.ultimo.destino_nombre || '—'} (${tg.ultimo.estado})` : 'Todavía no se envió ningún aviso'}
            estado={<Indicador tono={real ? 'ok' : 'ambar'}>{real ? 'Configurado' : 'Simulado'}</Indicador>} />
          {zoho.length === 0 && <FilaFicha to="/correos" icono={<Mail size={16} />} titulo="Zoho / Google Workspace" detalle="No hay cuentas admin cargadas (se cargan en Correos › Ajustes)." estado={<Indicador tono="neutro">Sin cuentas</Indicador>} />}
          {zoho.map(z => (
            <FilaFicha key={z.id} to="/correos" icono={<Mail size={16} />} titulo={`${z.proveedor} · ${z.nombre}`}
              detalle={`${z.dominios} ${z.dominios === 1 ? 'dominio' : 'dominios'} · última sincronización ${haceCuanto(z.ultimo_sync)}`}
              estado={<Indicador tono={z.conectada ? 'ok' : 'ambar'}>{z.conectada ? 'Conectada' : 'Sin conectar'}</Indicador>} />
          ))}
        </div>
      </Seccion>

      <Seccion icono={Compass} titulo="Secciones">
        <div className="ui-lista">
          <FilaFicha to={RUTAS_SIS.integraciones} icono={<Send size={16} />} titulo="Integraciones" detalle="Telegram: chats que reciben avisos, prueba y resumen diario" />
          <FilaFicha to={RUTAS_SIS.catalogos} icono={<ListChecks size={16} />} titulo="Catálogos" detalle={pedidos ? `${pedidos} pedidos por responder · listas de opciones` : 'Listas de opciones de todos los formularios'} />
          <FilaFicha to={RUTAS_SIS.estandarizacion} icono={<Hash size={16} />} titulo="Estandarización e importación" detalle="IDs de activo SIGLA-TIPO-NNNN e importaciones" />
          <FilaFicha to={RUTAS_SIS.registro} icono={<ScrollText size={16} />} titulo="Registro técnico" detalle="Mensajes de Telegram y eventos del sistema" >
            {tg.mensajes7d.error > 0 && <Indicador tono="rojo"><AlertTriangle size={11} /> {tg.mensajes7d.error} errores</Indicador>}
          </FilaFicha>
        </div>
      </Seccion>
    </Pagina>
  );
}
