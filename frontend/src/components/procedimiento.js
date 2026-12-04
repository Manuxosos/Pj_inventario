// Convierte el texto de un procedimiento ("## N. Título" + viñetas) en pasos,
// decisiones con sus ramas Sí/No y un nodo de fin. Lo usan la lista y el visor.
const slug = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export { slug };

export function parseProcedimiento(md) {
  const intro = [];
  const pasos = [];
  let cur = null;
  for (const raw of String(md || '').split('\n')) {
    const l = raw.trimEnd();
    const h = /^##\s+(\d+)\.\s*(.+)$/.exec(l);
    if (h) { cur = { n: Number(h[1]), titulo: h[2].trim(), items: [] }; pasos.push(cur); continue; }
    if (/^#\s/.test(l) || /^!\[/.test(l) || !l.trim()) continue; // título e imagen vieja: no se usan
    if (!cur) { intro.push(l.replace(/^>\s?/, '').trim()); continue; }
    const b = /^\s*[-*]\s+(.*)$/.exec(l);
    const txt = b ? b[1] : l.trim();
    const m = /^\*\*(.+?)\*\*\s*:?\s*(.*)$/.exec(txt);
    cur.items.push(m ? { label: m[1].replace(/:$/, ''), texto: m[2] } : { label: '', texto: txt });
  }
  pasos.forEach((p, i) => {
    const t = slug(p.titulo);
    p.tipo = t.startsWith('decision') ? 'decision'
      : (/^fin\b/.test(t) || t.includes('fin del proceso')) ? 'fin'
      : (i === 0 || t.startsWith('inicio')) ? 'inicio' : 'paso';
    p.corto = p.titulo.replace(/^(inicio|fin del proceso|fin)\s*[-–:]\s*/i, '').replace(/^decisi[oó]n:\s*/i, '');
  });
  const terminaEnFin = pasos.at(-1)?.tipo === 'fin';
  const nodos = [...pasos];
  if (pasos.length && !terminaEnFin) nodos.push({ n: 'fin', tipo: 'fin', corto: 'Fin del proceso', titulo: 'Fin del proceso', items: [], virtual: true });
  const idFin = nodos.at(-1)?.n;
  // Ramas de cada decisión: Camino "No" → fin, Camino "Sí" → paso N
  pasos.forEach((p, i) => {
    if (p.tipo !== 'decision') return;
    p.ramas = p.items.map(it => {
      const e = /camino\s*["“]([^"”]+)["”]/i.exec(it.label);
      if (!e) return null;
      const np = /paso\s+(\d+)/i.exec(`${it.label} ${it.texto}`);
      const destino = np ? Number(np[1]) : /cierre|cerrar|\bfin\b/i.test(it.texto) ? idFin : (pasos[i + 1]?.n ?? idFin);
      return { etiqueta: e[1].trim(), detalle: /\(([^)]+)\)/.exec(it.label)?.[1] || '', destino, texto: it.texto };
    }).filter(Boolean);
  });
  return { intro: intro.join(' '), nodos, idFin };
}

// Siguiente nodo por el camino principal (en una decisión, la rama que sigue al paso siguiente)
export function siguiente(nodos, i) {
  const p = nodos[i];
  if (!p || p.tipo === 'fin') return null;
  if (p.tipo === 'decision' && p.ramas?.length) {
    const prox = nodos[i + 1]?.n;
    const r = p.ramas.find(x => x.destino === prox) || p.ramas[0];
    const j = nodos.findIndex(x => x.n === r.destino);
    return j >= 0 ? j : null;
  }
  return i + 1 < nodos.length ? i + 1 : null;
}

