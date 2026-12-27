/* Lectura de FitoPocket por Bluetooth (Web Bluetooth). Protocolo del firmware vigente (FW04-B2, sin cambios):
   nombre «FitoPocket-TEST», un servicio y una característica con notificaciones de texto:
   «V,hum,ce,temp» en enteros (humedad ÷10 = %, CE ÷1000 = dS/m, temperatura ÷10 = °C), «N» sin respuesta de la sonda, «E,...» error. */
export const NOMBRE = "FitoPocket-TEST";
export const SVC = "12345678-1234-5678-1234-56789abcdef0", SVC2 = "f1700500-0000-4f50-9c1a-5d2b7e4a1000";
const CAR = "12345678-1234-5678-1234-56789abcdef1";
export function interpretar(txt) {
  if (txt.startsWith("V,")) {
    const p = txt.split(","); const h = parseInt(p[1], 10), c = parseInt(p[2], 10), t = parseInt(p[3], 10);
    if (p.length !== 4 || [h, c, t].some((x) => !Number.isFinite(x))) return { error: "Trama inválida" };
    return { hum_raw: h, ce_raw: c, temp_raw: t, hum: h / 10, ce: c / 1000, temp: t / 10 };
  }
  if (txt === "N") return { error: "La sonda no responde" };
  if (txt.startsWith("E,")) return { error: "Error de la sonda (" + txt.slice(2) + ")" };
  return { error: "Trama desconocida" };
}
/* Hora del teléfono → FitoPocket, en cada enlace (también al reconectar). Un equipo sin servicio 2 (FW04) sigue midiendo igual. */
async function ponerHora(srv) {
  try { const h = await (await srv.getPrimaryService(SVC2)).getCharacteristic("f1700500-0002-4f50-9c1a-5d2b7e4a1000"); await h.startNotifications();
    let t, oir; const r = new Promise((res) => { oir = (e) => res(new TextDecoder().decode(e.target.value)); h.addEventListener("characteristicvaluechanged", oir); t = setTimeout(() => res(""), 6000); });
    try { await h.writeValueWithResponse(new TextEncoder().encode(String(Math.round(Date.now() / 1000)))); return (await r).startsWith("OK"); } finally { clearTimeout(t); h.removeEventListener("characteristicvaluechanged", oir); }
  } catch (e) { return false; }
}
async function leerFirmware(srv) { try { const v = await (await (await srv.getPrimaryService(SVC2)).getCharacteristic("f1700500-0001-4f50-9c1a-5d2b7e4a1000")).readValue(); return /(?:^|;)fw=([^;]+)/.exec(new TextDecoder().decode(v))?.[1] || null; } catch (e) { return null; } }
export const disponible = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
export async function conectar(onLectura, onEstado) {
  if (!disponible()) throw new Error("Este navegador no tiene Bluetooth web. Abra la app en Chrome.");
  const dev = await navigator.bluetooth.requestDevice({ filters: [{ name: NOMBRE }], optionalServices: [SVC, SVC2] });
  let vivo = true, enlace = Promise.resolve(), hora = null, fw = null;
  const enlazar = () => (enlace = enlazar1());
  async function enlazar1() {
    onEstado("conectando");
    const srv = await dev.gatt.connect(); const ch = await (await srv.getPrimaryService(SVC)).getCharacteristic(CAR);
    ch.addEventListener("characteristicvaluechanged", (e) => onLectura(interpretar(new TextDecoder().decode(e.target.value))));
    await ch.startNotifications(); hora = (await ponerHora(srv)) ? new Date() : null; fw = await leerFirmware(srv); onEstado("conectado");
  }
  dev.addEventListener("gattserverdisconnected", async () => {
    if (!vivo) return; onEstado("reconectando");
    for (let i = 0; i < 6 && vivo; i++) { await new Promise((r) => setTimeout(r, 1500 * (i + 1))); try { await enlazar(); return; } catch (e) {} }
    onEstado("desconectado");
  });
  await enlazar();
  return { nombre: dev.name || NOMBRE, dev, get firmware() { return fw; }, get hora() { return hora; }, listo: () => enlace.catch(() => {}), cerrar() { vivo = false; try { dev.gatt.disconnect(); } catch (e) {} } };
}
/* Sonda simulada: misma trama, cada 1 s, para probar sin el instrumento. */
export function simular(onLectura, onEstado, objetivo) {
  let buf = 0, fuera = false, ult = null;
  onEstado("conectado");
  const id = setInterval(() => {
    const o = objetivo(); if (!o) return;
    const clave = o.clave; if (clave !== ult) { ult = clave; buf = 0; }
    if (fuera) { onLectura(interpretar("V,0,0," + Math.round(o.t * 10))); return; }
    buf++; const k = Math.max(0, 1 - buf / 6), r = () => Math.random() - 0.5;
    const h = o.h + r() * (0.3 + 8 * k), c = o.ce + r() * (0.01 + 0.4 * k), t = o.t + r() * (0.1 + 1 * k);
    onLectura(interpretar(`V,${Math.round(h * 10)},${Math.round(c * 1000)},${Math.round(t * 10)}`));
  }, 1000);
  return { nombre: "sonda simulada", cerrar() { clearInterval(id); onEstado("desconectado"); }, sacar(v) { fuera = v; buf = 0; } };
}
