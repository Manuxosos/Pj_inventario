// Marco de un módulo con pestañas internas (Gobernanza, Usuarios y sistema):
// la barra de pestañas del módulo y debajo la pestaña elegida.
import { useLocation } from 'react-router-dom';
import { HUBS, hubDe } from '../adminPestanas';
import { Pestanas } from './ui';

export default function Administracion({ children }) {
  const { pathname } = useLocation();
  const hub = HUBS[hubDe(pathname)];
  return (
    <div className="ui-hub">
      {hub && <Pestanas etiqueta={hub.label} items={hub.pestanas} />}
      {children}
    </div>
  );
}
