/* FitoPulso · Medir por puntos y Regué (piloto NG-FP-5, datos sintéticos). */
import * as BLE from "./ble.js";
import * as REC from "./recorrido.js";
const VERSION = "copia 2026.12.27-3 (de medir 2026.12.09-2)";
const Q = new URLSearchParams(location.search);
const PRUEBA = Q.has("prueba");
/* Modo terreno (NG-FP-7, transitorio): datos reales SOLO en el teléfono + respaldo en archivo; sin base alojada. Se recuerda en el teléfono. */
/* COPIA DE PRUEBA: solo modo terreno, sin base alojada; preferencias con nombre propio (comparte sitio con Medir). */
const T = true;
const A = await import("./local/fp-local.js");
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v, d) => (v == null ? "—" : Number(v).toFixed(d).replace(".", ","));
const hhmm = (iso) => new Date(iso).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const hm = (min) => (min == null ? "sin dato" : (min >= 60 ? Math.floor(min / 60) + " h " : "") + (min % 60) + " min");
const DEP = [10, 20, 30];
const pref = (k, d) => { try { const v = localStorage.getItem("fp-copia-recorrido-" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem("fp-copia-recorrido-" + k, JSON.stringify(v)); } catch (e) {} };
$("ver").textContent = VERSION + (PRUEBA ? " · modo prueba" : "");
if (T) { $("banda").innerHTML = PRUEBA ? 'COPIA DE PRUEBA · predios inventados · <span id="ver"></span>' : 'COPIA DE PRUEBA · aparte del Medir de siempre · <span id="ver"></span>'; $("banda").classList.add("terreno"); $("ver").textContent = VERSION;
  for (const id of ["bSim", "bRiego", "bResp", "selSec"]) $(id).hidden = id === "bSim" && !PRUEBA; $("titSec").hidden = true; $("ad").hidden = true; }
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

let ORG = null, ROL = null, SECTOR = pref("sector", null);   // lo que dejó la versión de un predio; ahora se recuerda por predio
let PTS = [], CAL = [], MED = [], RIEGO = null;
let refGuardada = null, cur = -1, dep = 0, how = "ruta", buf = [], esperarCambio = false, ultima = null, saving = null, undoT = null, inst = null, auto = pref("auto", false);

function vista(v) { for (const id of ["vEntrar", "vTerr", "vMed", "vReg"]) $(id).hidden = id !== v; }
async function inicio() {
  let s = null; try { s = await A.sesion(); } catch (e) {}
  if (!s && T) { vista("vTerr"); return; }
  if (!s) { vista("vEntrar"); return; }
  $("st").textContent = "Cargando datos…";
  let m = await A.membresia(); if (!m) { await A.esperarDatos(15000); m = await A.membresia(); }
  $("st").textContent = "";
  if (!m) { vista("vEntrar"); $("eMsg").textContent = "Este usuario no tiene organización (o falta la primera conexión)."; return; }
  ORG = m.org_id; ROL = m.rol;
  await A.cambios(() => cargar());
  if (ROL === "regador") { vista("vReg"); if (!SECTOR) SECTOR = "S4"; $("regSub").textContent = `Sector ${SECTOR} · ${ORG}`; }
  else vista("vMed");
  await cargar(); setInterval(pintarSync, 4000); setInterval(pintarRiego, 30000);
}
$("fEntrar").onsubmit = async (e) => {
  e.preventDefault(); $("eMsg").textContent = "Entrando…";
  try { await A.entrar($("eCorreo").value.trim(), $("eClave").value); $("eClave").value = ""; $("eMsg").textContent = ""; await inicio(); }
  catch (err) { $("eMsg").innerHTML = '<span class="err">No se pudo entrar: ' + esc(err.message || err) + "</span>"; }
};
for (const b of ["bSalir", "bSalir2"]) $(b).onclick = async (e) => { e.preventDefault(); if (inst) inst.cerrar(); await A.salir(); location.reload(); };

const hoy = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
let SECS = [], FICHA = null;
async function cargar() {
  if (ROL === "regador") return pintarRegador();
  [PTS, CAL, MED] = await Promise.all([A.puntos(ORG), A.calibraciones(ORG), A.mediciones(ORG, hoy())]);
  const sectores = T ? (SECS = await A.sectores()).map((x) => x.id) : [...new Set(PTS.map((p) => p.sector))];
  if (!SECTOR || !sectores.includes(SECTOR)) SECTOR = sectores[0] || "S4";
  RIEGO = await A.ultimoRiego(ORG, SECTOR);
  PTS = PTS.filter((p) => p.sector === SECTOR);
  if (T) { FICHA = await A.ficha(); await pintarPredios();
    $("selSec").innerHTML = SECS.map((x) => `<option value="${esc(x.id)}"${x.id === SECTOR ? " selected" : ""}>Sector ${esc(x.codigo)}</option>`).join("");
    $("sub").textContent = `${FICHA.predio.nombre} · ${PTS.length} punto${PTS.length === 1 ? "" : "s"} fijo${PTS.length === 1 ? "" : "s"}`; }
  else { $("titSec").textContent = "Sector " + SECTOR; $("sub").textContent = `${ORG} · ${PTS.filter((p) => !p.libre).length} puntos fijos`; }
  if (cur < 0 || !PTS[cur]) { const i = siguiente(); if (i >= 0) mostrar(i, "Sugerido: siguiente en el recorrido", "ruta"); else fin(); }
  else pintarDep();
  pintarRiego(); pintarTabla(); if (T) { pintarSync(); sugerirCercano(); }
}
const hechas = (id) => DEP.filter((d) => MED.some((m) => m.punto_id === id && m.prof === d));
const completo = (id) => hechas(id).length === 3;
function siguiente() { return PTS.findIndex((p) => !p.libre && !completo(p.id)); }
function mostrar(i, por, como) {
  if (saving) { $("saved").classList.remove("on"); saving = null; }
  cur = i; how = como; buf = []; esperarCambio = false; const p = PTS[i];
  const h = hechas(p.id); dep = Math.max(0, DEP.findIndex((d) => !h.includes(d)));
  $("code").textContent = p.codigo; $("where").textContent = T ? (p.ref || "Sin referencia física") + (p.precision_m != null ? ` · GPS ±${Math.round(p.precision_m)} m` : " · sin GPS") : p.libre ? "Medición libre · posición del GPS" : `Nave ${p.nave} · línea ${p.linea} · poste ${p.poste}`;
  $("why").textContent = por; pintarDep(); limpiarLectura();
}
function fin() { if (T && !PTS.length) { cur = -1; $("code").textContent = "Sin puntos"; $("where").textContent = "Este sector aún no tiene puntos fijos"; $("why").textContent = "Amarre la etiqueta y toque «Nuevo punto aquí»"; $("dep").innerHTML = ""; limpiarLectura(); $("st").textContent = ""; return; }
  cur = -1; $("code").textContent = "Listo"; $("where").textContent = "Todos los puntos del sector medidos hoy"; $("why").textContent = "Puede elegir otro punto o crear uno libre"; $("dep").innerHTML = ""; limpiarLectura(); $("st").textContent = "Recorrido completo"; $("cal").textContent = ""; $("adl").textContent = "Agua disponible"; }
function pintarDep() { const p = PTS[cur]; if (!p) return; const h = hechas(p.id); $("dep").innerHTML = "Profundidad " + DEP.map((d, i) => `<span class="${i === dep ? "on" : h.includes(d) ? "ok" : ""}">${d} cm</span>`).join(""); }
function limpiarLectura() { for (const k of ["ce", "hu", "te"]) $(k).textContent = "—"; $("bar").style.width = "0"; $("bSave").hidden = true; pintarAgua(null); if (cur >= 0) $("st").textContent = inst ? `Clave la sonda a ${DEP[dep]} cm` : "Conecte FitoPocket para medir"; }

/* ---- agua disponible: 100 % = capacidad de campo, 0 % = umbral de riego (calibración por punto y profundidad) ---- */
function calib(pid, prof) { const c = CAL.filter((x) => x.punto_id === pid && x.prof === prof); return c[c.length - 1] || null; }
function agua(h, c) {
  if (!c) return null; const v = Math.round((100 * (h - c.ur)) / (c.cc - c.ur));
  if (T) return null; if (h >= c.cc + (c.sat - c.cc) / 2) return { v, cls: "z", txt: "Exceso de agua" };
  if (v >= 40) return { v, cls: "v", txt: "Bien" }; if (v >= 10) return { v, cls: "a", txt: "Regar pronto" }; return { v, cls: "r", txt: "Estrés: regar ya" };
}
function pintarAgua(h) {
  const p = PTS[cur]; const c = p ? calib(p.id, DEP[dep]) : null; const e = $("ad"); e.className = "ad";
  const a = h == null ? null : agua(h, c); const pct = a ? Math.max(0, Math.min(100, a.v)) : null;
  $("adv").textContent = a ? pct + " %" : "—"; $("adl").textContent = "Agua disponible" + (a ? " · " + a.txt : c ? "" : " · sin calibrar"); if (a) e.classList.add(a.cls);
  $("adi").style.left = pct == null ? "0" : `calc(${pct}% - 2px)`;
  $("cal").textContent = c ? `Escala a ${DEP[dep]} cm (${c.origen === "sintetica" ? "calibración sintética" : "calibrada en terreno"}): 100 % = capacidad de campo ${fmt(c.cc, 0)} % vol., 0 % = umbral de riego ${fmt(c.ur, 0)} % vol.` : "Este punto aún no está calibrado a esta profundidad: se guarda solo la humedad de la sonda.";
}
/* ---- último riego ---- */
const minRiego = () => (RIEGO ? Math.max(0, Math.round((Date.now() - new Date(RIEGO.ts)) / 60000)) : null);
const fuente = (r) => (r.origen === "app Regué" ? "el regador, con Regué" : r.origen);
function pintarRiego() { const e = $("riego"); e.classList.toggle("no", !RIEGO); e.innerHTML = RIEGO ? `Último riego: hace <b>${esc(hm(minRiego()))}</b><small>Registrado por ${esc(fuente(RIEGO))} a las ${esc(hhmm(RIEGO.ts))}</small>` : "Último riego: <b>sin dato</b><small>Nadie lo registró hoy. Las mediciones quedan marcadas «sin contexto de riego».</small>"; }
function pintarTabla() {
  const filas = MED.filter((m) => PTS.some((p) => p.id === m.punto_id)).slice().reverse();
  $("tb").innerHTML = filas.map((m) => { const p = PTS.find((x) => x.id === m.punto_id); const a = agua(m.hum, calib(m.punto_id, m.prof));
    return `<tr><td data-l="Hora">${esc(hhmm(m.medido_en))}</td><td data-l="Punto"><b>${esc(p?.codigo)}</b></td><td data-l="Prof.">${m.prof} cm</td><td data-l="Agua disp.">${a ? Math.max(0, Math.min(100, a.v)) + " % · " + esc(a.txt) : "—"}</td><td data-l="CE">${fmt(m.ce, 2)}</td><td data-l="Hum">${fmt(m.hum, 1)} %</td><td data-l="Temp">${fmt(m.temp, 1)} °C</td><td data-l="Desde riego">${esc(hm(m.min_riego))}</td><td data-l="Nota">${esc(m.nota || "")}</td></tr>`; }).join("");
  $("vacio").hidden = filas.length > 0;
}
async function pintarSync() {
  if (T) { try { const e = await A.estado(); const per = await A.persistente();
    $("sync").innerHTML = `En este teléfono: ${e.registros} registros · ${e.ultimoRespaldo ? "último respaldo " + esc(new Date(e.ultimoRespaldo).toLocaleString("es-CL", { hourCycle: "h23" })) : "<b>sin respaldo</b>"}${e.sinRespaldo ? ` · <b>${e.sinRespaldo} sin respaldar</b>` : ""} · guardado permanente: ${per ? "sí" : "no concedido"}`;
    $("respTxt").textContent = e.predios.filter((p) => p.registros).map((p) => `${p.nombre}: ${p.registros} registros, ${p.sinRespaldo} sin respaldar`).join(" · ") || "Aún no hay registros."; } catch (e) {} return; }
  try { const e = await A.estado(); const t = `${e.conectado ? "Conectado al servidor" : "Sin conexión al servidor"} · ${e.porSubir ? e.porSubir + " por enviar" : "todo enviado"}${e.rechazos?.length ? " · " + e.rechazos.length + " rechazo(s)" : ""}`;
    $("sync").textContent = t; $("sync2").textContent = t; if (ROL === "regador") pintarRegador(); } catch (e) {}
}

/* ---- instrumento ---- */
function estadoInst(s) { const ok = s === "conectado"; $("inst").classList.toggle("ok", ok);
  $("instTxt").textContent = { conectado: `${inst?.nombre || "FitoPocket"} conectado` + (inst?.dev ? (inst.hora ? ` · hora puesta: ${hhmm(inst.hora)}` : " · sin poner la hora") : ""), conectando: "Conectando…", reconectando: "Se perdió la señal Bluetooth; reconectando…", desconectado: "FitoPocket desconectado" }[s] || s;
  $("bBle").hidden = ok; $("bSim").hidden = ok || (T && !PRUEBA); if (s === "desconectado") inst = null; limpiarLectura(); }
$("bBle").onclick = async () => { try { inst = await BLE.conectar(lectura, estadoInst); estadoInst("conectado"); } catch (e) { $("instTxt").innerHTML = '<span class="err">' + esc(e.message || e) + "</span>"; } };
$("bSim").onclick = () => { inst = BLE.simular(lectura, estadoInst, objetivoSim); $("bSacar").hidden = false; };
let fueraSim = false; $("bSacar").onclick = () => { fueraSim = !fueraSim; inst?.sacar?.(fueraSim); $("bSacar").textContent = fueraSim ? "Simular: clavar sonda" : "Simular: sacar sonda"; };
function objetivoSim() { const p = PTS[cur]; if (!p) return null; const c = calib(p.id, DEP[dep]) || { cc: 38, ur: 28 }; const n = PTS.indexOf(p);
  return { clave: p.id + dep, h: c.ur + (c.cc - c.ur) * [0.55, 0.85, 0.3, 0.7, 1.05][n % 5] + dep * 0.8, ce: 2 + n * 0.25 - dep * 0.2, t: 19.5 + n * 0.3 - dep * 0.4 }; }

/* estabilidad: 6 lecturas seguidas (≈6 s) dentro de ±0,5 % humedad, ±0,03 dS/m y ±0,2 °C, con la sonda en el suelo.
   Tras guardar, se exige un cambio (sacar o mover la sonda) antes de aceptar la profundidad siguiente. */
function lectura(r) {
  if (cur < 0 || saving) return;
  if (r.error) { $("st").textContent = r.error; buf = []; $("bar").style.width = "0"; return; }
  $("ce").textContent = fmt(r.ce, 2); $("hu").textContent = fmt(r.hum, 1); $("te").textContent = fmt(r.temp, 1); pintarAgua(r.hum);
  if (r.hum < 2) { buf = []; esperarCambio = false; $("st").textContent = `Sonda fuera del suelo. Clávela a ${DEP[dep]} cm`; $("bar").style.width = "0"; return; }
  buf.push(r); if (buf.length > 6) buf.shift();
  const rg = (f) => Math.max(...buf.map((x) => x[f])) - Math.min(...buf.map((x) => x[f]));
  const estable = buf.length === 6 && rg("hum") <= 1 && rg("ce") <= 0.06 && rg("temp") <= 0.4;
  if (esperarCambio) { // cambio real respecto de lo guardado: sacar la sonda (arriba) o una lectura claramente distinta
    const g = refGuardada; if (!g || Math.abs(r.hum - g.hum) > 1 || Math.abs(r.ce - g.ce) > 0.06 || Math.abs(r.temp - g.temp) > 0.4) { esperarCambio = false; buf = [r]; }
    else { buf = []; $("bar").style.width = "0"; $("st").textContent = `Guardado. Baje o mueva la sonda a ${DEP[dep]} cm`; return; } }
  $("bar").style.width = Math.round((estable ? 1 : Math.min(0.95, buf.length / 7)) * 100) + "%";
  if (!estable) { $("st").textContent = "Estabilizando…"; $("bSave").hidden = true; return; }
  const prom = (f) => buf.reduce((a, x) => a + x[f], 0) / buf.length; const u = buf[buf.length - 1];
  ultima = { hum: +prom("hum").toFixed(2), ce: +prom("ce").toFixed(3), temp: +prom("temp").toFixed(2), hum_raw: u.hum_raw, ce_raw: u.ce_raw, temp_raw: u.temp_raw, n: buf.length };
  if (auto) guardar(); else { $("st").textContent = "Lectura estable"; $("bSave").hidden = false; }
}
async function guardar() {
  const p = PTS[cur]; if (!p || !ultima) return; const mr = minRiego();
  const m = await A.guardarMedicion(ORG, { codigo: p.codigo, punto_id: p.id, sector: SECTOR, prof: DEP[dep], hum_raw: ultima.hum_raw, ce_raw: ultima.ce_raw, temp_raw: ultima.temp_raw,
    hum: ultima.hum, ce: ultima.ce, temp: ultima.temp, n_lecturas: ultima.n, como: how, instrumento: inst?.nombre || "?", firmware: inst?.firmware || null, min_riego: mr, riego_id: RIEGO?.id || null, fuente_riego: RIEGO ? RIEGO.origen : null, medido_en: new Date().toISOString() });
  saving = m; refGuardada = { ...ultima }; buf = []; $("bSave").hidden = true; $("savedTxt").textContent = `Guardado ${p.codigo} a ${DEP[dep]} cm`; $("saved").classList.add("on"); $("st").textContent = "Medición guardada en el teléfono";
  const idx = cur; clearTimeout(undoT); undoT = setTimeout(async () => { $("saved").classList.remove("on"); saving = null; MED = await A.mediciones(ORG, hoy());
    if (cur !== idx) { pintarDep(); pintarTabla(); return; } // el usuario ya eligió otro punto
    const h = hechas(p.id); const nd = DEP.findIndex((d) => !h.includes(d));
    if (nd >= 0) { dep = nd; esperarCambio = true; pintarDep(); limpiarLectura(); $("st").textContent = `Ahora baje la sonda a ${DEP[dep]} cm`; }
    else { const i = siguiente(); if (i >= 0) mostrar(i, "Sugerido: siguiente en el recorrido", "ruta"); else fin(); }
    pintarTabla(); }, 3000);
}
$("bSave").onclick = () => guardar();
$("bUndo").onclick = async () => { clearTimeout(undoT); if (saving) await A.anular(ORG, "mediciones", saving.id, "deshecho al medir"); saving = null; $("saved").classList.remove("on"); MED = await A.mediciones(ORG, hoy()); buf = []; pintarDep(); limpiarLectura(); $("st").textContent = "Deshecho. Vuelva a medir esta profundidad"; pintarTabla(); };
$("bMode").textContent = auto ? "Auto" : "1 toque";
$("bMode").onclick = () => { auto = !auto; setPref("auto", auto); $("bMode").textContent = auto ? "Auto" : "1 toque"; };
$("bList").onclick = () => { $("pl").innerHTML = PTS.map((p, i) => `<button data-i="${i}"><span><b>${esc(p.codigo)}</b> · ${p.libre ? "libre" : `nave ${p.nave}, línea ${p.linea}, poste ${p.poste}`}</span>${completo(p.id) ? '<span class="ok">medido</span>' : hechas(p.id).length ? `<span>${hechas(p.id).length}/3</span>` : ""}</button>`).join(""); $("shList").classList.toggle("on"); };
$("pl").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $("shList").classList.remove("on"); mostrar(+b.dataset.i, "Elegido de la lista", "lista"); };
$("bNota").onclick = () => { $("shNota").classList.toggle("on"); $("tx").focus(); };
$("bTx").onclick = async () => { const v = $("tx").value.trim(); const m = MED[MED.length - 1]; if (!v || !m) return; await A.nota(ORG, m.id, v); $("tx").value = ""; $("shNota").classList.remove("on"); MED = await A.mediciones(ORG, hoy()); pintarTabla(); };
$("bNew").onclick = async () => { if (T) return nuevoPuntoTerreno();
  const pos = await new Promise((res) => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition((p) => res(p.coords), () => res(null), { enableHighAccuracy: true, timeout: 8000 }); });
  const k = PTS.filter((p) => p.libre).length + 1; const codigo = `${SECTOR}-L${k}-${Date.now().toString(36).slice(-3)}`;
  await A.crearPunto(ORG, { sector: SECTOR, codigo, libre: 1, lat: pos?.latitude ?? null, lon: pos?.longitude ?? null, precision_m: pos?.accuracy ?? null, orden: 999 });
  PTS = (await A.puntos(ORG)).filter((p) => p.sector === SECTOR); mostrar(PTS.findIndex((p) => p.codigo === codigo), pos ? `Punto libre con GPS (±${Math.round(pos.accuracy)} m)` : "Punto libre (sin GPS)", "libre");
};

/* ---- Regué ---- */
let ultRiego = null, oopsT = null;
$("bRegue").onclick = async () => {
  const r = await A.guardarRiego(ORG, SECTOR, "app Regué"); ultRiego = r;
  $("bRegue").classList.add("done"); $("rmsg").textContent = `Aviso guardado a las ${hhmm(r.ts)}. ¡Gracias!`; $("bOops").hidden = false;
  clearTimeout(oopsT); oopsT = setTimeout(() => { $("bOops").hidden = true; $("bRegue").classList.remove("done"); }, 15000); pintarRegador();
};
$("bOops").onclick = async () => { if (ultRiego) await A.anular(ORG, "riegos", ultRiego.id, "el regador se equivocó"); ultRiego = null; $("bOops").hidden = true; $("bRegue").classList.remove("done"); $("rmsg").textContent = "Aviso borrado"; pintarRegador(); };
async function pintarRegador() {
  const l = await A.misRiegos(ORG);
  $("rlist").innerHTML = l.map((r) => `<li class="${r.anulado ? "x" : ""}"><span>${esc(new Date(r.ts).toLocaleDateString("es-CL", { day: "numeric", month: "short" }))} · ${esc(hhmm(r.ts))}</span>${r.anulado ? "<span>borrado</span>" : r.pendiente ? '<span class="p">En el teléfono, por enviar</span>' : '<span class="e">Enviado</span>'}</li>`).join("") || "<li><span>Sin avisos todavía</span></li>";
}
/* ---- modo terreno: identidad, punto fijo, GPS complementario, riego anotado y respaldo ---- */
const gps = (ms = 12000) => new Promise((res) => { if (!navigator.geolocation) return res(null); let mejor = null, fin = false;
  const w = navigator.geolocation.watchPosition((p) => { if (!mejor || p.coords.accuracy < mejor.accuracy) mejor = p.coords; if (mejor.accuracy <= 5) listo(); }, () => listo(), { enableHighAccuracy: true, timeout: ms, maximumAge: 0 });
  const listo = () => { if (fin) return; fin = true; navigator.geolocation.clearWatch(w); res(mejor); }; setTimeout(listo, ms); });
const dist = (a, b) => { const R = 6371000, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
let POS = null;
async function sugerirCercano() { if (!PTS.some((p) => p.lat != null)) return; const c = await gps(6000); if (!c) return; POS = { lat: c.latitude, lon: c.longitude, acc: c.accuracy };
  const cand = PTS.filter((p) => p.lat != null && !completo(p.id)).map((p) => ({ p, d: dist(POS, p) })).sort((a, b) => a.d - b.d)[0];
  if (!cand || cand.d > Math.max(25, 2 * POS.acc + (cand.p.precision_m || 0))) return;
  const i = PTS.indexOf(cand.p); if (i === cur || saving || buf.length) return; mostrar(i, `Más cercano por GPS (${Math.round(cand.d)} m): confirme con la etiqueta`, "gps"); }
let NGPS = null;
async function nuevoPuntoTerreno() {
  const sec = SECS.find((x) => x.id === SECTOR); const base = (sec?.codigo || "S").replace(/[^A-Za-z0-9]/g, "");
  let k = PTS.length + 1; while (PTS.some((p) => p.codigo === `${base}-P${k}`)) k++;
  $("nCod").value = `${base}-P${k}`; $("nRef").value = ""; $("nNota").value = ""; $("shNuevo").classList.add("on"); $("nGps").textContent = "Buscando GPS… (opcional, puede crear el punto igual)"; NGPS = null;
  NGPS = await gps(15000); $("nGps").textContent = NGPS ? `GPS listo: ±${Math.round(NGPS.accuracy)} m (referencia complementaria)` : "Sin GPS: el punto se crea igual, identificado por su etiqueta";
}
if (T) {
  $("selSec").onchange = async () => { SECTOR = $("selSec").value; setPref("sector-" + FICHA.predio.id, SECTOR); cur = -1; await cargar(); };
  $("nOk").onclick = async () => { const codigo = $("nCod").value.trim(); if (!codigo) { $("nGps").textContent = "Escriba la etiqueta"; return; }
    try { const r = await A.crearPunto(ORG, { sector: SECTOR, codigo, ref: $("nRef").value.trim(), nota: $("nNota").value.trim(), lat: NGPS?.latitude ?? null, lon: NGPS?.longitude ?? null, precision_m: NGPS?.accuracy ?? null });
      $("shNuevo").classList.remove("on"); PTS = (await A.puntos(ORG)).filter((p) => p.sector === SECTOR); mostrar(PTS.findIndex((p) => p.id === r.id), "Punto nuevo", "nuevo"); pintarSync(); }
    catch (e) { $("nGps").innerHTML = '<span class="err">' + esc(e.message || e) + "</span>"; } };
  $("bRiego").onclick = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); $("rCuando").value = d.toISOString().slice(0, 16); $("shRiego").classList.toggle("on"); };
  $("rOk").onclick = async () => { const v = $("rCuando").value; const t = v ? new Date(v).toISOString() : new Date().toISOString();
    await A.guardarRiego(ORG, SECTOR, $("rQuien").value, t); $("shRiego").classList.remove("on"); RIEGO = await A.ultimoRiego(ORG, SECTOR); pintarRiego(); pintarSync(); };
  $("bResp").onclick = () => { $("shResp").classList.toggle("on"); $("verTxt").textContent = ""; pintarSync(); };
  $("bRespOk").onclick = async () => {
    /* un archivo por predio: cada paquete lleva solo lo de su predio */
    const con = (await A.estado()).predios.filter((x) => x.registros); if (!con.length) { $("verTxt").textContent = "Aún no hay nada que respaldar"; return; }
    const P = []; for (const x of con) { const p = await A.paquete(VERSION, x.id), txt = JSON.stringify(p, null, 1), cod = String(x.codigo || "predio").replace(/[^\w-]/g, ""), igual = con.filter((y) => y.codigo === x.codigo).length > 1 ? "_" + x.id.slice(-6) : "";
      const nombre = `fitopocket_${cod}${igual}_${p.creado_en.slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}.json`; P.push({ p, nombre, file: new File([txt], nombre, { type: "application/json" }) }); }
    const files = P.map((x) => x.file); let ok = false;
    try { if (navigator.canShare?.({ files })) { await navigator.share({ files, title: "Respaldo de FitoPocket" }); ok = true; } } catch (e) { if (e.name === "AbortError") { $("verTxt").textContent = "Respaldo cancelado"; return; } }
    if (!ok) for (const f of files) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); await new Promise((r) => setTimeout(r, 400)); }
    for (const x of P) await A.marcarRespaldo(x.p);
    $("verTxt").textContent = `Respaldo creado, ${P.length === 1 ? "1 archivo" : P.length + " archivos, uno por predio"}: ${P.map((x) => `${x.nombre} (${x.p.resumen.hechos} hechos)`).join("; ")}. Guárdelo en OneDrive › FitoPulso_respaldos_datos. Después verifíquelo aquí abajo.`; pintarSync(); };
  $("bVer").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const v = await A.verificar(await f.text());
    $("verTxt").innerHTML = v.ok ? `<span class="ok">Respaldo de ${esc(v.predio)} verificado: ${v.registros} registros íntegros${v.faltanDelTelefono ? `; ${v.faltanDelTelefono} registros nuevos del teléfono aún no están en este archivo` : ", idéntico a lo del teléfono"}.</span>`
      : `<span class="err">Respaldo con problemas: ${v.alterados.length} alterados, ${v.distintos} distintos al teléfono.</span>`; } catch (err) { $("verTxt").innerHTML = '<span class="err">' + esc(err.message || err) + "</span>"; } e.target.value = ""; };
  const cargadas = async (no = []) => { const F = await A.fichas(); $("tFichaTxt").innerHTML = (F.length ? esc("Cargado: " + nombres(F)) : "") + no.map((x) => `<br><span class="err">${esc(x)}</span>`).join(""); };
  $("tFicha").onchange = async (e) => { const { no } = await cargarFichas([...e.target.files]); e.target.value = ""; await cargadas(no); }; if (!PRUEBA) cargadas();
  $("tEntrar").onclick = async () => { try { if (!(await A.ficha())) throw new Error("Cargue primero la ficha oficial del predio"); await A.entrar($("tNombre").value); await A.persistente(); await inicio(); }
    catch (err) { $("tMsg").innerHTML = '<span class="err">' + esc(err.message || err) + "</span>"; } };
  $("tRest0").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const n = await A.restaurar(await f.text()); $("tMsg").innerHTML = `<span class="ok">Recuperados ${n} registros.</span>`; await inicio(); }
    catch (err) { $("tMsg").innerHTML = '<span class="err">' + esc(err.message || err) + "</span>"; } };
}
/* ---- predios: elegir el activo y agregar otros con su ficha oficial ---- */
const decir = (id, t, mal) => { $(id).innerHTML = mal ? '<span class="err">' + esc(t) + "</span>" : esc(t); };
async function pintarPredios() { const F = await A.fichas(); $("selPred").innerHTML = F.map((f) => `<option value="${esc(f.predio.id)}"${f.predio.id === FICHA?.predio.id ? " selected" : ""}>${esc(f.predio.nombre)}</option>`).join(""); $("selPred").disabled = F.length < 2 || ocupado; }
async function cambiarPredio(pid) {
  if (saving) { clearTimeout(undoT); saving = null; $("saved").classList.remove("on"); }   // lo guardado ya quedó en su punto; solo se cierra el aviso
  await A.activar(pid); FICHA = await A.ficha(); ORG = FICHA.empresa.id; SECTOR = pref("sector-" + pid, null); cur = -1; buf = []; ultima = null; esperarCambio = false; refGuardada = null;
  $("eMsgE").textContent = ""; for (const id of ["shList", "shNota", "shNuevo", "shRiego"]) $(id).classList.remove("on"); await cargar(); if ($("shSolo").classList.contains("on")) await pintarSolo(); }
async function cargarFichas(archivos) { const si = [], no = []; for (const f of archivos) try { si.push(await A.cargarFicha(await f.text())); } catch (e) { no.push(`${f.name}: ${e.message || e}`); } return { si, no }; }
const nombres = (F) => F.map((x) => `${x.predio.nombre} (${x.sectores.length} sectores)`).join(", ");
$("selPred").onchange = () => cambiarPredio($("selPred").value);
$("bPred").onclick = () => { $("shPred").classList.toggle("on"); $("pMsg").textContent = ""; };
$("pFicha").onchange = async (e) => { const { si, no } = await cargarFichas([...e.target.files]); e.target.value = ""; if (si.length) await cambiarPredio(si.at(-1).predio.id);
  $("pMsg").innerHTML = (si.length ? esc("Listo: " + nombres(si)) : "") + no.map((x) => `<br><span class="err">${esc(x)}</span>`).join(""); };

/* ---- medir solo con FitoPocket: enviar los recorridos y la hora, y recuperar las mediciones ---- */
if (PRUEBA) { // dos predios inventados, sin archivo: en la prueba del balde no se carga ninguna ficha
  $("tFichaL").hidden = true; $("bPred").hidden = true; const cuerpo = (n, codigo, nombre, letra, s) => ({ formato: "fitopulso_ficha_predio_v1", empresa: { id: "emp_00000000-0000-4000-8000-00000000e0ba", codigo: "PRUEBA", nombre: "Prueba" }, predio: { id: "pred_00000000-0000-4000-8000-0000000000" + n, codigo, nombre },
    sectores: [1, 2].map((k) => ({ id: `sec_00000000-0000-4000-8000-0000000000${s}${k}`, codigo: letra + k, nombre: `${nombre} ${k}` })), fuente: "inventado para la prueba" });
  const hay = new Set((await A.fichas()).map((f) => f.predio.id)); for (const f of [cuerpo("ba", "PRUEBA", "Prueba en balde", "B", "b"), cuerpo("ca", "PRUEBA2", "Prueba en maceta", "M", "c")]) if (!hay.has(f.predio.id)) await A.cargarFicha(JSON.stringify(f)); $("bQuitar").hidden = false; $("eN").value = "2"; }
/* Lo que este teléfono sabe del contenido de FitoPocket (vale con y sin ?prueba): qué predio ocupa cada recorrido y cuántos de los 100 puntos se usaron */
async function memoriaEquipo() { const m = pref("equipo", null); if (m) return m; const r = { rec: {}, vivos: [], usados: 0 };
  for (const f of await A.fichas()) { const e = await A.ultimoEnvio(f.predio.id); if (e) { r.rec.medir = { pid: f.predio.id, nombre: f.predio.nombre, en: e.en }; r.vivos = [...(e.usadas || [])]; } }
  const o = await A.envioOtraBase(); if (o) { r.vivos.push(...(o.usadas || [])); r.rec.medir = r.rec.medir || { pid: o.predio.id, nombre: o.predio.nombre, en: o.en }; }
  r.usados = r.vivos.length; return r; }
let ocupado = false, reemplazo = null;
async function conEquipo(donde, f) { // una sola operación a la vez, con la pantalla encendida; el selector va primero: Chrome exige el toque
  if (ocupado) return; ocupado = true; let e = null, luz = null; const b = ["bEnviar", "bTraer", "bQuitar", "selPred", "pFicha"]; for (const x of b) $(x).disabled = true;   // el predio no cambia a mitad de un envío
  try { const dev = inst?.dev || (await REC.elegir()); await inst?.listo?.(); try { luz = await navigator.wakeLock?.request("screen"); } catch (x) {}
    e = await REC.abrir(dev, (t) => decir(donde, t)); decir(donde, "Poniendo la hora…"); await e.hora(); await f(e); }
  catch (x) { decir(donde, x.name === "NotFoundError" ? "No se eligió ningún FitoPocket." : x.message || String(x), true); }
  finally { try { e?.cerrar(!inst); } catch (x) {} try { await luz?.release(); } catch (x) {} ocupado = false; for (const x of b) $(x).disabled = false; await pintarPredios(); }
}
async function pintarSolo() {
  const env = await A.ultimoEnvio(FICHA.predio.id), marcados = env ? new Set(env.puntos.map((p) => p.sector)) : new Set(PRUEBA ? SECS.map((s) => s.id) : []); $("ePred").textContent = FICHA.predio.nombre; reemplazo = null;
  $("eSecs").innerHTML = SECS.map((s) => `<label class="sec"><input type="checkbox" value="${esc(s.id)}"${marcados.has(s.id) ? " checked" : ""}>${esc(s.codigo)}</label>`).join(""); if (env) { $("eN").value = env.n; $("eProto").value = env.proto; } await pintarAvance();
}
async function pintarAvance() { let otros = "", propio = "";
  for (const f of await A.fichas()) { const av = await A.avanceRecorrido(f.predio.id); if (!av) continue; const tot = av.length * 3, hay = av.reduce((a, p) => a + p.prof.filter(Boolean).length, 0);
    if (f.predio.id !== FICHA.predio.id) { otros += `<p>${esc(f.predio.nombre)}: <b>${hay} de ${tot}</b> mediciones</p>`; continue; }
    propio = `<p><b>${hay} de ${tot}</b> mediciones del recorrido de ${esc(f.predio.nombre)}</p><table><thead><tr><th>Punto</th><th>10 cm</th><th>20 cm</th><th>30 cm</th></tr></thead><tbody>${av.map((p) => `<tr><td><b>${esc(p.codigo)}</b></td>${p.prof.map((n) => `<td>${n ? '<span class="ok">✓' + (n > 1 ? " ×" + n : "") + "</span>" : "falta"}</td>`).join("")}</tr>`).join("")}</tbody></table>`; }
  $("eAv").innerHTML = propio + (otros ? `<h3>Otros predios</h3>${otros}` : ""); }
$("bSolo").onclick = async () => { if ($("shSolo").classList.toggle("on")) await pintarSolo(); };
$("bEnviar").onclick = async () => { const secs = [...document.querySelectorAll("#eSecs input:checked")].map((x) => x.value), n = +$("eN").value, proto = $("eProto").value, pid = FICHA.predio.id;
  if (!secs.length) return decir("eMsgE", "Marque al menos un sector", true);
  if (reemplazo === null) { const m = await memoriaEquipo(), R = REC.RECORRIDOS; if (!R.some((r) => !m.rec[r] || m.rec[r].pid === pid)) { const v = R.slice().sort((a, b) => (m.rec[a].en < m.rec[b].en ? -1 : 1))[0]; reemplazo = v;
    return decir("eMsgE", `FitoPocket guarda 6 recorridos y están ocupados. Toque «Enviar recorrido» otra vez para reemplazar el de ${m.rec[v].nombre}. Las mediciones no se borran.`, true); } }
  return conEquipo("eMsgE", async (e) => { const m = await memoriaEquipo(), rec = REC.RECORRIDOS.find((r) => m.rec[r]?.pid === pid) || REC.RECORRIDOS.find((r) => !m.rec[r]) || reemplazo; reemplazo = null;
    const f = await A.paraEquipo(pid), puntos = await A.planificar(secs, n), d = REC.definiciones(f, puntos, proto, rec), nuevos = d.claves.filter((k) => !m.vivos.includes(k));
    if (m.usados + nuevos.length > REC.MAX_PUNTOS) throw new Error(`FitoPocket admite 100 puntos en total: ya usa ${m.usados} y este recorrido agrega ${nuevos.length}. Elija menos sectores o menos puntos.`);
    decir("eMsgE", "Enviando el recorrido…"); await e.definir(d.texto, d.secciones); const d0 = new Date(); d0.setHours(0, 0, 0, 0); const en = new Date().toISOString();
    m.rec[rec] = { pid, nombre: f.predio.nombre, en }; m.vivos.push(...nuevos); m.usados += nuevos.length; setPref("equipo", m);
    const antes = await A.ultimoEnvio(pid); await A.guardarEnvio(pid, { en, en_dia: d0.toISOString(), n, proto, rec, claves: d.claves, usadas: [...new Set([...(antes?.usadas || []), ...d.claves])], puntos });
    await e.contexto("punto=" + d.primera); await pintarAvance(); const varios = Object.keys(m.rec).length > 1;
    decir("eMsgE", `Listo: FitoPocket tiene ${puntos.length} puntos de ${f.predio.nombre} y la hora. El primero es ${puntos[0].codigo}.` + (varios ? ` En FitoPocket, en «Más» y «Punto», toque «Recorrido» hasta ver ${f.predio.nombre} y después «Siguiente». Arriba debe decir ${puntos[0].codigo} ${f.predio.codigo}.` : "") + ` Usa ${m.usados} de 100 puntos.`); }); };
$("bTraer").onclick = () => conEquipo("eMsgT", async (e) => { await new Promise((r) => setTimeout(r, 1500)); decir("eMsgT", "Recuperando…"); let r, falla = null;
  try { r = await e.traer((l) => A.guardarCrudos(l, REC.leerRegistro), (n, t) => decir("eMsgT", `Recuperando… ${n} de ${t}`)); } catch (x) { falla = x; }
  await incorporar(r); if (falla) throw falla; });
async function incorporar(r) { const x = await A.incorporarCrudos(REC.leerRegistro); MED = await A.mediciones(ORG, hoy()); await cargar(); await pintarAvance(); const N = x.nuevas.length, inest = x.nuevas.filter((m) => !m.estable).length, est = x.nuevas.filter((m) => m.hora === "estimada").length;
  const por = new Map(); for (const m of x.nuevas) por.set(m.predio_id, { n: (por.get(m.predio_id)?.n || 0) + 1, nombre: m.predio }); const detalle = N ? ": " + [...por.values()].map((p) => `${p.n} de ${p.nombre}`).join(", ") : "";
  decir("eMsgT", `${N === 1 ? "Llegó 1 medición nueva" : `Llegaron ${N} mediciones nuevas`}${detalle}.` + (inest ? ` ${inest} se guard${inest === 1 ? "ó" : "aron"} sin esperar «Lectura estable».` : "") + (est ? ` ${est} no ten${est === 1 ? "ía" : "ían"} hora: quedó una hora estimada.` : "") + (r?.saltados ? ` Aviso: ${r.saltados} registro(s) de FitoPocket no se pudieron leer.` : "") + (N ? " Ahora toque «Respaldar»." : ""));
  $("eAj").innerHTML = x.ajenas.length ? `<details><summary>${x.ajenas.length} registros apartados: no son de estos recorridos</summary><table><tbody>${x.ajenas.slice(-40).reverse().map((a) => `<tr><td>${esc(a.hora === "estimada" ? "sin hora" : new Date(a.hora_iso).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short", hourCycle: "h23" }))}</td><td>${esc([a.predio, a.sector, a.punto].filter(Boolean).join("/") || "sin punto")}</td><td>${a.prof} cm</td><td>${fmt(a.hum_raw / 10, 1)} % · ${fmt(a.ce_raw / 1000, 2)} · ${fmt(a.temp_raw / 10, 1)} °C</td><td>${esc(a.motivo)}</td></tr>`).join("")}</tbody></table></details>` : ""; }
$("bQuitar").onclick = () => conEquipo("eMsgE", async (e) => { const m = await memoriaEquipo(), pid = FICHA.predio.id, v = await A.ultimoEnvio(pid); if (!v?.usadas?.length) return decir("eMsgE", "No hay recorrido de prueba que quitar.");
  const rec = REC.RECORRIDOS.find((r) => m.rec[r]?.pid === pid);   // si otro predio ocupó después ese recorrido, no se toca
  await e.definir(REC.definicionesBorrar(v.usadas, rec), v.usadas.length + (rec ? 1 : 0)); if (rec) delete m.rec[rec]; m.vivos = m.vivos.filter((k) => !v.usadas.includes(k)); setPref("equipo", m);
  await A.guardarEnvio(pid, { ...v, usadas: [] }); decir("eMsgE", "Recorrido de prueba quitado de FitoPocket. Las mediciones siguen guardadas en el equipo."); });

window.__medir = { estado: () => ({ cur, dep, MED, RIEGO, ROL, auto }), lectura };
inicio();
