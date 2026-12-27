/* Adaptador «terreno sin base» (NG-FP-7): misma interfaz que ps/fp-medir.js, pero TODO queda en el teléfono (IndexedDB)
   y se respalda como paquete JSON (formato fitopulso_ng_paquete_v1) compatible con el núcleo ng (lugares, recursos, hechos, vínculos).
   Solución TRANSITORIA autorizada por el Director (08-12-2026): nada se sube a la base alojada; el paquete se incorpora después tal cual.
   Reglas: solo agregar (add, nunca put/delete); corregir = hecho de anulación; cada registro lleva su SHA-256. */
/* ?prueba usa otra base del teléfono: una prueba en casa nunca se mezcla con los datos reales del predio */
const DBN = new URLSearchParams(location.search).has("prueba") ? "fp-copia-recorrido-prueba" : "fp-copia-recorrido", OTRA = DBN === "fp-copia-recorrido" ? "fp-copia-recorrido-prueba" : "fp-copia-recorrido", VER = 1;   // COPIA DE PRUEBA: nunca abre las bases de Medir (fp-terreno…)
let db = null;
const abrirBase = (nombre) => new Promise((res, rej) => {
    const r = indexedDB.open(nombre, VER);
    r.onupgradeneeded = () => { const d = r.result;
      d.createObjectStore("lugares", { keyPath: "id" }); d.createObjectStore("recursos", { keyPath: "id" });
      const h = d.createObjectStore("hechos", { keyPath: "id" }); h.createIndex("tipo", "tipo");
      d.createObjectStore("vinculos", { keyPath: "clave" }); d.createObjectStore("meta", { keyPath: "k" }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
const abrir = async () => (db = db || (await abrirBase(DBN)));
const tx = async (st, modo, f) => { const d = await abrir(); return new Promise((res, rej) => { const t = d.transaction(st, modo); let out; Promise.resolve(f(t)).then((v) => (out = v)); t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error("transacción abortada")); }); };
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const todos = (st) => tx([st], "readonly", (t) => req(t.objectStore(st).getAll()));
const meta = async (k) => (await tx(["meta"], "readonly", (t) => req(t.objectStore("meta").get(k))))?.v ?? null;
const setMeta = (k, v) => tx(["meta"], "readwrite", (t) => { t.objectStore("meta").put({ k, v }); });   // meta es configuración, no registro

/* ---- huella: JSON canónico (claves ordenadas, sin espacios) → SHA-256 hex ---- */
export function canon(v) { if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v); }
export async function sha256(txt) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const sinSha = (r) => { const { sha256: _s, clave: _c, ...x } = r; return x; };
async function sellar(r) { return { ...r, sha256: await sha256(canon(sinSha(r))) }; }

/* ---- agregar (nunca reemplaza) ---- */
async function agregar(st, r) { const s = await sellar(r); if (st === "vinculos") s.clave = [s.de, s.relacion, s.a_hecho || "", s.a_recurso || "", s.a_fuente || "", s.a_caso || ""].join("|");
  await tx([st], "readwrite", (t) => { t.objectStore(st).add(s); }); avisar(); return s; }
const uid = (p) => p + "_" + crypto.randomUUID();
const ahora = () => new Date().toISOString();

/* ---- identidad: responsable escrito una vez; organización y predio desde la ficha oficial ---- */
/* Varios predios: cada ficha oficial se guarda por separado y una sola está activa. Lo que dejó la versión de un predio («ficha», «ultimo_envio»,
   «ultimo_respaldo») se lee sin tocarlo: es del primer predio. */
async function fichasMapa() { const m = await meta("fichas"); if (m) return m; const f = await meta("ficha"); return f ? { [f.predio.id]: f } : {}; }
export async function fichas() { return Object.values(await fichasMapa()); }
export async function ficha() { const m = await fichasMapa(); return m[await meta("predio_activo")] || Object.values(m)[0] || null; }
export async function activar(pid) { if (!(await fichasMapa())[pid]) throw new Error("Ese predio no está en este teléfono"); await setMeta("predio_activo", pid); }
const heredado = async (k, pid) => ((await meta("ficha"))?.predio.id === pid ? await meta(k) : null);
/* Código del predio dentro de FitoPocket: 11 bytes, sin «/» y distinto entre los predios del teléfono. Una vez usado no cambia. */
async function codigoEquipo(f) {
  const c = (await meta("codigos_equipo")) || {}, pid = f.predio.id; if (c[pid]) return c[pid];
  const largo = (s) => new TextEncoder().encode(s).length, otros = new Set(Object.entries(c).filter(([k]) => k !== pid).map(([, v]) => v)); const cod = String(f.predio.codigo || "").trim(); let r = cod;
  if (!r || largo(r) > 11 || r.includes("/") || otros.has(r)) { const base = cod.normalize("NFD").replace(/[^A-Za-z0-9-]/g, "").slice(0, 8) || "P"; for (let k = 2; ; k++) if (!otros.has((r = `${base}-${k}`))) break; }
  await setMeta("codigos_equipo", { ...c, [pid]: r }); return r;
}
export async function cargarFicha(txt) {
  const f = JSON.parse(txt);
  if (f.formato !== "fitopulso_ficha_predio_v1" || !f.empresa?.id || !f.predio?.id || !Array.isArray(f.sectores) || !f.sectores.length) throw new Error("No es una ficha de predio válida");
  const { sha256: s, ...cuerpo } = f; if (s && s !== (await sha256(canon(cuerpo)))) throw new Error("La ficha está alterada (SHA-256 distinto)");
  const F = await fichasMapa(), suyos = new Set(f.sectores.map((x) => x.id));
  for (const o of Object.values(F)) if (o.predio.id !== f.predio.id && o.sectores.some((x) => suyos.has(x.id))) throw new Error("Esta ficha repite sectores del predio " + o.predio.nombre + ": no se carga");
  const L = new Map((await todos("lugares")).map((l) => [l.id, l]));
  const nuevos = [{ id: f.empresa.id, org_id: f.empresa.id, padre: null, nivel: "org", codigo: f.empresa.codigo || f.empresa.id, nombre: f.empresa.nombre },
    { id: f.predio.id, org_id: f.empresa.id, padre: f.empresa.id, nivel: "predio", codigo: f.predio.codigo, nombre: f.predio.nombre },
    ...f.sectores.map((x) => ({ id: x.id, org_id: f.empresa.id, padre: f.predio.id, nivel: "sector", codigo: x.codigo, nombre: x.nombre || "Sector " + x.codigo }))];
  for (const l of nuevos) if (!L.has(l.id)) await agregar("lugares", l);
  const activa = await ficha(); await setMeta("fichas", { ...F, [f.predio.id]: { empresa: f.empresa, predio: f.predio, sectores: f.sectores, fuente: f.fuente || null, sha256: s || null } });
  if (!activa) await setMeta("predio_activo", f.predio.id); return f;
}
let ses = null;
export async function entrar(nombre) { nombre = String(nombre || "").trim(); if (nombre.length < 3) throw new Error("Escriba nombre y apellido del responsable"); await setMeta("responsable", nombre); ses = { uid: nombre }; return nombre; }
export async function salir() {}   // los datos se quedan: no se borran al salir
export async function sesion() { const n = await meta("responsable"); const f = await ficha(); return n && f ? { uid: n } : null; }
export async function membresia() { const f = await ficha(); return f ? { org_id: f.empresa.id, rol: "asesor" } : null; }
export async function esperarDatos() { return true; }
const cbs = []; const avisar = () => cbs.forEach((f) => { try { f(); } catch (e) {} });
export async function cambios(cb) { cbs.push(cb); return () => {}; }
export async function reconectar() {}
async function responsable() { return (await meta("responsable")) || "?"; }

/* ---- lectura en la forma que usa la app ---- */
async function anulados() { const v = await todos("vinculos"); return new Set(v.filter((x) => x.relacion === "anula").map((x) => x.a_hecho)); }
export async function puntos(org) {
  const L = await todos("lugares"); const H = await todos("hechos"); const x = await anulados();
  return L.filter((l) => l.nivel === "punto" && l.org_id === org).map((l) => { const alta = H.filter((h) => h.lugar_id === l.id && h.tipo === "observacion" && h.datos?.evento === "alta_punto" && !x.has(h.id)).pop();
    return { id: l.id, org_id: l.org_id, sector: l.padre, codigo: l.codigo, ref: l.nombre || "", nave: l.nave, linea: l.linea, poste: l.poste, lat: l.lat, lon: l.lon, precision_m: alta?.datos?.precision_m ?? null, libre: 0, orden: alta ? Date.parse(alta.hecho_en) : 0 }; })
    .sort((a, b) => a.orden - b.orden);
}
export async function sectores() { const f = await ficha(); return f ? f.sectores : []; }
export async function calibraciones() { return []; }   // Pino: sin calibración de campo todavía
export async function mediciones(org, desde) {
  const H = await todos("hechos"); const V = await todos("vinculos"); const x = await anulados();
  const notas = (id) => V.filter((v) => v.a_hecho === id && v.relacion === "se_basa_en").map((v) => H.find((h) => h.id === v.de)).filter((h) => h && h.tipo === "nota" && !x.has(h.id)).map((h) => h.texto).join(" · ") || null;
  const riegos = H.filter((h) => h.tipo === "riego" && !x.has(h.id));
  return H.filter((h) => h.tipo === "medicion_suelo" && h.org_id === org && h.hecho_en >= desde && !x.has(h.id)).map((h) => {
    const r = riegos.filter((r) => r.lugar_id === h.datos.sector_id && r.hecho_en <= h.hecho_en).sort((a, b) => (a.hecho_en < b.hecho_en ? 1 : -1))[0];
    return { id: h.id, punto_id: h.lugar_id, prof: h.datos.prof, hum: h.datos.hum_raw / 10, ce: h.datos.ce_raw / 1000, temp: h.datos.temp_raw / 10, medido_en: h.hecho_en,
      min_riego: r ? Math.round((Date.parse(h.hecho_en) - Date.parse(r.hecho_en)) / 60000) : null, nota: notas(h.id) }; }).sort((a, b) => (a.medido_en < b.medido_en ? -1 : 1));
}
export async function ultimoRiego(org, sector) { const x = await anulados();
  const r = (await todos("hechos")).filter((h) => h.tipo === "riego" && h.lugar_id === sector && !x.has(h.id)).sort((a, b) => (a.hecho_en < b.hecho_en ? 1 : -1))[0];
  return r ? { id: r.id, ts: r.hecho_en, origen: r.datos.informado_por, sector } : null; }
export async function misRiegos() { return []; }

/* ---- escritura ---- */
async function instrumento(org, nombre, fw) { const id = "rec_" + org + "_" + String(nombre).replace(/[^A-Za-z0-9-]/g, "") + (fw ? "_" + fw.replace(/[^A-Za-z0-9-]/g, "") : "");
  if (!(await todos("recursos")).some((r) => r.id === id)) await agregar("recursos", { id, org_id: org, tipo: "instrumento", nombre,
    detalle: { sonda: "THC-S RS-485", firmware_declarado: fw || "no informado por el equipo", calibracion: "de fábrica, sin ajuste de campo", trama: "V,hum×10,ce×1000,temp×10" } });
  return id; }
export async function guardarMedicion(org, m) {
  const yo = await responsable(); const id = uid("med"); const rec = await instrumento(org, m.instrumento || "FitoPocket", m.firmware);
  const h = await agregar("hechos", { id, org_id: org, lugar_id: m.punto_id, ciclo_id: null, tipo: "medicion_suelo", etapa: "observado", naturaleza: "original",
    hecho_en: m.medido_en, autor: yo, origen: "instrumento", texto: "Medición " + (m.codigo || "") + " " + m.prof + " cm",
    datos: { prof: m.prof, hum_raw: m.hum_raw, ce_raw: m.ce_raw, temp_raw: m.temp_raw, unidades: { hum_raw: "0,1 % vol.", ce_raw: "µS/cm (÷1000 = dS/m)", temp_raw: "0,1 °C" },
      promedio: { hum: m.hum, ce: m.ce, temp: m.temp }, n_lecturas: m.n_lecturas, metodo: "promedio_app", firmware: m.firmware || null, instrumento: m.instrumento, calibracion: "de fábrica (THC-S), sin ajuste de campo",
      como: m.como, sector_id: m.sector, guardado_en: ahora() } });
  await agregar("vinculos", { de: id, relacion: "usa", a_recurso: rec, autor: yo, creado: ahora() });
  if (m.riego_id) await agregar("vinculos", { de: id, relacion: "informado_por", a_hecho: m.riego_id, autor: yo, creado: ahora() });
  return h;
}
export async function anular(org, _tabla, ref, motivo) { const yo = await responsable(); const H = await todos("hechos"); const d = H.find((h) => h.id === ref); if (!d) throw new Error("No existe " + ref);
  const id = uid("anu"); await agregar("hechos", { id, org_id: d.org_id, lugar_id: d.lugar_id, ciclo_id: null, tipo: "anulacion", etapa: null, naturaleza: "decision", hecho_en: ahora(), autor: yo, origen: "persona", texto: "Corrección: " + motivo, datos: { anula: ref, motivo } });
  await agregar("vinculos", { de: id, relacion: "anula", a_hecho: ref, autor: yo, creado: ahora() }); return { id }; }
export async function nota(org, ref, texto) { const yo = await responsable(); const d = (await todos("hechos")).find((h) => h.id === ref); const id = uid("not");
  await agregar("hechos", { id, org_id: d.org_id, lugar_id: d.lugar_id, ciclo_id: null, tipo: "nota", etapa: null, naturaleza: "original", hecho_en: ahora(), autor: yo, origen: "persona", texto, datos: { sobre: ref } });
  await agregar("vinculos", { de: id, relacion: "se_basa_en", a_hecho: ref, autor: yo, creado: ahora() }); return { id }; }
/* Punto fijo: id permanente (pt_<uuid>), etiqueta física (código), referencia física opcional; GPS y precisión van en el hecho «alta_punto» (complementario). */
export async function crearPunto(org, p) {
  const yo = await responsable(); const L = await todos("lugares");
  if (L.some((l) => l.nivel === "punto" && l.padre === p.sector && l.codigo.toUpperCase() === String(p.codigo).toUpperCase())) throw new Error("Ya existe la etiqueta " + p.codigo + " en este sector");
  const id = uid("pt");
  await agregar("lugares", { id, org_id: org, padre: p.sector, nivel: "punto", codigo: p.codigo, nombre: p.ref || null, nave: null, linea: null, poste: null, lat: p.lat ?? null, lon: p.lon ?? null });
  await agregar("hechos", { id: uid("alt"), org_id: org, lugar_id: id, ciclo_id: null, tipo: "observacion", etapa: "observado", naturaleza: "original", hecho_en: ahora(), autor: yo, origen: "persona",
    texto: "Alta del punto " + p.codigo + (p.ref ? " · " + p.ref : "") + (p.nota ? " · " + p.nota : ""),
    datos: { evento: "alta_punto", etiqueta: p.codigo, referencia_fisica: p.ref || null, lat: p.lat ?? null, lon: p.lon ?? null, precision_m: p.precision_m ?? null, gps: p.lat != null ? "complementario" : "sin GPS", nota: p.nota || null } });
  return { id };
}
/* Riego anotado por el asesor (registro de lo hecho, con quién lo informó) */
export async function guardarRiego(org, sector, informado_por, cuando) { const yo = await responsable(); const id = uid("rie");
  await agregar("hechos", { id, org_id: org, lugar_id: sector, ciclo_id: null, tipo: "riego", etapa: "ejecutado", naturaleza: "original", hecho_en: cuando || ahora(), autor: yo, origen: "persona",
    texto: "Riego informado por " + informado_por, datos: { informado_por, anotado_en: ahora(), fuente: "anotado por el asesor en terreno" } });
  return { id, ts: cuando || ahora() }; }

/* ---- estado, persistencia y respaldo ---- */
export async function persistente() { try { return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false; } catch (e) { return false; } }
const respaldoDe = async (pid) => ((await meta("respaldos")) || {})[pid] || (await heredado("ultimo_respaldo", pid));
/* Los registros de un predio: su empresa, el predio, sus sectores y puntos, y los hechos, vínculos e instrumentos de esos lugares. Nunca de otro. */
async function delPredio(pid) {
  const [L, R, H, V] = await Promise.all(["lugares", "recursos", "hechos", "vinculos"].map(todos)); const p = L.find((l) => l.id === pid); if (!p) return { lugares: [], recursos: [], hechos: [], vinculos: [] };
  const ids = new Set([pid]); for (const nivel of ["sector", "punto"]) for (const l of L) if (l.nivel === nivel && ids.has(l.padre)) ids.add(l.id);
  const hechos = H.filter((h) => ids.has(h.lugar_id)), idh = new Set(hechos.map((h) => h.id)), vinculos = V.filter((v) => idh.has(v.de)), idr = new Set(vinculos.map((v) => v.a_recurso).filter(Boolean));
  return { lugares: L.filter((l) => l.id === p.padre || ids.has(l.id)), recursos: R.filter((r) => idr.has(r.id)), hechos, vinculos };
}
export async function estadoPredios() { const out = []; for (const f of await fichas()) { const n = (await delPredio(f.predio.id)).hechos.length, r = await respaldoDe(f.predio.id);
  out.push({ id: f.predio.id, nombre: f.predio.nombre, codigo: f.predio.codigo, registros: n, sinRespaldo: Math.max(0, n - (r?.hechos || 0)), ultimoRespaldo: r?.en || null }); } return out; }
export async function estado() { const E = await estadoPredios(), suma = (k) => E.reduce((a, x) => a + x[k], 0);
  return { conectado: false, local: true, registros: suma("registros"), sinRespaldo: suma("sinRespaldo"), ultimoRespaldo: E.map((x) => x.ultimoRespaldo).filter(Boolean).sort().pop() || null, predios: E, porSubir: 0, rechazos: [] }; }
/* Un paquete por predio, con el mismo formato de siempre */
export async function paquete(version, pid) {
  const f = pid ? (await fichasMapa())[pid] : await ficha(); const { lugares, recursos, hechos, vinculos } = await delPredio(f.predio.id);
  const limpio = (a) => a.map(({ clave, ...r }) => r).sort((a, b) => (canon(a) < canon(b) ? -1 : 1));
  const cuerpo = { lugares: limpio(lugares), recursos: limpio(recursos), hechos: limpio(hechos), vinculos: limpio(vinculos) };
  return { formato: "fitopulso_ng_paquete_v1", creado_en: ahora(), origen: { app: version, modo: "terreno sin base (transitorio, NG-FP-7)", responsable: await responsable() },
    ficha: { empresa: f?.empresa, predio: f?.predio, fuente: f?.fuente, sha256: f?.sha256 },
    resumen: { lugares: lugares.length, recursos: recursos.length, hechos: hechos.length, vinculos: vinculos.length },
    ...cuerpo, sha256_contenido: await sha256(canon(cuerpo)) };
}
export async function marcarRespaldo(p) { await setMeta("respaldos", { ...((await meta("respaldos")) || {}), [p.ficha.predio.id]: { en: p.creado_en, hechos: p.resumen.hechos, sha256: p.sha256_contenido } }); avisar(); }
/* Verificación: el archivo está íntegro (cada registro y el conjunto) y contiene, idénticos, todos los registros que el teléfono tiene de ese predio */
export async function verificar(txt) {
  const p = JSON.parse(txt); const malos = [];
  if (p.formato !== "fitopulso_ng_paquete_v1") throw new Error("No es un respaldo de FitoPocket");
  for (const k of ["lugares", "recursos", "hechos", "vinculos"]) for (const r of p[k]) if (r.sha256 !== (await sha256(canon(sinSha(r))))) malos.push(k + ":" + (r.id || r.de));
  const cuerpo = { lugares: p.lugares, recursos: p.recursos, hechos: p.hechos, vinculos: p.vinculos }; const okTodo = p.sha256_contenido === (await sha256(canon(cuerpo)));
  const suyos = await delPredio(p.ficha?.predio?.id); let faltan = 0, distintos = 0; for (const k of ["lugares", "recursos", "hechos", "vinculos"]) { const enArchivo = new Map(p[k].map((r) => [r.sha256, r]));
    for (const r of await todos(k)) { if (!enArchivo.has(r.sha256)) { const mismo = p[k].find((x) => (x.id || x.de + x.relacion) === (r.id || r.de + r.relacion)); if (mismo) distintos++; else if (suyos[k].some((x) => x.sha256 === r.sha256)) faltan++; } } }
  const n = p.lugares.length + p.recursos.length + p.hechos.length + p.vinculos.length;
  return { ok: !malos.length && okTodo && !distintos, integro: !malos.length && okTodo, registros: n, alterados: malos, faltanDelTelefono: faltan, distintos, creado_en: p.creado_en, predio: p.ficha?.predio?.nombre || "?" };
}
/* Recuperar en otro teléfono (o tras borrar datos): agrega lo que falta; si un id existe con otro contenido, se detiene sin tocar nada */
export async function restaurar(txt) {
  const v = await verificar(txt); if (!v.integro) throw new Error("El respaldo no está íntegro: no se restaura"); if (v.distintos) throw new Error("Hay registros con el mismo id y distinto contenido: no se restaura");
  const p = JSON.parse(txt); let n = 0;
  for (const k of ["lugares", "recursos", "hechos", "vinculos"]) { const ya = new Set((await todos(k)).map((r) => r.sha256));
    for (const r of p[k]) if (!ya.has(r.sha256)) { const s = { ...r }; if (k === "vinculos") s.clave = [s.de, s.relacion, s.a_hecho || "", s.a_recurso || "", s.a_fuente || "", s.a_caso || ""].join("|");
      await tx([k], "readwrite", (t) => { t.objectStore(k).add(s); }); n++; } }
  const F = await fichasMapa(); if (p.ficha?.predio && !F[p.ficha.predio.id]) { const activa = await ficha();
    await setMeta("fichas", { ...F, [p.ficha.predio.id]: { ...p.ficha, sectores: p.lugares.filter((l) => l.nivel === "sector" && l.padre === p.ficha.predio.id).map((l) => ({ id: l.id, codigo: l.codigo, nombre: l.nombre })) } }); if (!activa) await setMeta("predio_activo", p.ficha.predio.id); }
  if (!(await meta("responsable")) && p.origen?.responsable) await setMeta("responsable", p.origen.responsable);
  avisar(); return n;
}

/* ==== FitoPocket sin teléfono (COPIA DE PRUEBA): plan del recorrido e incorporación de lo que devuelve el equipo ==== */
/* Los puntos del recorrido que aún no existen quedan solo como PLAN (meta): el lugar se crea recién cuando llega una medición suya.
   Así un punto planificado y no medido no ensucia el respaldo. El id del plan es permanente: reenviar no lo cambia. */
export async function planificar(secs, n) {
  const L = (await todos("lugares")).filter((l) => l.nivel === "punto"), S = await sectores(), plan = (await meta("plan_puntos")) || {}, out = [];
  for (const sid of secs) { const s = S.find((x) => x.id === sid); if (!s) continue; const base = s.codigo.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "S";
    const hay = L.filter((l) => l.padre === sid).map((l) => ({ id: l.id, codigo: l.codigo })); const sale = hay.slice();
    for (let k = 1; sale.length < n; k++) { const codigo = `${base}-P${k}`; if (hay.some((x) => x.codigo.toUpperCase() === codigo.toUpperCase())) continue;
      const clave = sid + "|" + codigo; plan[clave] = plan[clave] || { id: uid("pt"), sector: sid, codigo }; sale.push({ id: plan[clave].id, codigo }); }
    out.push(...sale.sort((a, b) => a.codigo.localeCompare(b.codigo, "es", { numeric: true })).map((p) => ({ ...p, sector: sid, sector_codigo: s.codigo }))); }
  await setMeta("plan_puntos", plan); return out;
}
/* Un envío por predio */
export async function guardarEnvio(pid, e) { await setMeta("envios", { ...((await meta("envios")) || {}), [pid]: e }); }
export async function ultimoEnvio(pid) { return ((await meta("envios")) || {})[pid] || (await heredado("ultimo_envio", pid)); }
/* El envío que dejó la versión de un predio en la otra base (con o sin ?prueba): esos puntos también ocupan lugar en FitoPocket */
export async function envioOtraBase() { const o = await abrirBase(OTRA); try { return await new Promise((res, rej) => { const t = o.transaction(["meta"]), s = t.objectStore("meta"), a = s.get("ultimo_envio"), b = s.get("ficha"); t.oncomplete = () => res(a.result && b.result ? { ...a.result.v, predio: b.result.v.predio } : null); t.onerror = () => rej(t.error); }); } finally { o.close(); } }
export async function paraEquipo(pid) { const f = (await fichasMapa())[pid]; return { ...f, predio: { ...f.predio, codigo: await codigoEquipo(f) } }; }

const b64 = (b) => btoa(String.fromCharCode(...b));
/* 1.º a salvo: copia exacta de los 256 bytes, antes de acusar recibo a FitoPocket */
export async function guardarCrudos(lista, leer) {
  const filas = lista.map((b) => { const r = leer(b); return { k: `crudo:${r.boot}-${r.seq}-${r.crc}`, v: { b64: b64(b), recibido: ahora() } }; });
  const poner = (t) => { const s = t.objectStore("meta"); for (const f of filas) { const q = s.get(f.k); q.onsuccess = () => { if (!q.result) s.put(f); }; } };
  /* FitoPocket entrega cada registro una sola vez: la copia va también a la otra base (con y sin ?prueba), por si se recuperó desde el enlace equivocado */
  const otra = await abrirBase(OTRA); try { await new Promise((res, rej) => { const t = otra.transaction(["meta"], "readwrite"); poner(t); t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); }); } finally { otra.close(); }
  await tx(["meta"], "readwrite", poner);
}
async function crudos(leer) { return (await todos("meta")).filter((x) => x.k.startsWith("crudo:")).map((x) => { const b = Uint8Array.from(atob(x.v.b64), (c) => c.charCodeAt(0)); return { ...leer(b), recibido: x.v.recibido, b64: x.v.b64 }; }).sort((a, b) => a.seq - b.seq || a.boot - b.boot); }
/* Hora: la del registro; si no la tenía, la de un ajuste posterior en el mismo encendido; si nunca la hubo, estimada y marcada como tal */
function ponerHoras(R) {
  const base = new Map(); for (const r of R) if (r.epoch) base.set(r.boot, r.epoch - r.uptime);
  let antes = 0; for (const r of R) { r.t = r.epoch || (base.has(r.boot) ? base.get(r.boot) + r.uptime : 0); r.hora = r.epoch ? "del equipo" : r.t ? "calculada" : "estimada"; if (r.t) antes = Math.max(antes, r.t); r.min = antes; }
  let desp = 0; for (const r of R.slice().reverse()) { if (r.t) desp = r.t; else { const tope = Math.floor(Date.parse(r.recibido) / 1000); r.max = desp ? Math.min(desp, tope) : tope; } }
  const ini = new Map(); for (const r of R) if (!r.t) { if (!ini.has(r.boot)) ini.set(r.boot, Math.max(r.min, r.max - 86400)); r.t = Math.min(r.max, ini.get(r.boot) + r.uptime); }
}
const iso = (s) => new Date(s * 1000).toISOString();
const INS = ["no indicada", "lateral", "vertical"], MOM = [null, "antes", "durante", "después"], FER = [null, "no", "sí"];
const sinMenos1 = (v) => (v < 0 ? null : v);
/* 2.º convertir en hechos. El predio sale del id permanente del punto que trae cada registro, no del predio que esté a la vista. Se puede repetir cuantas veces haga falta: el id sale de los propios 256 bytes, así que un reenvío no duplica. */
export async function incorporarCrudos(leer) {
  const F = await fichasMapa(), cod = (await meta("codigos_equipo")) || {}, deSector = new Map(Object.values(F).flatMap((f) => f.sectores.map((s) => [s.id, f]))), codigos = new Set(Object.values(F).map((f) => cod[f.predio.id] || f.predio.codigo)), yo = await responsable(), plan = Object.values((await meta("plan_puntos")) || {});
  const R = await crudos(leer); ponerHoras(R);
  const H = new Set((await todos("hechos")).map((h) => h.id)), V = new Set((await todos("vinculos")).map((v) => v.clave)); let L = await todos("lugares"); const rec = new Set((await todos("recursos")).map((r) => r.id));
  const res = { nuevas: [], repetidas: 0, ajenas: [] };
  for (const r of R) {
    if (r.tipo !== 1) continue;
    const pid = r.id_canonico ? "pt_" + r.id_canonico : null; let lugar = pid && L.find((l) => l.id === pid && l.nivel === "punto"); const pl = !lugar && pid && plan.find((p) => p.id === pid);
    const f = deSector.get(lugar?.padre || pl?.sector);
    const motivo = !r.punto && !r.predio ? "sin punto" : !codigos.has(r.predio) ? "predio que este teléfono no tiene" : !f ? "punto que este teléfono no conoce" : r.predio !== (cod[f.predio.id] || f.predio.codigo) ? "el predio no coincide con el punto" : ![10, 20, 30].includes(r.prof) ? "profundidad fuera de 10, 20 y 30 cm" : null;
    if (motivo) { res.ajenas.push({ ...r, motivo, hora_iso: iso(r.t) }); continue; }
    const cuando = iso(r.t), org = f.empresa.id;
    if (pl) {   // primera medición de un punto planificado: ahora sí se crea, con el id que ya lleva FitoPocket
      let codigo = pl.codigo; if (L.some((l) => l.nivel === "punto" && l.padre === pl.sector && l.codigo.toUpperCase() === codigo.toUpperCase())) codigo += " (FitoPocket)";
      lugar = await agregar("lugares", { id: pid, org_id: org, padre: pl.sector, nivel: "punto", codigo, nombre: null, nave: null, linea: null, poste: null, lat: null, lon: null }); L.push(lugar);
      const ida = "alt_" + r.id_canonico; if (!H.has(ida)) { await agregar("hechos", { id: ida, org_id: org, lugar_id: pid, ciclo_id: null, tipo: "observacion", etapa: "observado", naturaleza: "original", hecho_en: cuando, autor: yo, origen: "persona", texto: "Alta del punto " + codigo + " (recorrido enviado a FitoPocket)",
        datos: { evento: "alta_punto", etiqueta: codigo, referencia_fisica: null, lat: null, lon: null, precision_m: null, gps: "sin GPS", nota: null } }); H.add(ida); }
    }
    const h = await sha256("fitopocket|" + r.b64), id = `med_${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
    const equipo = "FitoPocket-TEST", rid = `rec_${org}_${equipo}_${r.fw.replace(/[^A-Za-z0-9-]/g, "")}`;
    if (!rec.has(rid)) { await agregar("recursos", { id: rid, org_id: org, tipo: "instrumento", nombre: equipo, detalle: { sonda: "THC-S RS-485", firmware_declarado: r.fw, calibracion: "de fábrica, sin ajuste de campo", trama: "registro FW05 de 256 bytes" } }); rec.add(rid); }
    if (!H.has(id)) {
      await agregar("hechos", { id, org_id: org, lugar_id: pid, ciclo_id: null, tipo: "medicion_suelo", etapa: "observado", naturaleza: "original", hecho_en: cuando, autor: yo, origen: "instrumento", texto: `Medición ${lugar.codigo} ${r.prof} cm`,
        datos: { prof: r.prof, hum_raw: r.hum_raw, ce_raw: r.ce_raw, temp_raw: r.temp_raw, unidades: { hum_raw: "0,1 % vol.", ce_raw: "µS/cm (÷1000 = dS/m)", temp_raw: "0,1 °C" }, promedio: { hum: r.hum_raw / 10, ce: r.ce_raw / 1000, temp: r.temp_raw / 10 }, n_lecturas: 1, metodo: "lectura_unica_equipo",
          instrumento: equipo, calibracion: "de fábrica (THC-S), sin ajuste de campo", como: "recorrido en FitoPocket", sector_id: lugar.padre, guardado_en: r.recibido,
          hora: r.hora, hora_rango: r.hora === "estimada" ? { desde: r.min ? iso(r.min) : null, hasta: iso(r.max) } : null, estable: r.est_ok === 1, repetida_confirmada: !!(r.banderas & 4), bateria_baja: !!(r.banderas & 16),
          protocolo: { id: r.proto, version: r.proto_ver, insercion: INS[r.insercion] || null, momento: MOM[r.momento] || null, repeticion: r.repeticion }, dist_gotero_cm: sinMenos1(r.dist_gotero_cm), riego_min: sinMenos1(r.riego_min), fertirriego: FER[r.fertirriego] || null, bateria_mv: r.bat_mv,
          firmware: r.fw, equipo: { firmware: r.fw, sonda: r.sonda, boot: r.boot, seq: r.seq, visita: r.visita }, registro_original_b64: r.b64 } }); H.add(id);
      res.nuevas.push({ id, punto_id: pid, codigo: lugar.codigo, predio_id: f.predio.id, predio: f.predio.nombre, prof: r.prof, hora: r.hora, estable: r.est_ok === 1 });
    } else res.repetidas++;
    const cv = [id, "usa", "", rid, "", ""].join("|"); if (!V.has(cv)) { await agregar("vinculos", { de: id, relacion: "usa", a_recurso: rid, autor: yo, creado: ahora() }); V.add(cv); }
  }
  return res;
}
/* Resumen del último recorrido enviado: qué profundidades llegaron en cada punto, desde que se envió */
export async function avanceRecorrido(pid) {
  const e = await ultimoEnvio(pid); if (!e) return null; const x = await anulados(), H = (await todos("hechos")).filter((h) => h.tipo === "medicion_suelo" && h.datos.equipo && !x.has(h.id) && h.hecho_en >= e.en_dia);
  return e.puntos.map((p) => ({ ...p, prof: [10, 20, 30].map((d) => H.filter((h) => h.lugar_id === p.id && h.datos.prof === d).length) }));
}
