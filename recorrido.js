/* FitoPocket sin teléfono (COPIA DE PRUEBA): enviar el recorrido y recuperar las mediciones por Bluetooth.
   Usa el servicio 2 de FW05 tal como está (docs/FORMATO_REGISTRO_FW05.md); no cambia el firmware.
   Este módulo solo habla con el equipo: no conoce la base del teléfono. */
import { NOMBRE, SVC, SVC2 } from "./ble.js";
const C = (n) => `f1700500-${n}-4f50-9c1a-5d2b7e4a1000`;
const INFO = C("0001"), HORA = C("0002"), CTX = C("0003"), CARGA = C("0004"), SINC = C("0005");
const enc = new TextEncoder(), dec = new TextDecoder(), espera = (ms) => new Promise((r) => setTimeout(r, ms));
const TAM = 256, VENTANA = 8;

export function crc32(b) { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; }

/* ---- registro de 256 bytes → objeto; null si está dañado ---- */
export function leerRegistro(b) {
  if (b.length !== TAM) return null;
  const v = new DataView(b.buffer, b.byteOffset, TAM), u8 = (o) => v.getUint8(o), u16 = (o) => v.getUint16(o, true), i16 = (o) => v.getInt16(o, true), u32 = (o) => v.getUint32(o, true);
  if (u32(0) !== 0x35305046 || u16(6) !== TAM || u32(252) !== crc32(b.subarray(0, 252))) return null;
  const t = (o, n) => { const s = b.subarray(o, o + n), z = s.indexOf(0); return dec.decode(z < 0 ? s : s.subarray(0, z)); };
  return { ver: u8(4), tipo: u8(5), seq: u32(8), boot: u32(12), uptime: u32(16), epoch: u32(20), hum_raw: u16(24), ce_raw: u16(26), temp_raw: i16(28), prof: u8(30), clase_punto: u8(31),
    predio: t(32, 12), sector: t(44, 12), punto: t(56, 12), id_canonico: t(68, 36), proto: t(104, 24), proto_ver: u16(128), paso: u8(130), pasos: u8(131), insercion: u8(132), momento: u8(133), repeticion: u8(134), fertirriego: u8(135),
    dist_gotero_cm: i16(136), riego_min: i16(138), sonda: t(140, 8), est_n: u8(176), est_ok: u8(177), est_dth: u16(178), est_dce: u16(180), est_dt: u8(182), visita: u32(184), bat_mv: u16(188), banderas: u16(190), fw: t(192, 8), crc: u32(252) };
}

/* ---- texto que entiende FitoPocket. Los códigos admiten 11 bytes; el id, 36 (sin el prefijo pt_) ---- */
/* FitoPocket admite 6 recorridos y no libera los lugares borrados: se usan siempre estos 6 nombres, uno por predio, y el más antiguo se reemplaza. */
export const RECORRIDOS = ["medir", "medir-2", "medir-3", "medir-4", "medir-5", "medir-6"], MAX_PUNTOS = 100;
const largo = (s) => enc.encode(s).length;
const limpio = (s) => String(s).replace(/[\r\n]/g, " ").trim();
const recorta = (s, n) => { let r = limpio(s); while (largo(r) > n) r = [...r].slice(0, -1).join(""); return r; };
export function definiciones(ficha, puntos, proto, rec) {
  const P = limpio(ficha.predio.codigo); const ok = (x) => x && largo(x) <= 11 && !x.includes("/");
  if (!ok(P)) throw new Error("El código del predio no cabe en FitoPocket: " + P);
  if (!puntos.length) throw new Error("Elija al menos un sector"); if (puntos.length > 40) throw new Error("FitoPocket admite 40 puntos por recorrido y hay " + puntos.length);
  /* Etiqueta del sector para la pantalla: 11 bytes, sin «/» y única en el predio. La identidad va en el id del punto. */
  const et = new Map(), ya = new Set(); for (const x of ficha.sectores) { const b = limpio(x.codigo).replace(/\//g, "-") || "S"; let e = recorta(b, 11); for (let k = 2; ya.has(e); k++) e = recorta(b, 11 - String(k).length - 1) + "-" + k; ya.add(e); et.set(x.id, e); }
  // El nombre del punto lleva el código del predio: la pantalla de FitoPocket muestra siempre en qué predio está. El del recorrido es corto para no tapar «Siguiente».
  const vistos = new Set(); let t = "", r = `[recorrido]\nid=${rec}\nnombre=${recorta(ficha.predio.nombre, 16)}\n`, primera = null;
  for (const p of puntos) {
    const s = et.get(p.sector), c = limpio(p.codigo), k = `${P}/${s}/${c}`, id = p.id.replace(/^pt_/, "");
    if (!ok(s) || !ok(c)) throw new Error(`La etiqueta ${c} es muy larga o lleva «/»: FitoPocket admite 11 letras`);
    if (largo(id) > 36) throw new Error("Identificador de punto no válido: " + c);
    if (vistos.has(k)) throw new Error("Etiqueta repetida: " + c); vistos.add(k); primera = primera || k;
    t += `[punto]\npredio=${P}\nsector=${s}\npunto=${c}\nnombre=${recorta(c + " " + P, 27)}\nid=${id}\nclase=permanente\nprotocolo=${proto}\n`; r += `parada=${k}\n`;
  }
  return { texto: t + r, secciones: puntos.length + 1, primera, claves: [...vistos] };
}
export const definicionesBorrar = (claves, rec) => claves.map((k) => { const [a, b, c] = k.split("/"); return `[punto]\npredio=${a}\nsector=${b}\npunto=${c}\nborrar=1\n`; }).join("") + (rec ? `[recorrido]\nid=${rec}\nborrar=1\n` : "");

/* ---- enlace ---- */
export async function elegir() {
  if (!navigator.bluetooth?.requestDevice) throw new Error("Este navegador no tiene Bluetooth web. Abra la app en Chrome.");
  return navigator.bluetooth.requestDevice({ filters: [{ name: NOMBRE }], optionalServices: [SVC, SVC2] });
}
export async function abrir(dev, avisa = () => {}) {
  avisa("Conectando con FitoPocket…");
  const srv = dev.gatt.connected ? dev.gatt : await dev.gatt.connect(); let s;
  try { s = await srv.getPrimaryService(SVC2); }
  catch (e) { if (e.name === "NotFoundError") throw new Error("El teléfono no encuentra la función de recorridos en este FitoPocket. Apague y encienda el Bluetooth del teléfono y pruebe otra vez."); throw e; }
  const c = {}, oyentes = {}, fuera = []; let vivo = true;
  const corte = () => { vivo = false; for (const k in oyentes) oyentes[k](null); }; dev.addEventListener("gattserverdisconnected", corte);
  for (const [k, u] of [["info", INFO], ["hora", HORA], ["ctx", CTX], ["carga", CARGA], ["sinc", SINC]]) {
    c[k] = await s.getCharacteristic(u); if (k === "info") continue;
    const f = (e) => { const d = e.target.value; oyentes[k]?.(new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice()); };
    c[k].addEventListener("characteristicvaluechanged", f); await c[k].startNotifications(); fuera.push(() => c[k].removeEventListener("characteristicvaluechanged", f));
  }
  const CORTADO = () => new Error("Se cortó el Bluetooth. Acerque el teléfono a FitoPocket y pruebe otra vez: no se perdió nada.");
  const escribir = async (k, d) => { if (!vivo) throw CORTADO(); await c[k].writeValueWithResponse(typeof d === "string" ? enc.encode(d) : d); };
  const respuesta = (k, ms) => { let fin; const p = new Promise((res, rej) => { const t = setTimeout(() => { delete oyentes[k]; res(null); }, ms); fin = () => { clearTimeout(t); delete oyentes[k]; };
    oyentes[k] = (b) => { fin(); b ? res(dec.decode(b)) : rej(CORTADO()); }; }); p.catch(() => {}); p.cancelar = () => fin(); return p; };
  const pedir = async (k, d, ms = 8000) => { const r = respuesta(k, ms); try { await escribir(k, d); } catch (e) { r.cancelar(); throw e; } return r; };

  const E = {
    async info() { const v = await c.info.readValue(); return Object.fromEntries(dec.decode(v).split(";").map((x) => x.split("="))); },
    async hora() { const r = await pedir("hora", String(Math.round(Date.now() / 1000))); if (!r?.startsWith("OK")) throw new Error("FitoPocket no aceptó la hora" + (r ? ": " + r : "")); return r; },
    async contexto(t) { const r = await pedir("ctx", t); if (r !== "OK") throw new Error("FitoPocket no aceptó el primer punto"); },
    async definir(txt, secciones) {
      const b = enc.encode(txt); let r = null;
      for (let intento = 0; intento < 2; intento++) {
        r = await pedir("carga", `INI ${b.length} ${crc32(b).toString(16)}`); if (r !== "LISTO") { if (!intento) { avisa("FitoPocket estaba ocupado; espero 31 segundos…"); await espera(31000); } continue; }
        const fin = respuesta("carga", 40000);
        try { for (let i = 0; i < b.length; i += 180) { await escribir("carga", b.subarray(i, i + 180)); await espera(30); } } catch (e) { fin.cancelar(); throw e; }
        r = await fin; if (r?.startsWith("OK")) { if (secciones && +r.slice(3) !== secciones) throw new Error("FitoPocket recibió solo una parte del recorrido: no le caben más puntos. No salga a medir con él; envíe menos puntos por sector."); return r; }
        if (/no caben mas puntos/.test(r || "")) throw new Error("A FitoPocket no le caben más puntos (admite 100 en total). El recorrido no cambió.");
        // Si se perdió un trozo, el equipo sigue esperando bytes: se completa con relleno para que rechace la carga y quede libre.
        if (r === null) { const z = respuesta("carga", 12000); let ya = false; z.then(() => (ya = true), () => (ya = true)); for (let i = 0; i < b.length && !ya; i += 180) { await escribir("carga", new Uint8Array(180).fill(10)); await espera(60); } r = await z; }
      }
      throw new Error("FitoPocket no aceptó el recorrido" + (r ? ": " + r : " (no respondió)"));
    },
    /* Trae todo lo pendiente. guardar(lote) debe dejar los registros A SALVO antes de volver: solo entonces se acusan. */
    async traer(guardar, progreso = () => {}) {
      const info = await E.info(); const pend = +info.pend || 0, ultimo = +info.seq || 0; if (!pend) return { recibidos: 0, saltados: 0 };
      let esperado = ultimo - pend + 1, primero = true, recibidos = 0, saltados = 0, saltoVisto = null, reintentos = 0;
      let cola = [], despierta = null; oyentes.sinc = (b) => { cola.push(b); despierta?.(); };
      const siguiente = (ms) => new Promise((res) => { if (cola.length) return res(cola.shift()); const t = setTimeout(() => { despierta = null; res(undefined); }, ms); despierta = () => { clearTimeout(t); despierta = null; res(cola.shift()); }; });
      let lote = [], act = null;
      const acusar = async () => { if (!lote.length) return; await guardar(lote.map((x) => x.crudo)); const s = lote.at(-1).seq; recibidos += lote.length; lote = []; progreso(recibidos, pend); await escribir("sinc", "A," + s); };
      const reiniciar = async () => { if (++reintentos > 8) throw new Error("La señal Bluetooth falla mucho. Acerque el teléfono y pruebe otra vez: lo recibido ya está guardado."); await escribir("sinc", "Z"); await espera(400); cola = []; act = null; if (lote.length) { await acusar(); await espera(300); } await escribir("sinc", "D"); };
      try {
        await escribir("sinc", "D"); let callado = 0;
        for (;;) {
          const b = await siguiente(700);
          if (b === null) throw CORTADO();
          if (b === undefined) { if (!vivo) throw CORTADO(); if (lote.length && !act) { await acusar(); callado = 0; } else if (++callado >= 6) { callado = 0; await reiniciar(); } continue; }
          callado = 0;
          if (b.length === 1 && b[0] === 90) { await acusar(); break; }
          if (b.length < 7) continue;
          const v = new DataView(b.buffer), seq = v.getUint32(0, true), off = v.getUint16(4, true), d = b.subarray(6);
          if (off === 0) act = { seq, n: 0, b: new Uint8Array(TAM) };
          if (!act || act.seq !== seq || act.n !== off || off + d.length > TAM) { await reiniciar(); continue; }
          act.b.set(d, off); act.n += d.length; if (act.n < TAM) continue;
          const crudo = act.b; act = null; const r = leerRegistro(crudo); if (!r || r.seq !== seq) { await reiniciar(); continue; }
          if (primero && seq < esperado) esperado = seq;
          primero = false; if (seq < esperado) { await escribir("sinc", "A," + (esperado - 1)); continue; }   // reenvío de algo ya guardado: se vuelve a acusar
          if (seq > esperado && saltoVisto !== seq) { saltoVisto = seq; await reiniciar(); continue; }   // ¿se perdió uno? se pide otra vez; si falta de nuevo, está dañado en el equipo
          saltados += seq - esperado; esperado = seq + 1; lote.push({ seq, crudo }); if (lote.length >= VENTANA) await acusar();
        }
      } finally { delete oyentes.sinc; }
      return { recibidos, saltados };
    },
    cerrar(cortar) { dev.removeEventListener("gattserverdisconnected", corte); fuera.forEach((f) => f()); if (cortar) try { dev.gatt.disconnect(); } catch (e) {} },
  };
  return E;
}
