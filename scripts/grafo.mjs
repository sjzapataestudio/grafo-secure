#!/usr/bin/env node
// Grafo de un proyecto de código. Sin dependencias, sin red, sin procesos, sin eval.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';

const LIM = { archivo: 1_000_000, archivos: 20_000, total: 150_000_000, prof: 40, simbolos: 200_000, lista: 40, html: 600 };
const SALIDA = 'grafo-out';
const OMITIR = new Set(['node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target', 'coverage', '__pycache__', 'venv', 'env', 'obj', SALIDA]);
const SECRETO = /(^|[._-])(secrets?|credentials?|credenciales|id_rsa|id_ed25519)([._-]|$)|\.(pem|key|p12|pfx|jks|keystore)$/i;
const LENG = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'html', svelte: 'html',
  py: 'py', php: 'php', html: 'html', htm: 'html', css: 'otro', md: 'md',
  c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', ino: 'c', java: 'c', cs: 'c', go: 'go', rs: 'rs',
};
const RESERVADAS = new Set('if for while switch catch function return with else do try new typeof await async super constructor import export class def lambda and or not in is elif except print sizeof using lock fn func match foreach isset empty array echo public private protected static void int'.split(' '));
const COMUNES = new Set('map filter forEach reduce push pop shift slice splice join split get set has add delete clear find some every includes indexOf keys values entries then catch finally toString replace trim test exec log error warn info write read close open send append remove update format sort concat call apply bind on off emit next print begin end start stop run init parse stringify length size'.split(' '));

// Lista blanca: nada fuera de estos caracteres llega a la salida.
const limpiar = (s) => String(s).normalize('NFC').replace(/[^\p{L}\p{N}_.\-/@+#:()[\]]/gu, '_').slice(0, 200);
const fallo = (m) => { console.error('Error: ' + m); process.exit(1); };

// ---------- Lectura de archivos ----------
function listar(raiz, aviso) {
  const res = []; let total = 0;
  const pila = [['', 0]];
  while (pila.length) {
    const [rel, prof] = pila.pop();
    let ents;
    try { ents = fs.readdirSync(path.join(raiz, rel), { withFileTypes: true }); } catch { aviso.ilegibles++; continue; }
    ents.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of ents) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isSymbolicLink()) { aviso.enlaces++; continue; }
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) {
        if (!OMITIR.has(e.name) && prof < LIM.prof) pila.push([r, prof + 1]);
        continue;
      }
      if (!e.isFile()) continue;
      const leng = Object.hasOwn(LENG, ext(e.name)) ? LENG[ext(e.name)] : null;
      if (!leng || /\.min\./.test(e.name)) continue;
      if (SECRETO.test(e.name)) { aviso.secretos++; continue; }
      const texto = leer(path.join(raiz, r), aviso);
      if (texto === null) continue;
      total += texto.length;
      if (res.length >= LIM.archivos || total > LIM.total) { aviso.limite = true; return res; }
      res.push({ rel: r, leng, texto });
    }
  }
  return res;
}
const ext = (n) => n.slice(n.lastIndexOf('.') + 1).toLowerCase();

function leer(ruta, aviso) {
  let fd;
  try {
    fd = fs.openSync(ruta, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    if (st.size > LIM.archivo) { aviso.grandes++; return null; }
    return fs.readFileSync(fd, 'utf8');
  } catch { aviso.ilegibles++; return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// ---------- Análisis léxico: borra comentarios y textos conservando posiciones ----------
function enmascarar(t, leng) {
  const cod = t.split(''), sinCom = t.split('');
  const n = t.length;
  const borrar = (arr, a, b) => { for (let k = a; k < b && k < n; k++) if (arr[k] !== '\n') arr[k] = ' '; };
  const plantillas = []; let llaves = 0, i = 0, previo = '';
  const plantilla = (ini) => {
    let j = ini;
    while (j < n) {
      if (t[j] === '\\') { j += 2; continue; }
      if (t[j] === '`') { borrar(cod, ini, j + 1); return j + 1; }
      if (t[j] === '$' && t[j + 1] === '{') { borrar(cod, ini, j + 2); plantillas.push(llaves); llaves = 0; return j + 2; }
      j++;
    }
    borrar(cod, ini, n); return n;
  };
  while (i < n) {
    const c = t[i], d = t[i + 1];
    const linea = (leng === 'py' && c === '#') || (leng === 'php' && c === '#' && d !== '[') || (leng !== 'py' && c === '/' && d === '/');
    if (linea) {
      let j = t.indexOf('\n', i); if (j < 0) j = n;
      borrar(cod, i, j); borrar(sinCom, i, j); i = j; continue;
    }
    if (leng !== 'py' && c === '/' && d === '*') {
      let j = t.indexOf('*/', i + 2); j = j < 0 ? n : j + 2;
      borrar(cod, i, j); borrar(sinCom, i, j); i = j; continue;
    }
    if (leng === 'py' && (c === '"' || c === "'") && d === c && t[i + 2] === c) {
      let j = t.indexOf(c + c + c, i + 3); j = j < 0 ? n : j + 3;
      borrar(cod, i, j); borrar(sinCom, i, j); i = j; previo = 'x'; continue;
    }
    if (c === '"' || (c === "'" && leng !== 'rs')) {
      let j = i + 1;
      while (j < n && t[j] !== c && (leng === 'php' || t[j] !== '\n')) j += t[j] === '\\' ? 2 : 1;
      j = Math.min(n, j + 1);
      borrar(cod, i, j); i = j; previo = 'x'; continue;
    }
    if (c === '`' && leng === 'js') { i = plantilla(i + 1); previo = '('; if (t[i - 1] === '`') previo = 'x'; continue; }
    if (c === '`' && leng === 'go') { let j = t.indexOf('`', i + 1); j = j < 0 ? n : j + 1; borrar(cod, i, j); i = j; continue; }
    if (c === '/' && d !== '>' && leng === 'js' && ( // "/>" cierra una etiqueta JSX
      previo === '' || '(,=:[!&|?{};+'.includes(previo) || /\breturn\s{0,5}$/.test(t.slice(Math.max(0, i - 12), i)))) {
      let j = i + 1, clase = false, ok = false;
      const tope = Math.min(n, i + 1000); // sin tope, un archivo hostil lo haría cuadrático
      while (j < tope && t[j] !== '\n') {
        if (t[j] === '\\') { j += 2; continue; }
        if (t[j] === '[') clase = true; else if (t[j] === ']') clase = false;
        else if (t[j] === '/' && !clase) { ok = true; break; }
        j++;
      }
      if (ok) { borrar(cod, i, j + 1); borrar(sinCom, i, j + 1); i = j + 1; previo = 'x'; continue; }
    }
    if (leng === 'js' && plantillas.length) {
      if (c === '{') llaves++;
      else if (c === '}') {
        if (llaves === 0) { llaves = plantillas.pop(); cod[i] = ' '; i = plantilla(i + 1); previo = t[i - 1] === '`' ? 'x' : '('; continue; }
        llaves--;
      }
    }
    if (!/\s/.test(c)) previo = c;
    i++;
  }
  return { cod: cod.join(''), sinCom: sinCom.join('') };
}

// Separa el código incrustado en HTML/PHP, dejando espacios para no mover posiciones.
function segmentos(t, leng) {
  if (leng !== 'html' && leng !== 'php') return [{ leng, texto: t }];
  const js = [], php = [];
  const min = t.toLowerCase();
  let p = 0;
  while ((p = min.indexOf('<script', p)) >= 0) {
    const a = min.indexOf('>', p); if (a < 0) break;
    let b = min.indexOf('</script', a); if (b < 0) b = t.length;
    if (!/type\s{0,5}=\s{0,5}["']?(application\/(ld\+)?json|text\/template)/.test(min.slice(p, Math.min(a, p + 500)))) js.push([a + 1, b]);
    p = b;
  }
  if (leng === 'php') {
    p = 0;
    while ((p = t.indexOf('<?', p)) >= 0) {
      const a = p + (min.startsWith('<?php', p) ? 5 : t[p + 2] === '=' ? 3 : 2);
      let b = t.indexOf('?>', a); if (b < 0) b = t.length;
      php.push([a, b]); p = b;
    }
  }
  const solo = (rangos) => {
    const partes = []; let u = 0;
    for (const [a, b] of rangos) { partes.push(t.slice(u, a).replace(/[^\n]/g, ' '), t.slice(a, b)); u = b; }
    partes.push(t.slice(u).replace(/[^\n]/g, ' '));
    return partes.join('');
  };
  const res = [];
  if (js.length) res.push({ leng: 'js', texto: solo(js) });
  if (php.length) res.push({ leng: 'php', texto: solo(php) });
  return res;
}

// ---------- Definiciones (todas las repeticiones están acotadas) ----------
const S = '\\s{0,30}', ID = '([\\p{L}_$][\\p{L}\\p{N}_$]{0,99})', INI = '(?<![\\p{L}\\p{N}_$.])';
const rx = (s, f = 'gu') => new RegExp(s, f);
const TIPO = `(?::[^=;{}\\n]{0,150})?`;
const DEFS = {
  js: [
    ['función', rx(`${INI}function${S}\\*?${S}${ID}${S}[(<]`)],
    ['clase', rx(`${INI}(?:class|interface|enum)\\s{1,30}${ID}`)],
    ['función', rx(`${INI}(?:const|let|var)\\s{1,30}${ID}${S}${TIPO}=${S}(?:async\\s{1,10})?(?:function(?![\\p{L}\\p{N}_$])|\\([^()]{0,400}\\)${S}${TIPO}=>|[\\p{L}_$][\\p{L}\\p{N}_$]{0,99}${S}=>)`)],
    ['método', rx(`^[ \\t]{0,60}(?:(?:public|private|protected|static|async|override|get|set) {1,5}){0,4}#?${ID}${S}\\([^()\\n]{0,300}\\)${S}(?::[^{};\\n]{0,150})?\\{`, 'gmu')],
  ],
  py: [
    ['función', rx(`^[ \\t]{0,100}(?:async[ \\t]{1,10})?def[ \\t]{1,10}${ID}`, 'gmu')],
    ['clase', rx(`^[ \\t]{0,100}class[ \\t]{1,10}${ID}`, 'gmu')],
  ],
  php: [
    ['función', rx(`${INI}function\\s{1,30}&?${ID}${S}\\(`)],
    ['clase', rx(`${INI}(?:class|interface|trait|enum)\\s{1,30}${ID}`)],
  ],
  c: [
    ['clase', rx(`${INI}(?:class|struct|interface|enum|record)\\s{1,30}${ID}[^;(){}]{0,200}\\{`)],
    ['función', rx(`^[ \\t]{0,60}[\\p{L}_][\\p{L}\\p{N}_:<>,*&[\\] \\t]{0,120}[ \\t*&:]${ID}${S}\\([^(){};]{0,400}\\)${S}(?:const${S}|throws [\\p{L}\\p{N}_., ]{0,100})?\\{`, 'gmu')],
  ],
  go: [
    ['función', rx(`^func\\s{1,10}(?:\\([^()\\n]{0,150}\\)\\s{0,10})?${ID}`, 'gmu')],
    ['clase', rx(`^type\\s{1,10}${ID}\\s{1,10}(?:struct|interface)`, 'gmu')],
  ],
  rs: [
    ['función', rx(`${INI}fn\\s{1,10}${ID}`)],
    ['clase', rx(`${INI}(?:struct|enum|trait)\\s{1,10}${ID}`)],
  ],
};

function parejas(cod) { // posición de cada "{" -> su "}"
  const m = new Map(), pila = [];
  for (let i = 0; i < cod.length; i++) {
    if (cod[i] === '{') pila.push(i);
    else if (cod[i] === '}' && pila.length) m.set(pila.pop(), i);
  }
  return m;
}
function definiciones(cod, leng) {
  const porPos = new Map();
  for (const [tipo, re] of DEFS[leng] ?? []) {
    for (const m of cod.matchAll(re)) {
      if (RESERVADAS.has(m[1])) continue;
      const pos = m.index + m[0].lastIndexOf(m[1], m[0].indexOf('(') > 0 && tipo !== 'clase' && !/=/.test(m[0]) ? m[0].indexOf('(') : undefined);
      const ini = m.index + m[0].indexOf(m[1]);
      const p = leng === 'c' && tipo === 'función' ? pos : ini;
      if (!porPos.has(p)) porPos.set(p, { nombre: m[1], tipo, ini: p, finDecl: m.index + m[0].length });
    }
  }
  const defs = [...porPos.values()].sort((a, b) => a.ini - b.ini);
  if (leng === 'py') {
    const lineas = []; let o = 0;
    for (const l of cod.split('\n')) { const s = l.search(/\S/); lineas.push([o, s]); o += l.length + 1; }
    const pila = []; let k = 0;
    for (const [off, sang] of lineas) {
      if (sang < 0) continue;
      // Un paréntesis de cierre al margen sigue siendo parte de la firma.
      while (pila.length && sang <= pila.at(-1).sang && cod[off + sang] !== ')') pila.pop().d.fin = off;
      while (k < defs.length && defs[k].ini < off) k++;
      const sig = cod.indexOf('\n', off);
      if (k < defs.length && (sig < 0 || defs[k].ini < sig)) pila.push({ d: defs[k++], sang });
    }
    for (const d of defs) d.fin ??= cod.length;
  } else {
    const par = parejas(cod);
    for (const d of defs) {
      if (cod.startsWith('=>', d.finDecl - 2)) { d.fin = finFlecha(cod, d.finDecl, par); continue; }
      const a = cod[d.finDecl - 1] === '{' ? d.finDecl - 1 : abre(cod, d.finDecl);
      if (a >= 0 && par.has(a)) d.fin = par.get(a);
      else { const f = cod.indexOf('\n', d.finDecl); d.fin = f < 0 ? cod.length : f; }
    }
  }
  return defs;
}
function finFlecha(cod, desde, par) { // cuerpo entre llaves, o una expresión hasta ; , salto o cierre
  let i = desde;
  const fin = Math.min(cod.length, desde + 2000);
  while (i < fin && /\s/.test(cod[i])) i++;
  if (cod[i] === '{' && par.has(i)) return par.get(i);
  for (let prof = 0; i < fin; i++) {
    const c = cod[i];
    if ('([{'.includes(c)) prof++;
    else if (')]}'.includes(c)) { if (--prof < 0) return i - 1; }
    else if (prof === 0 && (c === ';' || c === ',' || (c === '\n' && !/^\s{0,200}[.?:&|+]/.test(cod.slice(i + 1, i + 202))))) return i;
  }
  return i;
}
function abre(cod, desde) { // "{" del cuerpo, saltando paréntesis de la firma
  let prof = cod[desde - 1] === '(' ? 1 : 0;
  const fin = Math.min(cod.length, desde + 2000);
  for (let i = desde; i < fin; i++) {
    const c = cod[i];
    if (c === '(') prof++;
    else if (c === ')') { if (--prof < 0) return -1; }
    else if (prof === 0) { if (c === '{') return i; if (c === ';') return -1; }
  }
  return -1;
}

// ---------- Imports ----------
const Q = `(["'])([^"'\\n]{1,300})\\1`;
const IMPORTA = {
  js: rx(`${INI}(?:from|import|require${S}\\(|import${S}\\(|importScripts${S}\\()${S}${Q}`),
  php: rx(`${INI}(?:include|require)(?:_once)?${S}\\(?${S}(?:__DIR__${S}\\.${S})?${Q}`),
  c: rx(`^[ \\t]{0,20}#[ \\t]{0,5}include[ \\t]{0,5}${Q}`, 'gmu'),
};
const ETIQUETA = /<(?:script|link)\b[^<>]{0,500}?\b(?:src|href)\s{0,5}=\s{0,5}(["'])([^"'\n]{1,300})\1/gi;
const ENLACE_MD = /\]\(([^()\s]{1,300})\)/g;
const PAQUETE = /^(?:node:)?(?:@[a-z0-9][\w.-]{0,60}\/)?[a-z0-9][\w.-]{0,60}/i;

function imports(a, seg, rutas) {
  const internos = new Set(), externos = new Set();
  const resolver = (esp, relativo) => {
    esp = esp.split(/[?#]/)[0];
    if (!esp || /^[a-z][a-z0-9+.-]*:/i.test(esp) || esp.startsWith('//')) return null;
    const dir = path.posix.dirname(a.rel);
    const bases = esp.startsWith('/') ? [esp.slice(1), path.posix.join(dir, esp), 'public' + esp]
      : /^[@~]\//.test(esp) ? [esp.slice(2), 'src/' + esp.slice(2), 'app/' + esp.slice(2)]
      : relativo || esp.startsWith('.') ? [path.posix.join(dir, esp)] : [];
    for (const b0 of bases) {
      const b = path.posix.normalize(b0);
      const sin = b.replace(/\.[cm]?jsx?$/, '');
      for (const base of new Set([b, sin])) for (const f of ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']) if (rutas.has(base + f)) return base + f;
    }
    return null;
  };
  const suma = (esp, rel) => {
    const r = resolver(esp, rel);
    if (r) { if (r !== a.rel) internos.add(r); } else if (!rel && !/^[./~]/.test(esp) && !esp.startsWith('@/')) { const m = PAQUETE.exec(esp); if (m) externos.add(limpiar(m[0])); }
  };
  if (a.leng === 'html' || a.leng === 'php') for (const m of a.texto.matchAll(ETIQUETA)) suma(m[2], true);
  if (a.leng === 'md') for (const m of a.texto.matchAll(ENLACE_MD)) suma(m[1], true);
  for (const s of seg) {
    if (IMPORTA[s.leng]) for (const m of s.sinCom.matchAll(IMPORTA[s.leng])) if (s.cod[m.index + m[0].search(/\S/)] !== ' ') {
      const v = m[2]; suma(s.leng === 'php' ? v.replace(/^\//, './') : v, s.leng !== 'js');
    }
    if (s.leng === 'py') {
      const py = (mod) => {
        const pts = /^\.*/.exec(mod)[0].length, resto = mod.slice(pts).split('.').join('/');
        let d = path.posix.dirname(a.rel);
        for (let k = 1; k < pts; k++) d = path.posix.dirname(d);
        for (const b of pts ? [d] : [d, '.', 'src']) for (const f of [resto + '.py', resto + '/__init__.py']) {
          const r = path.posix.join(b, f); if (rutas.has(r)) { if (r !== a.rel) internos.add(r); return true; }
        }
        return false;
      };
      for (const m of s.cod.matchAll(/^[ \t]{0,60}from[ \t]{1,10}([.\w]{1,150})[ \t]{1,10}import[ \t]{1,10}\(?([^\n]{0,300})/gm)) {
        let ok = py(m[1]);
        for (const n of m[2].split(',')) { const x = /^\s*(\w+)/.exec(n); if (x && py(m[1] + (/^\.+$/.test(m[1]) ? '' : '.') + x[1])) ok = true; }
        if (!ok && !m[1].startsWith('.')) externos.add(limpiar(m[1].split('.')[0]));
      }
      for (const m of s.cod.matchAll(/^[ \t]{0,60}import[ \t]{1,10}([\w., \t]{1,300})/gm))
        for (const n of m[1].split(',')) { const x = /^\s*([\w.]+)/.exec(n); if (x && !py(x[1])) externos.add(limpiar(x[1].split('.')[0])); }
    }
  }
  return { internos, externos };
}

// ---------- Construcción ----------
function construir(raiz) {
  const aviso = { enlaces: 0, secretos: 0, grandes: 0, ilegibles: 0, limite: false };
  const archivos = listar(raiz, aviso);
  const rutas = new Set(archivos.map((a) => a.rel));
  const nodos = new Map(), aristas = new Map(), externos = new Map(), porNombre = new Map(), idArchivo = new Map();
  const veces = new Map();
  const unico = (base) => { let id = base, k = veces.get(base) ?? 2; while (nodos.has(id)) id = base + ':' + k++; veces.set(base, k); return id; };
  const unir = (de, a, tipo, seguro) => {
    if (de === a) return;
    const k = de + '\n' + a, v = aristas.get(k);
    if (!v) aristas.set(k, { de, a, tipo, seguro }); else if (seguro) v.seguro = true;
  };
  for (const a of archivos) {
    const id = unico(limpiar(a.rel)); idArchivo.set(a.rel, id);
    nodos.set(id, { id, nombre: id, tipo: 'archivo', archivo: id, linea: 1 });
  }
  let simbolos = 0;
  for (const a of archivos) {
    const fid = idArchivo.get(a.rel);
    a.seg = segmentos(a.texto, a.leng).map((s) => (DEFS[s.leng] ? { ...s, ...enmascarar(s.texto, s.leng) } : { ...s, cod: '', sinCom: '' }));
    a.defs = new Map();
    const saltos = [-1]; for (let i = a.texto.indexOf('\n'); i >= 0; i = a.texto.indexOf('\n', i + 1)) saltos.push(i);
    const linea = (p) => { let lo = 0, hi = saltos.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (saltos[m] < p) lo = m; else hi = m - 1; } return lo + 1; };
    for (const s of a.seg) {
      s.defs = definiciones(s.cod, s.leng);
      const pila = [];
      for (const d of s.defs) {
        if (++simbolos > LIM.simbolos) { aviso.limite = true; s.defs.length = s.defs.indexOf(d); break; }
        while (pila.length && pila.at(-1).fin < d.ini) pila.pop();
        const padre = pila.at(-1);
        const nom = limpiar(padre?.tipo === 'clase' ? padre.nombre + '.' + d.nombre : d.nombre);
        d.id = unico(fid + '#' + nom);
        if (padre?.tipo === 'clase') d.metodo = true;
        nodos.set(d.id, { id: d.id, nombre: nom, tipo: d.metodo && d.tipo === 'función' ? 'método' : d.tipo, archivo: fid, linea: linea(d.ini) });
        // Una función declarada dentro de otra solo es visible dentro de ella.
        if (padre && padre.tipo !== 'clase') d.ambito = padre;
        d.seg = s;
        if (!a.defs.has(d.nombre)) a.defs.set(d.nombre, []);
        a.defs.get(d.nombre).push(d);
        if (!porNombre.has(d.nombre)) porNombre.set(d.nombre, []);
        if (!d.ambito) porNombre.get(d.nombre).push(d);
        pila.push(d);
      }
    }
    const im = imports(a, a.seg, rutas);
    a.importa = [...im.internos];
    for (const r of a.importa) unir(fid, idArchivo.get(r), 'importa', true);
    for (const e of im.externos) externos.set(e, (externos.get(e) ?? 0) + 1);
  }
  const porRuta = new Map(archivos.map((a) => [a.rel, a]));
  const IDENT = /(?<![\p{L}\p{N}_$])[\p{L}_$][\p{L}\p{N}_$]{0,99}/gu;
  for (const a of archivos) {
    const fid = idArchivo.get(a.rel);
    const vecinos = a.importa.map((r) => porRuta.get(r));
    const buscar = (nom, miembro, llamada, propio, s, p) => {
      let local = null; // la declaración visible más interna
      for (const d of (a.defs.get(nom) ?? []).slice(0, 50)) {
        if (d.ambito && (d.seg !== s || p < d.ambito.ini || p > d.ambito.fin)) continue;
        if (!local || (d.ambito && (!local.ambito || d.ambito.ini > local.ambito.ini))) local = d;
      }
      if (local && (!miembro || propio) && (propio || !local.metodo || llamada)) return [local, true];
      if (miembro && COMUNES.has(nom)) return null;
      for (const v of vecinos) { const d = v.defs.get(nom)?.find((y) => !y.ambito); if (d && (miembro || !d.metodo)) return [d, !miembro]; }
      if (!llamada) return null;
      const c = porNombre.get(nom);
      return c?.length === 1 && (miembro || !c[0].metodo) ? [c[0], false] : null;
    };
    for (const s of a.seg) {
      const inicios = new Set(s.defs.map((d) => d.ini));
      const pila = []; let k = 0;
      for (const m of s.cod.matchAll(IDENT)) {
        const p = m.index, nom = m[0];
        while (k < s.defs.length && s.defs[k].ini <= p) { while (pila.length && pila.at(-1).fin < s.defs[k].ini) pila.pop(); pila.push(s.defs[k++]); }
        while (pila.length && pila.at(-1).fin < p) pila.pop();
        if (inicios.has(p) || RESERVADAS.has(nom) || !porNombre.has(nom)) continue;
        const antes = s.cod.slice(Math.max(0, p - 8), p), sig = s.cod.slice(p + nom.length, p + nom.length + 12);
        const miembro = /(?:\.|->|::)\s?$/.test(antes) && !/\.\.\.$/.test(antes);
        const llamada = /^\s{0,10}\(/.test(sig) || /<$/.test(antes);
        if (!llamada && (miembro || /^\s{0,5}=(?![=>])/.test(sig))) continue;
        // "nombre: valor" declara una clave o un tipo; "x ? nombre : y" sí es un uso.
        if (!llamada && /^\s{0,10}:(?!:)/.test(sig) && !/[?|&:=+!]\s{0,60}$/.test(s.cod.slice(Math.max(0, p - 61), p))) continue;
        const propio = /(?:this|self)(?:\.|->|::)\s?$/.test(antes);
        const r = buscar(nom, miembro, llamada, propio, s, p);
        if (r) unir(pila.at(-1)?.id ?? fid, r[0].id, llamada ? 'llama' : 'usa', r[1]);
      }
    }
    if (a.leng === 'html' || a.leng === 'php') // onclick="guardar()"
      for (const m of a.texto.matchAll(/\s(?:on[a-z]{2,20}|@[a-z]{2,20})\s{0,5}=\s{0,5}(["'])([^"'\n]{1,300})\1/gi))
        for (const x of m[2].matchAll(/(?<![\w$.])([\w$]{1,100})\s{0,5}\(/g)) { const r = buscar(x[1], false, true, false); if (r) unir(fid, r[0].id, 'llama', r[1]); }
  }
  const sale = new Map(), entra = new Map();
  for (const id of nodos.keys()) { sale.set(id, []); entra.set(id, []); }
  for (const e of aristas.values()) { sale.get(e.de).push(e); entra.get(e.a).push(e); }
  return { nodos, aristas: [...aristas.values()], sale, entra, externos, aviso, archivos: archivos.length };
}

// ---------- Consultas ----------
const marca = (e) => (e.seguro ? '[directo]' : '[inferido]');
const donde = (n) => `${n.id} (${n.tipo}, línea ${n.linea})`;
function imprimir(tit, xs, f) {
  console.log(`\n${tit}: ${xs.length}`);
  for (const x of xs.slice(0, LIM.lista)) console.log('  - ' + f(x));
  if (xs.length > LIM.lista) console.log(`  … y ${xs.length - LIM.lista} más`);
}
function hallar(g, q) {
  const c = limpiar(q ?? ''); if (!c) fallo('falta el nombre.');
  if (g.nodos.has(c)) return g.nodos.get(c);
  const todos = [...g.nodos.values()], b = c.toLowerCase();
  let r = todos.filter((n) => n.nombre === c || n.nombre.endsWith('.' + c) && n.tipo !== 'archivo');
  if (!r.length) r = todos.filter((n) => n.nombre.toLowerCase() === b || n.tipo === 'archivo' && n.id.toLowerCase().endsWith('/' + b));
  if (r.length === 1) return r[0];
  if (!r.length) r = todos.filter((n) => n.id.toLowerCase().includes(b));
  if (r.length === 1) return r[0];
  if (!r.length) fallo(`no encontré ${c}.`);
  imprimir(`"${c}" es ambiguo. Repite con uno de estos identificadores`, r, donde);
  process.exit(2);
}
function ciclos(g) { // Componentes fuertemente conexas (Tarjan iterativo) sobre imports
  const idx = new Map(), low = new Map(), en = new Set(), pila = [], res = []; let k = 0;
  const vec = (v) => g.sale.get(v).filter((e) => e.tipo === 'importa').map((e) => e.a);
  for (const n of g.nodos.values()) {
    if (n.tipo !== 'archivo' || idx.has(n.id)) continue;
    const abrir = (v) => { idx.set(v, k); low.set(v, k++); pila.push(v); en.add(v); return { v, hijos: vec(v), i: 0 }; };
    const trab = [abrir(n.id)];
    while (trab.length) {
      const f = trab.at(-1);
      if (f.i < f.hijos.length) {
        const w = f.hijos[f.i++];
        if (!idx.has(w)) trab.push(abrir(w)); else if (en.has(w)) low.set(f.v, Math.min(low.get(f.v), idx.get(w)));
      } else {
        trab.pop();
        if (trab.length) low.set(trab.at(-1).v, Math.min(low.get(trab.at(-1).v), low.get(f.v)));
        if (low.get(f.v) === idx.get(f.v)) { const c = []; let w; do { w = pila.pop(); en.delete(w); c.push(w); } while (w !== f.v); if (c.length > 1) res.push(c.sort()); }
      }
    }
  }
  return res;
}
const grado = (g, id) => g.sale.get(id).length + g.entra.get(id).length;

const CMD = {
  informe(g) {
    const ns = [...g.nodos.values()], sim = ns.filter((n) => n.tipo !== 'archivo');
    console.log(`Archivos: ${g.archivos} | Símbolos: ${sim.length} | Relaciones: ${g.aristas.length} (${g.aristas.filter((e) => !e.seguro).length} inferidas)`);
    const top = (xs) => xs.filter((n) => g.entra.get(n.id).length).sort((a, b) => g.entra.get(b.id).length - g.entra.get(a.id).length).slice(0, 12);
    const f = (n) => `${donde(n)}: usado desde ${g.entra.get(n.id).length} sitios`;
    imprimir('Archivos más importados', top(ns.filter((n) => n.tipo === 'archivo')), f);
    imprimir('Símbolos más usados', top(sim), f);
    imprimir('Paquetes externos', [...g.externos].sort((a, b) => b[1] - a[1]), ([n, c]) => `${n} (${c})`);
    imprimir('Ciclos de imports', ciclos(g), (c) => c.slice(0, 8).join(', ') + (c.length > 8 ? ` y ${c.length - 8} más` : ''));
    imprimir('Funciones sin uso detectado (verificar)', sim.filter((n) => n.tipo === 'función' && !g.entra.get(n.id).length), donde);
  },
  buscar(g, q) {
    const c = limpiar(q ?? '').toLowerCase(); if (!c) fallo('falta el texto.');
    imprimir('Coincidencias', [...g.nodos.values()].filter((n) => n.id.toLowerCase().includes(c)).sort((a, b) => grado(g, b.id) - grado(g, a.id)), donde);
  },
  explica(g, q) {
    const n = hallar(g, q); console.log(donde(n));
    if (n.tipo === 'archivo') imprimir('Define', [...g.nodos.values()].filter((x) => x.archivo === n.id && x !== n), donde);
    if (n.tipo === 'clase') imprimir('Define', [...g.nodos.values()].filter((x) => x.id.startsWith(n.id + '.')), donde);
    imprimir('Usa', g.sale.get(n.id), (e) => `${e.tipo} ${donde(g.nodos.get(e.a))} ${marca(e)}`);
    imprimir('Lo usan', g.entra.get(n.id), (e) => `${donde(g.nodos.get(e.de))} ${e.tipo} ${marca(e)}`);
  },
  camino(g, a, b) {
    const x = hallar(g, a), y = hallar(g, b), prev = new Map([[x.id, null]]), cola = [x.id];
    for (let i = 0; i < cola.length && !prev.has(y.id); i++) {
      const v = cola[i], n = g.nodos.get(v);
      const paso = (w, t) => { if (!prev.has(w)) { prev.set(w, [v, t]); cola.push(w); } };
      for (const e of g.sale.get(v)) paso(e.a, `${e.tipo} ${marca(e)}`);
      for (const e of g.entra.get(v)) paso(e.de, `es usado (${e.tipo}) por ${marca(e)}`);
      if (n.tipo === 'archivo') { for (const s of g.contenido.get(v) ?? []) paso(s, 'define'); } else paso(n.archivo, 'está en');
    }
    if (!prev.has(y.id)) return console.log('No hay conexión detectada.');
    const ps = []; for (let v = y.id; v; v = prev.get(v)?.[0]) ps.unshift([v, prev.get(v)?.[1]]);
    for (const [v, t] of ps) console.log((t ? `  -> ${t}: ` : '') + donde(g.nodos.get(v)));
  },
  impacto(g, q) {
    const n = hallar(g, q), nivel = new Map([[n.id, 0]]), cola = [n.id];
    if (n.tipo === 'archivo') for (const s of g.contenido.get(n.id) ?? []) { nivel.set(s, 0); cola.push(s); }
    for (let i = 0; i < cola.length; i++) for (const e of g.entra.get(cola[i])) if (!nivel.has(e.de)) { nivel.set(e.de, nivel.get(cola[i]) + 1); cola.push(e.de); }
    console.log(donde(n));
    imprimir('Dependen de esto', [...nivel].filter(([, k]) => k > 0), ([v, k]) => `nivel ${k}: ${donde(g.nodos.get(v))}`);
  },
  html(g, _a, _b, raiz) {
    const ns = [...g.nodos.values()].sort((a, b) => grado(g, b.id) - grado(g, a.id)).slice(0, LIM.html);
    const pos = new Map(ns.map((n, i) => [n.id, i]));
    const datos = {
      total: g.nodos.size,
      n: ns.map((n) => [n.id, n.nombre, n.tipo, n.linea, n.archivo.includes('/') ? n.archivo.split('/').slice(0, 2).slice(0, n.archivo.split('/').length - 1).join('/') : 'raíz']),
      e: [...g.aristas.filter((e) => pos.has(e.de) && pos.has(e.a)).map((e) => [pos.get(e.de), pos.get(e.a), e.tipo, e.seguro ? 1 : 0]),
        ...ns.filter((n) => n.tipo !== 'archivo' && pos.has(n.archivo)).map((n) => [pos.get(n.archivo), pos.get(n.id), 'define', 1])],
    };
    const dir = path.join(raiz, SALIDA);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.lstatSync(dir).isDirectory()) fallo(`${SALIDA} no es una carpeta normal.`);
    const fin = path.join(dir, 'grafo.html'), tmp = path.join(dir, `.tmp-${process.pid}-${Date.now()}`);
    fs.writeFileSync(tmp, pagina(datos), { flag: 'wx' });
    fs.renameSync(tmp, fin); // reemplaza un enlace simbólico en vez de seguirlo
    console.log(`Creado ${SALIDA}/grafo.html con ${ns.length} de ${g.nodos.size} nodos.`);
  },
};

// ---------- Página ----------
function pagina(datos) {
  const css = `:root{color-scheme:light dark;--f:#f7f8fa;--t:#1b2430;--s:#5b6675;--p:#fff;--b:#d5dae1}@media(prefers-color-scheme:dark){:root{--f:#12161c;--t:#e6eaf0;--s:#9aa5b4;--p:#1b2129;--b:#323b47}}*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,sans-serif;background:var(--f);color:var(--t);height:100vh;display:grid;grid-template-columns:1fr 320px}#z{position:relative;min-width:0;min-height:0;overflow:hidden}canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}aside{background:var(--p);border-left:1px solid var(--b);padding:16px;overflow:auto;overflow-wrap:anywhere}input{width:100%;padding:8px 10px;font:inherit;color:inherit;background:var(--f);border:1px solid var(--b);border-radius:6px}h1{font-size:16px;margin:0 0 10px}h2{font-size:14px;margin:18px 0 4px}p{color:var(--s);margin:8px 0}button{display:block;width:100%;text-align:left;font:inherit;color:inherit;background:none;border:0;border-radius:4px;padding:4px 6px;cursor:pointer;overflow-wrap:anywhere}button:hover,button:focus-visible{background:var(--f)}@media(max-width:700px){body{grid-template-columns:1fr;grid-template-rows:55vh 1fr}aside{border-left:0;border-top:1px solid var(--b)}}`;
  const js = `(${cliente.toString()})();`;
  const h = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
  const json = JSON.stringify(datos).replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${h(js)}; style-src ${h(css)}; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mapa del proyecto</title><style>${css}</style></head><body><div id="z"><canvas id="c" aria-label="Mapa del proyecto"></canvas></div><aside><h1>Mapa del proyecto</h1><input id="q" type="search" placeholder="Buscar archivo o función" aria-label="Buscar archivo o función"><div id="d"></div></aside><script type="application/json" id="g">${json}</script><script>${js}</script></body></html>`;
}
function cliente() { // Se ejecuta en el navegador. Solo textContent, nunca innerHTML.
  const G = JSON.parse(document.getElementById('g').textContent);
  const c = document.getElementById('c'), x = c.getContext('2d'), d = document.getElementById('d'), q = document.getElementById('q');
  const grupos = [...new Set(G.n.map((n) => n[4]))];
  const color = (g) => `hsl(${(grupos.indexOf(g) * 137.5) % 360} 60% 52%)`;
  const N = G.n.map((n, i) => ({ id: n[0], nom: n[1], tipo: n[2], lin: n[3], col: color(n[4]), x: Math.cos(i * 2.4) * 14 * Math.sqrt(i + 1), y: Math.sin(i * 2.4) * 14 * Math.sqrt(i + 1), vx: 0, vy: 0, v: [] }));
  for (const [a, b, t, s] of G.e) { N[a].v.push([b, t, s, 1]); N[b].v.push([a, t, s, 0]); }
  for (const n of N) n.r = (n.tipo === 'archivo' ? 5 : 3) + Math.min(9, Math.sqrt(n.v.length));
  let calor = 1, esc = 1, ox = 0, oy = 0, sel = -1, auto = true;
  const paso = () => {
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j], dx = a.x - b.x || 0.1, dy = a.y - b.y || 0.1, k = 500 / (dx * dx + dy * dy + 30);
      a.vx += dx * k; a.vy += dy * k; b.vx -= dx * k; b.vy -= dy * k;
    }
    for (const [i, j] of G.e) { const a = N[i], b = N[j], k = 0.06 / Math.sqrt(Math.min(a.v.length, b.v.length) || 1); const dx = (b.x - a.x) * k, dy = (b.y - a.y) * k; a.vx += dx; a.vy += dy; b.vx -= dx; b.vy -= dy; }
    for (const n of N) { n.vx -= n.x * 0.015; n.vy -= n.y * 0.015; const v = Math.hypot(n.vx, n.vy), m = 25 * calor; if (v > m) { n.vx *= m / v; n.vy *= m / v; } n.x += n.vx; n.y += n.vy; n.vx *= 0.6; n.vy *= 0.6; }
    calor *= 0.985;
  };
  const encajar = () => {
    if (!N.length) return;
    const xs = N.map((n) => n.x), ys = N.map((n) => n.y), a = Math.min(...xs), b = Math.max(...xs), e = Math.min(...ys), f = Math.max(...ys);
    esc = Math.min(2.5, c.clientWidth / (b - a + 120), c.clientHeight / (f - e + 80)); ox = -(a + b) / 2 * esc; oy = -(e + f) / 2 * esc;
  };
  const pintar = () => {
    const w = c.clientWidth, h = c.clientHeight, p = devicePixelRatio || 1;
    if (c.width !== Math.round(w * p) || c.height !== Math.round(h * p)) { c.width = Math.round(w * p); c.height = Math.round(h * p); }
    const est = getComputedStyle(document.body), tinta = est.color, fondo = est.backgroundColor;
    x.setTransform(p, 0, 0, p, 0, 0); x.clearRect(0, 0, w, h);
    const X = (n) => n.x * esc + ox + w / 2, Y = (n) => n.y * esc + oy + h / 2;
    const cerca = sel < 0 ? null : new Set([sel, ...N[sel].v.map((v) => v[0])]);
    x.strokeStyle = tinta;
    for (const [a, b] of G.e) { const on = sel < 0 || a === sel || b === sel; x.globalAlpha = on ? (sel < 0 ? 0.16 : 0.6) : 0.03; x.beginPath(); x.moveTo(X(N[a]), Y(N[a])); x.lineTo(X(N[b]), Y(N[b])); x.stroke(); }
    N.forEach((n, i) => { x.globalAlpha = !cerca || cerca.has(i) ? 1 : 0.15; x.fillStyle = n.col; x.beginPath(); x.arc(X(n), Y(n), n.r * Math.max(0.6, Math.min(esc, 1.6)), 0, 7); x.fill(); if (i === sel) { x.lineWidth = 2; x.stroke(); x.lineWidth = 1; } });
    x.font = '12px system-ui,sans-serif'; x.textAlign = 'center'; x.lineJoin = 'round';
    const cajas = [];
    const orden = N.map((_, i) => i).sort((a, b) => (b === sel) - (a === sel) || N[b].v.length - N[a].v.length);
    for (const i of orden) {
      if (cerca && !cerca.has(i)) continue;
      const n = N[i], t = n.tipo === 'archivo' ? n.nom.split('/').pop() : n.nom, m = x.measureText(t).width / 2 + 4, px = X(n), py = Y(n) - n.r * Math.max(0.6, Math.min(esc, 1.6)) - 5;
      if (cajas.some((k) => Math.abs(k[0] - px) < k[2] + m && Math.abs(k[1] - py) < 15)) continue;
      cajas.push([px, py, m]); x.globalAlpha = 1; x.strokeStyle = fondo; x.lineWidth = 3; x.strokeText(t, px, py); x.lineWidth = 1; x.fillStyle = tinta; x.fillText(t, px, py);
      if (cajas.length > 150) break;
    }
    x.globalAlpha = 1;
  };
  const el = (t, s) => { const e = document.createElement(t); e.textContent = s; d.append(e); return e; };
  const boton = (i, extra) => { el('button', N[i].id + (extra || '')).onclick = () => elegir(i); };
  const elegir = (i) => { sel = i; panel(); pintar(); };
  const panel = () => {
    d.replaceChildren();
    const b = q.value.trim().toLowerCase();
    if (b) { const r = N.map((_, i) => i).filter((i) => N[i].id.toLowerCase().includes(b)); el('p', r.length + ' resultados'); r.slice(0, 50).forEach((i) => boton(i)); return; }
    if (sel < 0) { el('p', `${N.length} de ${G.total} nodos. El color indica la carpeta. Toca un punto para ver sus conexiones.`); return; }
    const n = N[sel]; el('h2', n.nom); el('p', `${n.tipo}, línea ${n.lin}`);
    for (const [s, t] of [[1, 'Usa o define'], [0, 'Lo usan']]) { const v = n.v.filter((e) => e[3] === s); if (v.length) { el('h2', `${t} (${v.length})`); v.slice(0, 100).forEach((e) => boton(e[0], ` · ${e[1]}${e[2] ? '' : ' (inferido)'}`)); } }
  };
  q.oninput = () => { panel(); };
  let ini = null;
  c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); ini = [e.clientX, e.clientY, ox, oy, false]; };
  c.onpointermove = (e) => { if (!ini) return; const dx = e.clientX - ini[0], dy = e.clientY - ini[1]; if (Math.hypot(dx, dy) > 4) ini[4] = true; if (ini[4]) { auto = false; ox = ini[2] + dx; oy = ini[3] + dy; pintar(); } };
  c.onpointerup = (e) => {
    if (ini && !ini[4]) { const r = c.getBoundingClientRect(), mx = (e.clientX - r.left - ox - r.width / 2) / esc, my = (e.clientY - r.top - oy - r.height / 2) / esc; let m = -1, k = 18 / esc; N.forEach((n, i) => { const v = Math.hypot(n.x - mx, n.y - my); if (v < k) { k = v; m = i; } }); q.value = ''; elegir(m); }
    ini = null;
  };
  c.onpointercancel = () => { ini = null; };
  c.addEventListener('wheel', (e) => { e.preventDefault(); auto = false; const r = c.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2, f = Math.exp(-e.deltaY * 0.0015), n = Math.max(0.05, Math.min(8, esc * f)), k = n / esc; ox = mx - (mx - ox) * k; oy = my - (my - oy) * k; esc = n; pintar(); }, { passive: false });
  addEventListener('resize', () => { if (auto) encajar(); pintar(); });
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', pintar);
  const ciclo = () => { if (calor > 0.03) { paso(); if (auto) encajar(); pintar(); requestAnimationFrame(ciclo); } };
  panel(); for (let i = 0; i < 60; i++) paso(); encajar(); pintar(); ciclo();
}

// ---------- Inicio ----------
const [cmd, a1, a2] = process.argv.slice(2);
if (!cmd || !Object.hasOwn(CMD, cmd)) fallo('usa: informe | buscar X | explica X | camino A B | impacto X | html');
const raiz = process.cwd();
if (raiz === path.parse(raiz).root || raiz === os.homedir()) fallo('ejecútalo dentro de la carpeta de un proyecto.');
const g = construir(raiz);
g.contenido = new Map();
for (const n of g.nodos.values()) if (n.tipo !== 'archivo') { if (!g.contenido.has(n.archivo)) g.contenido.set(n.archivo, []); g.contenido.get(n.archivo).push(n.id); }
CMD[cmd](g, a1, a2, raiz);
const v = g.aviso, avisos = [v.enlaces && `${v.enlaces} enlaces simbólicos omitidos`, v.secretos && `${v.secretos} archivos sensibles omitidos`, v.grandes && `${v.grandes} archivos de más de 1 MB omitidos`, v.ilegibles && `${v.ilegibles} elementos ilegibles`, v.limite && 'se alcanzó el límite: el grafo está incompleto'].filter(Boolean);
if (avisos.length) console.log('\nAvisos: ' + avisos.join('; ') + '.');
