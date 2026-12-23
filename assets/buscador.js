// Buscador del catálogo (catalogo.html). JavaScript sin librerías.
//
// Carga datos/buscador.json (lo genera scripts/generate-web.mjs) y filtra los cursos por texto
// libre (sin tener en cuenta acentos ni mayúsculas; también busca en objetivos y temario),
// área, perfil y duración. El estado se guarda en la URL (?q=&area=&perfil=&duracion=) para
// poder compartir una búsqueda.
//
// La lógica de búsqueda se exporta para poder probarla con `node --test`.

/** Minúsculas y sin acentos. */
export const normalizar = (texto) =>
  String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Tramos de duración del filtro (horas, ambos incluidos). */
export const TRAMOS = {
  'hasta-12': { nombre: 'Hasta 12 horas', min: 0, max: 12 },
  '13-20': { nombre: 'De 13 a 20 horas', min: 13, max: 20 },
  '21-30': { nombre: 'De 21 a 30 horas', min: 21, max: 30 },
  'mas-30': { nombre: 'Más de 30 horas', min: 31, max: Infinity },
};

/** Palabras de la búsqueda; conserva «c#», «c++» o «.net». */
export function terminos(q) {
  return normalizar(q)
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}.#+]+|[^\p{L}\p{N}#+]+$/gu, ''))
    .filter(Boolean);
}

/** Añade a cada curso los textos normalizados que usa buscar(). */
export function prepararIndice(datos) {
  const nombres = new Map(datos.categorias.map((c) => [c.codigo, c.nombre]));
  const cursos = datos.cursos.map((c, orden) => ({
    ...c,
    categoriaNombre: nombres.get(c.categoria) ?? '',
    orden,
    _titulo: normalizar(c.titulo),
    _codigo: normalizar(c.codigo),
    _categoria: normalizar(nombres.get(c.categoria)),
    _resumen: normalizar(c.resumen),
    _texto: normalizar(c.texto),
  }));
  return { ...datos, cursos };
}

// Peso de cada campo: el título manda sobre el resumen, y este sobre el temario.
const PESOS = [['_titulo', 10], ['_codigo', 10], ['_categoria', 4], ['_resumen', 3], ['_texto', 1]];

/**
 * Cursos que cumplen los filtros, ordenados por relevancia (o en el orden del catálogo si no
 * hay texto). Todas las palabras tienen que aparecer en algún campo.
 */
export function buscar(indice, { q = '', area = '', perfil = '', duracion = '' } = {}) {
  const palabras = terminos(q);
  const tramo = TRAMOS[duracion];
  const resultado = [];
  for (const c of indice.cursos) {
    if (area && c.categoria !== area) continue;
    if (perfil && c.nivel !== perfil) continue;
    if (tramo && !(c.horas >= tramo.min && c.horas <= tramo.max)) continue;
    let puntos = 0;
    let todas = true;
    for (const p of palabras) {
      let deEsta = 0;
      for (const [campo, peso] of PESOS) if (c[campo].includes(p)) deEsta += peso;
      if (!deEsta) {
        todas = false;
        break;
      }
      // Bonus si alguna palabra del título empieza por ella, y más si el título empieza por ella.
      if (c._titulo.startsWith(p)) deEsta += 8;
      else if (new RegExp(`[^\\p{L}\\p{N}]${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(c._titulo)) deEsta += 5;
      puntos += deEsta;
    }
    if (todas) resultado.push({ curso: c, puntos });
  }
  resultado.sort((a, b) => b.puntos - a.puntos || a.curso.orden - b.curso.orden);
  return resultado.map((r) => r.curso);
}

// ── Interfaz (solo en el navegador) ─────────────────────────────────────────────────────

function elemento(etiqueta, atributos = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const h of hijos) if (h !== null && h !== undefined && h !== '') el.append(h);
  return el;
}

/** Misma tarjeta que genera scripts/web/pages.mjs (tarjetaCurso). */
function tarjeta(c) {
  const logo = c.logo
    ? elemento('img', { src: c.logo.src, alt: '', width: c.logo.ancho, height: c.logo.alto, loading: 'lazy' })
    : null;
  const chips = elemento('div', { class: 'chips' });
  if (c.duracion) chips.append(elemento('span', {}, c.duracion));
  if (c.perfil) chips.append(elemento('span', {}, `Perfil ${c.perfil}`));
  return elemento(
    'a',
    { class: 'course-card', href: c.url },
    elemento('div', { class: 'logo' }, logo),
    elemento('span', { class: 'code' }, `${c.codigo} · ${c.categoriaNombre}`),
    elemento('h3', {}, c.titulo),
    elemento('p', {}, c.resumen ?? ''),
    chips,
    elemento('span', { class: 'ver' }, 'Ver curso →'),
  );
}

async function iniciar() {
  const form = document.getElementById('buscador');
  if (!form) return;
  const $ = (id) => document.getElementById(id);
  const [areas, resultados, contador, sinResultados, enlaceConsulta] = ['areas-lista', 'resultados', 'contador', 'sin-resultados', 'enlace-consulta'].map($);
  const campos = ['q', 'area', 'perfil', 'duracion'];

  // Estado inicial desde la URL.
  const params = new URLSearchParams(location.search);
  for (const k of campos) if (params.has(k)) form.elements[k].value = params.get(k);

  let indice;
  try {
    const respuesta = await fetch(form.dataset.indice);
    if (!respuesta.ok) throw new Error(String(respuesta.status));
    indice = prepararIndice(await respuesta.json());
  } catch {
    contador.textContent = 'No se ha podido cargar el buscador. Puedes explorar los cursos por área.';
    return;
  }

  const valores = () => Object.fromEntries(campos.map((k) => [k, form.elements[k].value]));

  function actualizar() {
    const filtros = valores();
    const activo = filtros.q.trim() || filtros.area || filtros.perfil || filtros.duracion;

    const url = new URL(location.href);
    for (const k of campos) {
      if (filtros[k].trim()) url.searchParams.set(k, filtros[k].trim());
      else url.searchParams.delete(k);
    }
    history.replaceState(null, '', url);

    areas.hidden = Boolean(activo);
    resultados.hidden = !activo;
    form.querySelector('[type=reset]').hidden = !activo;
    if (!activo) {
      contador.textContent = '';
      sinResultados.hidden = true;
      resultados.replaceChildren();
      return;
    }
    const lista = buscar(indice, filtros);
    resultados.replaceChildren(...lista.map(tarjeta));
    contador.textContent = lista.length === 1 ? '1 curso encontrado' : `${lista.length} cursos encontrados`;
    sinResultados.hidden = lista.length > 0;
    const consulta = filtros.q.trim();
    enlaceConsulta.href = consulta ? `solicitar-formacion.html?consulta=${encodeURIComponent(consulta)}` : 'solicitar-formacion.html';
  }

  let espera;
  form.elements.q.addEventListener('input', () => {
    clearTimeout(espera);
    espera = setTimeout(actualizar, 120);
  });
  form.addEventListener('change', actualizar);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    actualizar();
  });
  form.addEventListener('reset', () => setTimeout(actualizar));
  actualizar();
}

if (typeof document !== 'undefined') iniciar();
