/* RF Gözcü arayüzü: tek dosya, derleme adımı yok (Pi'de olduğu gibi servis edilir). */
"use strict";

// ================================================================ yardımcılar
const $ = (s, k = document) => k.querySelector(s);
const $$ = (s, k = document) => Array.from(k.querySelectorAll(s));
const BICIM = {};
function sayi(v, d = 0) {
  if (v == null || !Number.isFinite(+v)) return "—";
  BICIM[d] = BICIM[d] || new Intl.NumberFormat("tr-TR", { minimumFractionDigits: d, maximumFractionDigits: d });
  return BICIM[d].format(v).replace("-", "−");
}
function isaretli(v, d = 1) {
  if (v == null || !Number.isFinite(+v)) return "—";
  return (v > 0 ? "+" : v < 0 ? "−" : "±") + sayi(Math.abs(v), d);
}
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function kacOnce(t) {
  const s = Math.max(0, simdiSunucu() - t);
  if (s < 5) return "şimdi";
  if (s < 60) return `${Math.round(s)} sn önce`;
  if (s < 3600) return `${Math.round(s / 60)} dk önce`;
  return `${Math.round(s / 3600)} sa önce`;
}
const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const tarihTr = g => { const [y, a, d] = (g || "").split("-").map(Number); return d ? `${d} ${AYLAR[a - 1]}` : g; };
const sure = s => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

let RENK = {};
function renkleriYenile() {
  const st = getComputedStyle(document.documentElement);
  for (const ad of ["vurgu", "alarm", "dikkat", "bilgi", "soluk", "yazi", "yazi-2", "eksen", "izgara", "kenar", "ucak-normal", "ucak-bekle", "panel-duz", "basari"])
    RENK[ad] = st.getPropertyValue("--" + ad).trim();
}
function alfa(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

// coğrafya (sunucudaki ozellikler.py ile aynı formüller)
const DR = 6371000, RAD = Math.PI / 180;
function kaydir(lat, lon, km, yon) {
  const d = km * 1000 / DR, t = yon * RAD, f1 = lat * RAD, l1 = lon * RAD;
  const f2 = Math.asin(Math.sin(f1) * Math.cos(d) + Math.cos(f1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(f1), Math.cos(d) - Math.sin(f1) * Math.sin(f2));
  return [f2 / RAD, ((l2 / RAD + 540) % 360) - 180];
}
function mesafeAz(lat0, lon0, lat, lon) {
  const f0 = lat0 * RAD, f = lat * RAD, df = f - f0, dl = (lon - lon0) * RAD;
  const a = Math.sin(df / 2) ** 2 + Math.cos(f0) * Math.cos(f) * Math.sin(dl / 2) ** 2;
  const y = Math.sin(dl) * Math.cos(f), x = Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(dl);
  return [2 * DR * Math.asin(Math.min(1, Math.sqrt(a))) / 1000, (Math.atan2(y, x) / RAD + 360) % 360];
}
const YONLER = ["kuzey", "kuzeydoğu", "doğu", "güneydoğu", "güney", "güneybatı", "batı", "kuzeybatı"];
const yonAdi = a => YONLER[Math.round((((a % 360) + 360) % 360) / 45) % 8];

function tuval(c) {
  const dpr = window.devicePixelRatio || 1, r = c.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, r.width, r.height);
  return { g, w: r.width, h: r.height };
}
const YAZI = '11px Inter, system-ui, sans-serif';

function bildir(metin, tur = "bilgi", ms = 4800) {
  const el = document.createElement("div");
  el.className = `bildirim ${tur}`;
  el.innerHTML = `<span>${esc(metin)}</span>`;
  $("#bildirimler").appendChild(el);
  setTimeout(() => { el.classList.add("cik"); setTimeout(() => el.remove(), 320); }, ms);
}

async function api(yol, govde) {
  const r = await fetch(yol, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(govde || {}) });
  let v = {};
  try { v = await r.json(); } catch (e) { /* boş yanıt */ }
  if (!r.ok) throw new Error(v.hata || `İstek başarısız (${r.status})`);
  return v;
}

// ================================================================ durum
const MOD_AD = { ucak: "Uçak", cihaz433: "433 MHz cihazlar", spektrum: "Spektrum" };
const S = {
  durum: null, model: null, mod: { mod: "ucak", gecis: false, adimlar: [] }, gecisPenceresi: false, hedefMod: null,
  ucaklar: new Map(), secili: null, sunucuT: Date.now() / 1000, sunucuFark: 0,
  sim: { acik: false, id: null, km: 50, yonMod: "uzaga", serbestYon: 45, rampa: 0 },
  cihazlar: new Map(), patlamalar: [], seciliPatlama: 0, pAnim: null,
  zarf: { tampon: new Float32Array(30000).fill(-120), yaz: 0, dolu: 0, t: 0, taban: null, us: 200, kirli: false, isaret: [] },
  sp: { son: null, tepe: null, anahtar: null, olcek: null, imlec: null, formDolu: false },
  gizli: localStorage.getItem("rfg-gizli") === "1", konumSec: false,
};
const simdiSunucu = () => Date.now() / 1000 + S.sunucuFark;

// ================================================================ WebSocket
let ws, wsDeneme = 0;
function baglan() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => { wsDeneme = 0; baglantiGoster(true); };
  ws.onclose = () => { baglantiGoster(false); setTimeout(baglan, Math.min(8000, 700 * 2 ** wsDeneme++)); };
  ws.onmessage = e => {
    let m;
    try { m = JSON.parse(e.data); } catch (err) { return; }
    const f = ISLEYICI[m.tip];
    if (f) { try { f(m); } catch (err) { console.error(m.tip, err); } }
  };
}
function baglantiGoster(bagli) {
  const el = $("#baglanti");
  el.className = "durum-nokta " + (bagli ? "bagli" : "kopuk");
  el.innerHTML = `<span>${bagli ? "Bağlı" : "Bağlantı koptu, yeniden deneniyor…"}</span>`;
  el.title = bagli ? "Sunucuya bağlı" : "Bağlantı koptu";
}
const ISLEYICI = {
  durum: durumIsle, mod: modIsle, baslangic: baslangicIsle, ucaklar: ucaklarIsle,
  zarf: zarfIsle, patlama: patlamaIsle, cihaz: m => cihazIsle(m.cihaz, true),
  spektrum: spektrumIsle, uyari: m => bildir(m.metin, "uyari", 7000),
};

function durumIsle(m) {
  const ilk = !S.durum;
  const eskiIst = S.durum && JSON.stringify(S.durum.istasyon);
  S.durum = m; S.model = m.model;
  const kr = $("#kaynakRozet");
  kr.hidden = false;
  if (m.kaynak === "tekrar") { kr.className = "rozet tekrar"; kr.textContent = `Kayıt tekrarı · ${tarihTr(m.tekrar && m.tekrar.gun)}`; }
  else { kr.className = "rozet canli"; kr.textContent = "Canlı"; }
  $("#donanimRozet").hidden = m.donanim !== "simule";
  modelAltGuncelle();
  if (ilk || eskiIst !== JSON.stringify(m.istasyon)) istasyonCiz(true);
  spektrumSecenekleri(m.secenekler);
  const r = m.readsb === true ? "çalışıyor" : m.readsb === false ? "durdu" : "bilinmiyor";
  const izin = m.sudo === true ? "var" : m.sudo === false ? '<b style="color:var(--alarm)">yok (mod geçişi yapılamaz)</b>' : "bilinmiyor";
  $("#piBilgi").innerHTML = `readsb: <b>${r}</b>${m.sicaklik != null ? ` · işlemci ${sayi(m.sicaklik, 1)} °C` : ""} · bağlı tarayıcı ${m.istemci}<br>` +
    `readsb'yi durdurma izni: ${izin}<br>` +
    `Uçak modundan çıkıldığında arayüz ${Math.round(m.otomatik_donus_s / 60)} dk boyunca kapalı kalırsa Pi kendiliğinden uçak moduna döner.` +
    (m.istasyon_kaynak ? `<br>İstasyon bilgisi: ${esc(m.istasyon_kaynak)}` : "");
}

function modelAltGuncelle() {
  const m = S.model;
  if (!m) return;
  $("#modelAlt").innerHTML = `<span>Model <b>${esc(m.motor)}</b></span>` +
    (m.cikarim_us != null ? `<span>çıkarım <b>${sayi(m.cikarim_us / 1000, 3)} ms</b>/uçak</span>` : "") +
    `<span>eşik <b>|z| > ${sayi(m.esik, 2)}</b></span><span>pencere <b>${m.pencere_s} sn</b></span>`;
}

// ================================================================ mod yönetimi
const ANTEN = {
  ucak: ["Kısa çubuklar · her biri ~6,9 cm", "1090 MHz için. Model bu anten ayarıyla eğitildi.", 13],
  cihaz433: ["Uzun çubuklar · her biri ~52 cm", "433,92 MHz için (3/4 dalga boyu).", 26],
};
function antenOnerisi(f) {
  const ceyrek = 7500 / f;
  if (ceyrek <= 13) return [`Kısa çubuklar · her biri ~${sayi(Math.max(5, ceyrek), 1)} cm`, `${sayi(f, 2)} MHz için çeyrek dalga.`, 13];
  if (ceyrek < 23) return [`Uzun çubuklar · her biri ~${sayi(ceyrek * 3, 0)} cm`, `${sayi(f, 2)} MHz için 3/4 dalga.`, 26];
  if (ceyrek <= 100) return [`Uzun çubuklar · her biri ~${sayi(ceyrek, 0)} cm`, `${sayi(f, 2)} MHz için çeyrek dalga.`, 26];
  return ["Uzun çubuklar sonuna kadar açık (~100 cm)", "Bu frekans için anten kısa kalır; sinyal zayıf görünebilir.", 28];
}

function sekmeleriGuncelle() {
  const nav = $("#modlar");
  nav.classList.toggle("geciste", !!S.mod.gecis);
  let etkin = null;
  for (const b of $$("button", nav)) {
    const sec = b.dataset.mod === S.mod.mod;
    b.setAttribute("aria-selected", sec ? "true" : "false");
    b.disabled = !!S.mod.gecis;
    if (sec) etkin = b;
  }
  if (etkin) {
    const isr = $(".modlar-isaret", nav);
    isr.style.left = etkin.offsetLeft + "px";
    isr.style.width = etkin.offsetWidth + "px";
  }
}

function gorunumGoster(mod) {
  for (const s of $$(".gorunum")) s.hidden = s.dataset.gorunum !== mod;
  if (mod === "ucak" && harita) setTimeout(() => harita.invalidateSize(), 30);
  if (mod !== "ucak") ucaklariTemizle();
  if (mod === "spektrum") { S.sp.tepe = null; S.sp.olcek = null; }
}

function modIsle(m) {
  const onceki = S.mod.mod;
  S.mod = m;
  sekmeleriGuncelle();
  if (onceki !== m.mod || $(`.gorunum[data-gorunum="${m.mod}"]`).hidden) gorunumGoster(m.mod);
  if (m.gecis || S.gecisPenceresi) gecisPenceresi(m);
  if (m.mod === "cihaz433" && m.patlamalar && m.patlamalar.length && !S.patlamalar.length) {
    S.patlamalar = m.patlamalar.slice().reverse();
    kucuklerCiz(); patlamaGoster(0, false);
  }
  if (m.spektrum_ayar) spektrumFormDoldur(m.spektrum_ayar);
}

function modSec(hedef) {
  if (S.mod.gecis || hedef === S.mod.mod) return;
  const d = $("#onayDlg");
  const ucaktan = S.mod.mod === "ucak";
  $("#onayBaslik").textContent = `${MOD_AD[hedef]} moduna geçilsin mi?`;
  $("#onayMetin").textContent = {
    ucak: "Alıcı yeniden readsb'ye verilir; uçak takibi, sahte konum skoru ve veri toplama kaldığı yerden sürer.",
    cihaz433: "Alıcı 433,92 MHz'e ayarlanır. Etraftaki hava istasyonları, sensörler ve kumandalar dinlenir; sinyaller canlı çizilir.",
    spektrum: "Alıcı seçtiğiniz merkez frekansa ayarlanır; spektrum, şelale ve zaman alanı canlı gösterilir.",
  }[hedef];
  $("#onayUyari").hidden = !ucaktan;
  $("#onayUyariMetin").textContent = `Bu modda uçak verisi toplanmaz: Pi, readsb servisini durdurur. Arayüzü kapatırsanız Pi ${Math.round((S.durum ? S.durum.otomatik_donus_s : 180) / 60)} dakika sonra kendiliğinden uçak moduna döner.`;
  const [anten, not, kol] = hedef === "spektrum" ? antenOnerisi(parseFloat($("#spMerkez").value) || 433.92) : ANTEN[hedef];
  $("#onayAnten").textContent = anten;
  $("#onayAntenNot").textContent = not;
  $("#antenSol").setAttribute("d", `M33 26 ${33 - kol} ${26 - kol * .8}`);
  $("#antenSag").setAttribute("d", `M33 26 ${33 + kol} ${26 - kol * .8}`);
  const kutuGerek = hedef === "ucak";
  const izinYok = !!S.durum && S.durum.sudo === false && (ucaktan || hedef === "ucak");
  $("#onaySudo").hidden = !izinYok;
  $("#onayKutuAlan").hidden = !kutuGerek || izinYok;
  $("#onayKutu").checked = false;
  $("#onayKutuMetin").textContent = "Anteni kısa çubuklara (~6,9 cm) geri aldım";
  $("#onayEvet").disabled = kutuGerek || izinYok;
  $("#onayEvet").textContent = `${MOD_AD[hedef]} moduna geç`;
  d.returnValue = "";
  d.showModal();
  d.onclose = () => { if (d.returnValue === "evet") modDegistir(hedef); };
}
$("#onayKutu").addEventListener("change", e => { $("#onayEvet").disabled = !e.target.checked || !$("#onaySudo").hidden; });

async function modDegistir(hedef) {
  S.hedefMod = hedef;
  const sp = hedef === "spektrum" ? spektrumFormOku() : undefined;
  try { await api("/api/mod", { mod: hedef, spektrum: sp }); }
  catch (e) { bildir(e.message, "hata"); }
}

const IKON_TAMAM = '<svg><use href="#i-tamam"/></svg>', IKON_HATA = '<svg><use href="#i-carpi"/></svg>';
function gecisPenceresi(m) {
  const d = $("#gecisDlg");
  if (m.gecis && !d.open) {
    d.showModal();
    S.gecisPenceresi = true;
    $("#gecisHata").hidden = true; $("#gecisAlt").hidden = true;
  }
  const hedef = S.hedefMod || m.mod;
  $("#gecisBaslik").textContent = m.gecis ? `${MOD_AD[hedef]} moduna geçiliyor` : m.hata ? "Geçiş tamamlanamadı" : `${MOD_AD[m.mod]} modu hazır`;
  $("#gecisAdimlar").innerHTML = (m.adimlar || []).map(a =>
    `<li class="${a.durum}"><span class="ikon">${a.durum === "tamam" ? IKON_TAMAM : a.durum === "hata" ? IKON_HATA : ""}</span>` +
    `<span>${esc(a.metin)}${a.ayrinti ? `<small>${esc(a.ayrinti)}</small>` : ""}</span></li>`).join("");
  if (!m.gecis && S.gecisPenceresi) {
    if (m.hata) {
      $("#gecisHata").hidden = false;
      $("#gecisHata").textContent = m.hata;
      $("#gecisAlt").hidden = false;
    } else {
      setTimeout(() => { if (d.open) d.close(); }, 900);
      S.gecisPenceresi = false; S.hedefMod = null;
    }
  }
}
$("#gecisTamam").addEventListener("click", () => { $("#gecisDlg").close(); S.gecisPenceresi = false; S.hedefMod = null; });
for (const b of $$("#modlar button")) b.addEventListener("click", () => modSec(b.dataset.mod));
window.addEventListener("resize", () => { sekmeleriGuncelle(); });

// ================================================================ harita
let harita = null, karo = null;
const K = {};
// OpenStreetMap karoları; koyu temada CSS filtresiyle karartılır (stil.css: .leaflet-tile-pane)
const KARO = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
function haritaKur() {
  if (typeof L === "undefined") {
    $("#harita").innerHTML = '<div class="harita-hata">Harita kütüphanesi yüklenemedi (internet bağlantısı yok olabilir).<br>Uçak listesi ve sahte konum skorları yine de çalışır.</div>';
    return;
  }
  harita = L.map("harita", { zoomControl: false, worldCopyJump: true, zoomSnap: 0.5, minZoom: 4 }).setView([39, 33], 6);
  L.control.zoom({ position: "bottomleft" }).addTo(harita);
  K.izCizici = L.canvas({ padding: 0.4 });
  K.halka = L.layerGroup().addTo(harita);
  K.iz = L.layerGroup().addTo(harita);
  K.sim = L.layerGroup().addTo(harita);
  K.ist = L.layerGroup().addTo(harita);
  K.ucak = L.layerGroup().addTo(harita);
  karoKur();
  harita.on("zoomend", () => $("#harita").classList.toggle("etiketler-acik", harita.getZoom() >= 9));
  harita.on("click", e => {
    if (S.konumSec) { konumSecildi(e.latlng); return; }
    if (!S.sim.acik) seciliYap(null);
  });
}
function karoKur() {
  if (!harita) return;
  if (karo) karo.remove();
  karo = L.tileLayer(KARO, {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıcıları',
  }).addTo(harita);
  karo.bringToBack();
}

let gizliOfset = null;
function istasyonCiz(merkezle) {
  const d = S.durum;
  $("#istasyonUyari").hidden = !d || !!d.istasyon_tamam;
  if (!harita) return;
  K.halka.clearLayers(); K.ist.clearLayers();
  if (!d || !d.istasyon_tamam) return;
  let p = [d.istasyon.enlem, d.istasyon.boylam];
  if (S.gizli) {               // gerçek merkezi açık etmemek için 0–2,5 km rastgele kaydır
    gizliOfset = gizliOfset || [Math.random() * 2.5, Math.random() * 360];
    p = kaydir(p[0], p[1], gizliOfset[0], gizliOfset[1]);
  }
  for (const km of [25, 50, 100, 200]) {
    L.circle(p, { radius: km * 1000, color: RENK.eksen, weight: 1, opacity: .9, dashArray: "2 7", fill: false, interactive: false }).addTo(K.halka);
    L.marker(kaydir(p[0], p[1], km, 0), { interactive: false, keyboard: false,
      icon: L.divIcon({ className: "metin-ikon", html: `<span class="halka-etiket">${km} km</span>`, iconSize: [0, 0] }) }).addTo(K.halka);
  }
  if (S.gizli) {
    L.circle(p, { radius: 6000, stroke: false, fillColor: RENK.vurgu, fillOpacity: .16, interactive: false }).addTo(K.ist);
    harita.setMaxZoom(10);
  } else {
    L.marker(p, { interactive: false, keyboard: false, zIndexOffset: -500, icon: L.divIcon({
      className: "istasyon-ikon", iconSize: [48, 48], iconAnchor: [24, 24],
      html: '<div class="istasyon"><i></i><i></i><div class="cekirdek"><svg><use href="#i-anten"/></svg></div></div>' }) }).addTo(K.ist);
    harita.setMaxZoom(18);
  }
  if (merkezle) harita.setView(p, 8.5);
}

// ================================================================ uçaklar
const UCAK_SVG = '<svg class="govde" viewBox="0 0 24 24"><path d="M12 1.8c.8 0 1.3.7 1.3 1.6v5.6l7.9 4.6v2.2l-7.9-2.4v4.9l2.3 1.8v1.8L12 21l-3.6.9v-1.8l2.3-1.8v-4.9l-7.9 2.4v-2.2l7.9-4.6V3.4c0-.9.5-1.6 1.3-1.6z"/></svg>';
const ucakAdi = v => v.cagri || "#" + String(v.id).slice(0, 6).toUpperCase();

function baslangicIsle(m) {
  ucaklariTemizle();
  const simdi = performance.now();
  for (const v of m.ucaklar || []) {
    const u = ucakOlustur(v);
    S.ucaklar.set(v.id, u);
    u.izNokta = (v.iz || []).slice(-1200);
    if (u.iz) u.iz.setLatLngs(u.izNokta);
    u.gecmis = v.gecmis || [];
    ucakGuncelle(u, v, simdi);
  }
  S.cihazlar.clear(); $("#cihazIzgara").innerHTML = "";
  for (const c of (m.cihazlar || []).slice().reverse()) cihazIsle(c, false);
  listeCiz(); ozetCiz();
}

function ucakOlustur(v) {
  const u = { id: v.id, v, gecmis: [], izNokta: [], goster: [v.enlem, v.boylam], taban: null, ofset: [0, 0], gecisMs: 900, aci: v.yon_deg || 0 };
  if (harita) {
    u.marker = L.marker([v.enlem, v.boylam], { keyboard: false, icon: L.divIcon({
      className: "ucak-ikon", iconSize: [34, 34], iconAnchor: [17, 17],
      html: `<div class="ucak"><span class="hale"></span>${UCAK_SVG}<span class="etiket"></span></div>` }) }).addTo(K.ucak);
    u.marker.on("click", e => { L.DomEvent.stopPropagation(e); seciliYap(u.id); });
    u.el = u.marker.getElement() && u.marker.getElement().firstElementChild;
    u.iz = L.polyline([], { renderer: K.izCizici, weight: 2, opacity: .45, interactive: false, lineCap: "round", lineJoin: "round" }).addTo(K.iz);
  }
  return u;
}

function ucakSil(id) {
  const u = S.ucaklar.get(id);
  if (!u) return;
  for (const k of ["marker", "iz", "hayalet", "bag", "bagEtiket"]) if (u[k]) u[k].remove();
  S.ucaklar.delete(id);
  if (S.secili === id) { if (S.sim.acik && S.sim.id === id) { bildir("Simülasyondaki uçak menzilden çıktı.", "uyari"); simKapat(false); } seciliYap(null); }
}
function ucaklariTemizle() { for (const id of Array.from(S.ucaklar.keys())) ucakSil(id); listeCiz(); ozetCiz(); }

function ucakGuncelle(u, v, simdi) {
  u.v = v;
  const g = u.goster;
  const sicrama = Math.abs(g[0] - v.enlem) + Math.abs(g[1] - v.boylam);
  u.taban = { lat: v.enlem, lon: v.boylam, t: simdi, hiz: v.hiz_kt, yon: v.yon_deg };
  u.ofset = sicrama > 2 ? [0, 0] : [g[0] - v.enlem, g[1] - v.boylam];
  u.gecisMs = sicrama > 0.05 ? 1800 : 950;
  const son = u.izNokta[u.izNokta.length - 1];
  if (!son || Math.abs(son[0] - v.enlem) + Math.abs(son[1] - v.boylam) > 3e-4) {
    u.izNokta.push([v.enlem, v.boylam]);
    if (u.izNokta.length > 1200) u.izNokta.shift();
    if (u.iz) u.iz.setLatLngs(u.izNokta);
  }
  if (v.ornek && (!u.gecmis.length || u.gecmis[u.gecmis.length - 1][0] < v.ornek[0])) {
    u.gecmis.push(v.ornek);
    while (u.gecmis.length && u.gecmis[0][0] < v.ornek[0] - 240) u.gecmis.shift();
  }
  if (v.yon_deg != null) u.aci += ((v.yon_deg - u.aci + 540) % 360) - 180;
  ucakStil(u);
}

function ucakStil(u) {
  const v = u.v, el = u.el;
  if (!el) return;
  const secili = S.secili === u.id;
  el.className = `ucak ${v.durum}${secili ? " secili" : ""}${v.sahte ? " sahte" : ""}`;
  el.querySelector(".govde").style.transform = `rotate(${u.aci}deg)`;
  el.querySelector(".etiket").innerHTML = `${esc(ucakAdi(v))}<small>${v.irtifa_ft != null ? "FL" + Math.round(v.irtifa_ft / 100) : ""}</small>`;
  const renk = v.durum === "supheli" ? RENK.alarm : v.durum === "normal" ? RENK["ucak-normal"] : RENK["ucak-bekle"];
  if (u.iz) u.iz.setStyle({ color: renk, opacity: secili ? .95 : v.durum === "supheli" ? .8 : .4, weight: secili ? 3 : 2 });
  if (u.marker) u.marker.setZIndexOffset(secili ? 1000 : v.durum === "supheli" ? 600 : v.sahte ? 500 : 0);
}

function ucaklarIsle(m) {
  if (S.mod.mod !== "ucak") return;
  S.sunucuFark = m.t - Date.now() / 1000;
  S.ucakAkis = { taze: m.taze, ham: m.ham, konumlu: m.konumlu };
  if (m.cikarim_us != null && S.model) { S.model.cikarim_us = m.cikarim_us; }
  const simdi = performance.now(), gorulen = new Set();
  for (const v of m.liste) {
    gorulen.add(v.id);
    let u = S.ucaklar.get(v.id);
    if (!u) { u = ucakOlustur(v); S.ucaklar.set(v.id, u); }
    ucakGuncelle(u, v, simdi);
  }
  for (const id of Array.from(S.ucaklar.keys())) if (!gorulen.has(id)) ucakSil(id);
  const tb = $("#tekrarBilgi");
  tb.hidden = !m.tekrar;
  if (m.tekrar) tb.textContent = `Kayıt oynatılıyor · ${tarihTr(m.tekrar.gun)} ${m.tekrar.saat_utc} UTC`;
  listeCiz(); ozetCiz(); modelAltGuncelle();
  if (S.secili) seciliGuncelle();
  hikayeGuncelle();
}

function siraliUcaklar() {
  const oncelik = v => (v.sahte ? 0 : v.durum === "supheli" ? 1 : 2);
  return Array.from(S.ucaklar.values()).map(u => u.v)
    .sort((a, b) => oncelik(a) - oncelik(b) || (a.mesafe_km ?? 1e9) - (b.mesafe_km ?? 1e9));
}

// Satırlar anahtarlı güncellenir: tıklama anında öğe silinip yeniden yaratılmaz.
function listeCiz() {
  const ul = $("#ucakListe");
  const liste = siraliUcaklar();
  const bos = $(".bos", ul);
  if (!liste.length) {
    // neden boş: readsb veri vermiyor mu, uçak mı yok, konum mu yok?
    const a = S.ucakAkis;
    let metin = "Uçak verisi bekleniyor…";
    if (a && a.taze === false)
      metin = "<b>readsb'den veri gelmiyor.</b><br>aircraft.json güncellenmiyor. Pi'de kontrol edin:<br><code>systemctl status readsb</code>";
    else if (a && a.ham > 0)
      metin = `<b>${a.ham} uçağın sinyali alınıyor</b> ama hiçbiri henüz konum bildirmedi.<br>Konum mesajı çözülünce haritada görünecekler.`;
    else if (a)
      metin = "<b>Alıcı çalışıyor, ama şu an menzilde uçak yok.</b><br>Uçaklar göründükçe burada listelenecek.";
    ul.innerHTML = S.mod.mod === "ucak" ? `<li class="bos" style="display:block;cursor:default">${metin}</li>` : "";
    return;
  }
  if (bos) bos.remove();
  const mevcut = new Map($$("li[data-id]", ul).map(li => [li.dataset.id, li]));
  liste.forEach((v, i) => {
    const alt = [v.kategori_adi, v.irtifa_ft != null ? `${sayi(v.irtifa_ft * 0.3048, 0)} m` : null].filter(Boolean).join(" · ");
    const sag = v.durum === "izleniyor" ? `<small>kanıt ${v.n || 0}/${S.model ? S.model.min_satir : 6}</small>` : `<small>|z| ${sayi(Math.abs(v.z), 1)}</small>`;
    const html = `<span class="nokta"></span><span class="ad"><b>${esc(ucakAdi(v))}</b>${v.sahte ? '<span class="sahte-rozet">SİMÜLASYON</span>' : ""}<small>${esc(alt)}</small></span>` +
      `<span class="sag sayi">${sayi(v.mesafe_km, 0)} km${sag}</span>`;
    let li = mevcut.get(v.id);
    if (!li) { li = document.createElement("li"); li.dataset.id = v.id; }
    mevcut.delete(v.id);
    const sinif = `${v.durum}${S.secili === v.id ? " secili" : ""}`;
    if (li.className !== sinif) li.className = sinif;
    if (li._html !== html) { li.innerHTML = html; li._html = html; }
    if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null);
  });
  for (const li of mevcut.values()) li.remove();
}
$("#ucakListe").addEventListener("click", e => {
  const li = e.target.closest("li[data-id]");
  if (li) seciliYap(li.dataset.id, true);
});

function ozetCiz() {
  let n = 0, s = 0;
  for (const u of S.ucaklar.values()) { if (u.v.durum === "normal") n++; if (u.v.durum === "supheli") s++; }
  $("#kpiToplam").textContent = S.ucaklar.size;
  $("#kpiNormal").textContent = n;
  $("#kpiSupheli").textContent = s;
  $("#kpiSupheliKutu").classList.toggle("var", s > 0);
}

// ================================================================ seçili uçak
function seciliYap(id, ortala = false) {
  const onceki = S.secili;
  if (S.sim.acik && !S.sim.calisiyor && id !== S.sim.id) simKapat(false);
  S.secili = id && S.ucaklar.has(id) ? id : null;
  for (const k of [onceki, S.secili]) { const u = k && S.ucaklar.get(k); if (u) ucakStil(u); }
  if (onceki !== S.secili) seciliKur();
  if (S.secili && ortala && harita) harita.panTo(S.ucaklar.get(S.secili).goster, { animate: true, duration: .6 });
  listeCiz();
}

function seciliKur() {
  const alan = $("#seciliAlan");
  if (!S.secili) { alan.innerHTML = ""; return; }
  alan.innerHTML = `<div id="simAlan"></div>
  <div class="kart secili-kart">
    <div class="secili-ust"><div><h2 id="sAd"></h2><p id="sAlt"></p></div>
      <button class="kapat" id="sKapat" aria-label="Seçimi kaldır"><svg width="14" height="14"><use href="#i-carpi"/></svg></button></div>
    <div class="olcu">
      <div><span>Uzaklık</span><b id="sMesafe" class="sayi"></b></div>
      <div><span>İrtifa</span><b id="sIrtifa" class="sayi"></b></div>
      <div><span>Hız</span><b id="sHiz" class="sayi"></b></div>
      <div><span>Yön</span><b id="sYon"></b></div>
    </div>
    <div class="dogrulama">
      <h4>Sinyal doğrulaması</h4>
      <div class="karsilastir">
        <div class="beklenen"><span>Model bekliyor</span><b id="sBek" class="sayi"></b></div>
        <div><span>Antende ölçülen</span><b id="sOlc" class="sayi"></b></div>
        <span class="fark-cip sayi" id="sFark" title="Son 1 dakikanın ortalama farkı"></span>
      </div>
      <canvas class="grafik" id="sGrafik" aria-label="Ölçülen ve beklenen sinyal"></canvas>
      <div class="grafik-lejant"><span><i style="background:var(--yazi)"></i>Ölçülen</span><span><i style="background:var(--bilgi)"></i>Model beklentisi</span><span>son 4 dakika</span></div>
      <div>
        <div class="skor-cubuk" id="sSkor"><span class="alarm-bolge"></span><span class="esik"></span><span class="imlec"></span></div>
        <div class="skor-satir"><span id="sSkorMetin"></span><span id="sEsikMetin"></span></div>
      </div>
      <div class="karar" id="sKarar" aria-live="polite"></div>
    </div>
    <div class="btn-satir">
      <button class="btn" id="sOrtala"><svg><use href="#i-ortala"/></svg>Haritada ortala</button>
      <button class="btn alarm" id="sSim"><svg><use href="#i-sahte"/></svg>Sahte konum dene</button>
    </div>
  </div>`;
  $("#sKapat").onclick = () => { if (S.sim.calisiyor) simBitir(); seciliYap(null); };
  $("#sOrtala").onclick = () => { const u = S.ucaklar.get(S.secili); if (u && harita) harita.setView(u.goster, Math.max(harita.getZoom(), 9)); };
  $("#sSim").onclick = () => simAc(S.secili);
  if (S.sim.acik && S.sim.id === S.secili) simCiz();
  seciliGuncelle();
}

function seciliGuncelle() {
  const u = S.ucaklar.get(S.secili);
  if (!u || !$("#sAd")) return;
  const v = u.v, m = S.model || { esik: 3, min_satir: 6 };
  $("#sAd").textContent = ucakAdi(v);
  $("#sAlt").textContent = `${v.kategori_adi}${v.cagri ? "" : " · kimlik gizli (özet)"}`;
  $("#sMesafe").textContent = `${sayi(v.mesafe_km, 1)} km`;
  $("#sIrtifa").textContent = v.irtifa_ft != null ? `${sayi(v.irtifa_ft * 0.3048, 0)} m` : "—";
  $("#sHiz").textContent = v.hiz_kt != null ? `${sayi(v.hiz_kt * 1.852, 0)} km/sa` : "—";
  $("#sYon").textContent = v.yon_deg != null ? yonAdi(v.yon_deg) : "—";
  $("#sBek").innerHTML = v.beklenen != null ? `${sayi(v.beklenen, 1)}<small>dBFS</small>` : "—";
  $("#sOlc").innerHTML = v.rssi != null ? `${sayi(v.rssi, 1)}<small>dBFS</small>` : "—";
  const fark = $("#sFark");
  fark.textContent = v.fark != null ? `${isaretli(v.fark, 1)} dB` : "—";
  fark.className = "fark-cip sayi" + (v.durum === "supheli" ? " alarm" : "");
  // skor çubuğu
  const M = Math.max(6, m.esik * 2), zAbs = v.z != null ? Math.abs(v.z) : 0;
  const cubuk = $("#sSkor");
  cubuk.className = "skor-cubuk" + (v.durum === "supheli" ? " alarm" : v.durum === "izleniyor" ? " bekle" : "");
  $(".esik", cubuk).style.left = `${m.esik / M * 100}%`;
  $(".alarm-bolge", cubuk).style.left = `${m.esik / M * 100}%`;
  $(".imlec", cubuk).style.left = `${Math.min(zAbs, M) / M * 100}%`;
  $("#sSkorMetin").textContent = v.z != null ? `Şüphe skoru |z| = ${sayi(zAbs, 2)}` : `Kanıt: ${v.n || 0}/${m.min_satir} ölçüm`;
  $("#sEsikMetin").textContent = `eşik ${sayi(m.esik, 2)}`;
  const karar = $("#sKarar");
  karar.className = "karar" + (v.durum === "supheli" ? " alarm" : v.durum === "izleniyor" ? " bekle" : "");
  karar.textContent = kararMetni(v, m);
  $("#sSim").hidden = !!v.sahte || (S.sim.acik && S.sim.id === v.id);
  rssiGrafik(u);
}

function kararMetni(v, m) {
  if (v.durum === "izleniyor") {
    if (v.yerde) return "Uçak yerde; sinyal doğrulaması yalnızca havadaki uçaklar için yapılır.";
    return `Kanıt toplanıyor: ${v.n || 0}/${m.min_satir} ölçüm. Karar vermek için son 1 dakikada en az ${m.min_satir} ölçüm (≈30 sn) gerekiyor.`;
  }
  if (v.durum === "normal")
    return `Sinyal gücü, uçağın bildirdiği konumla uyumlu. Son 1 dakikada ölçülen sinyal beklenenden ortalama ${isaretli(v.fark, 1)} dB farklı; bu, normal dalgalanma içinde.`;
  return v.fark > 0
    ? `Sinyal beklenenden ortalama ${sayi(v.fark, 1)} dB güçlü geliyor: uçak, söylediğinden daha yakında olabilir.`
    : `Sinyal beklenenden ortalama ${sayi(-v.fark, 1)} dB zayıf geliyor: uçak, söylediğinden daha uzakta olabilir.`;
}

function rssiGrafik(u) {
  const c = $("#sGrafik");
  if (!c) return;
  const { g, w, h } = tuval(c);
  const G = u.gecmis.filter(x => x[1] != null && x[2] != null);
  const simdi = simdiSunucu(), sol = 34, sag = 6, ust = 6, alt = 16, cw = w - sol - sag, ch = h - ust - alt;
  let lo = Infinity, hi = -Infinity;
  for (const x of G) { lo = Math.min(lo, x[1], x[2]); hi = Math.max(hi, x[1], x[2]); }
  if (!G.length) { lo = -35; hi = -20; }
  lo = Math.floor(lo - 2); hi = Math.ceil(hi + 2);
  const X = t => sol + cw * (1 - (simdi - t) / 240), Y = v => ust + ch * (hi - v) / (hi - lo);
  g.font = YAZI; g.fillStyle = RENK.soluk; g.strokeStyle = RENK.izgara; g.lineWidth = 1; g.textAlign = "right";
  const adim = hi - lo > 16 ? 5 : 2;
  for (let v = Math.ceil(lo / adim) * adim; v <= hi; v += adim) {
    g.beginPath(); g.moveTo(sol, Y(v)); g.lineTo(w - sag, Y(v)); g.stroke();
    g.fillText(sayi(v, 0), sol - 5, Y(v) + 4);
  }
  g.textAlign = "center";
  for (const s of [240, 180, 120, 60, 0]) g.fillText(s ? `−${s / 60} dk` : "şimdi", Math.min(w - 20, Math.max(sol + 14, X(simdi - s))), h - 3);
  if (!G.length) {
    g.fillStyle = RENK.soluk; g.textAlign = "center"; g.fillText("İlk ölçüm bekleniyor…", sol + cw / 2, ust + ch / 2);
    return;
  }
  const alarm = u.v.durum === "supheli";
  g.fillStyle = alfa(alarm ? RENK.alarm : RENK.vurgu, .18);
  g.beginPath();
  G.forEach((x, i) => (i ? g.lineTo(X(x[0]), Y(x[1])) : g.moveTo(X(x[0]), Y(x[1]))));
  for (let i = G.length - 1; i >= 0; i--) g.lineTo(X(G[i][0]), Y(G[i][2]));
  g.closePath(); g.fill();
  g.setLineDash([5, 4]); g.strokeStyle = RENK.bilgi; g.lineWidth = 2; g.beginPath();
  G.forEach((x, i) => (i ? g.lineTo(X(x[0]), Y(x[2])) : g.moveTo(X(x[0]), Y(x[2])))); g.stroke(); g.setLineDash([]);
  g.strokeStyle = RENK.yazi; g.lineWidth = 2; g.beginPath();
  G.forEach((x, i) => (i ? g.lineTo(X(x[0]), Y(x[1])) : g.moveTo(X(x[0]), Y(x[1])))); g.stroke();
  g.fillStyle = RENK.yazi;
  for (const x of G) { g.beginPath(); g.arc(X(x[0]), Y(x[1]), 2.2, 0, 7); g.fill(); }
}

// ================================================================ sahte konum simülasyonu
function simAc(id) {
  const u = S.ucaklar.get(id);
  if (!u) return;
  if (!S.durum || !S.durum.istasyon_tamam) { bildir("Önce istasyon konumunu girin.", "uyari"); return; }
  Object.assign(S.sim, { acik: true, id, calisiyor: !!u.v.sahte });
  simCiz();
  $("#yanKaydir").scrollTo({ top: 0, behavior: "smooth" });
}

function simYon(u) {
  const az = u.v.azimut ?? 0;
  return { uzaga: az, yakina: (az + 180) % 360, yana: (az + 90) % 360, serbest: S.sim.serbestYon }[S.sim.yonMod];
}

function simCiz() {
  const alan = $("#simAlan");
  const u = S.ucaklar.get(S.sim.id);
  if (!alan || !u) return;
  if (u.v.sahte) {
    S.sim.calisiyor = true;
    const sh = u.v.sahte;
    alan.innerHTML = `<div class="kart sim-kart">
      <header><span class="rozet">Simülasyon sürüyor · yalnızca yazılımda</span>
        <h2>${esc(ucakAdi(u.v))}: ${sayi(sh.km, 0)} km ${yonAdi(sh.yon)} yönüne</h2>
        <p>Haritada kesikli uçak gerçek konumu, dolu uçak bildirilen (sahte) konumu gösterir.</p></header>
      <div class="sim-suruyor"><span>Geçen süre</span><span class="saat" id="simSaat">00:00</span></div>
      <button class="btn genis" id="simBitir"><svg><use href="#i-dur"/></svg>Simülasyonu bitir</button>
    </div>`;
    $("#simBitir").onclick = simBitir;
    return;
  }
  S.sim.calisiyor = false;
  alan.innerHTML = `<div class="kart sim-kart">
    <header><span class="rozet">Simülasyon · yalnızca yazılımda</span><h2>Sahte konum dene</h2>
      <p>${esc(ucakAdi(u.v))} uçağının bildirdiği konum yazılımda kaydırılır; antende ölçülen sinyal gerçek kalır. Hiçbir radyo yayını yapılmaz.</p></header>
    <div class="sim-adim"><b><i>1</i>Ne kadar kaydırılsın?</b>
      <div class="secimler" id="simKm">${[10, 25, 50, 100].map(k => `<button type="button" data-km="${k}">${k} km</button>`).join("")}</div>
      <input type="range" class="kaydirici" id="simKmAralik" min="5" max="150" step="5" aria-label="Kaydırma mesafesi">
    </div>
    <div class="sim-adim"><b><i>2</i>Hangi yöne?</b>
      <div class="secimler" id="simYonMod">
        <button type="button" data-y="uzaga">Uzağa</button><button type="button" data-y="yakina">Yakına</button>
        <button type="button" data-y="yana">Yana</button><button type="button" data-y="serbest">Serbest</button></div>
      <div class="yon-alan">
        <svg class="pusula" id="pusula" viewBox="0 0 128 128" aria-label="Yön seçici">
          <circle class="daire" cx="64" cy="64" r="58"/>
          <text x="64" y="14">K</text><text x="114" y="64">D</text><text x="64" y="115">G</text><text x="14" y="64">B</text>
          <circle class="ist" id="pusulaIst" r="5"/>
          <line class="ibre" id="pusulaIbre" x1="64" y1="64" x2="64" y2="20"/>
          <circle class="ibre-uc" id="pusulaUc" r="5"/>
          <circle cx="64" cy="64" r="4" fill="var(--yazi-2)"/>
        </svg>
        <div class="yon-aciklama" id="yonAciklama"></div>
      </div>
    </div>
    <div class="sim-adim"><b><i>3</i>Nasıl?</b>
      <div class="secimler" id="simRampa">
        <button type="button" data-r="0">Anında sıçrasın<small>tek adımda</small></button>
        <button type="button" data-r="30">Yavaşça kaysın<small>30 sn, fark ettirmeden</small></button></div>
    </div>
    <div class="onizleme" id="simOnizleme"></div>
    <div class="btn-satir"><button class="btn" id="simVazgec">Vazgeç</button>
      <button class="btn alarm" id="simBaslat"><svg><use href="#i-sahte"/></svg>Simülasyonu başlat</button></div>
  </div>`;
  $("#simKm").onclick = e => { const b = e.target.closest("button"); if (b) { S.sim.km = +b.dataset.km; simFormGuncelle(); } };
  $("#simKmAralik").oninput = e => { S.sim.km = +e.target.value; simFormGuncelle(); };
  $("#simYonMod").onclick = e => { const b = e.target.closest("button"); if (b) { S.sim.yonMod = b.dataset.y; simFormGuncelle(); } };
  $("#simRampa").onclick = e => { const b = e.target.closest("button"); if (b) { S.sim.rampa = +b.dataset.r; simFormGuncelle(); } };
  $("#simVazgec").onclick = () => simKapat(true);
  $("#simBaslat").onclick = simBaslat;
  pusulaSurukle($("#pusula"));
  simFormGuncelle();
}

function pusulaSurukle(svg) {
  const aci = e => {
    const r = svg.getBoundingClientRect();
    const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    S.sim.serbestYon = Math.round(((Math.atan2(x, -y) / RAD) + 360) % 360 / 5) * 5;
    S.sim.yonMod = "serbest";
    simFormGuncelle();
  };
  svg.addEventListener("pointerdown", e => { svg.setPointerCapture(e.pointerId); aci(e); });
  svg.addEventListener("pointermove", e => { if (e.buttons) aci(e); });
}

function simFormGuncelle() {
  const u = S.ucaklar.get(S.sim.id);
  if (!u || !$("#simKm")) return;
  for (const b of $$("#simKm button")) b.setAttribute("aria-pressed", String(+b.dataset.km === S.sim.km));
  $("#simKmAralik").value = S.sim.km;
  for (const b of $$("#simYonMod button")) b.setAttribute("aria-pressed", String(b.dataset.y === S.sim.yonMod));
  for (const b of $$("#simRampa button")) b.setAttribute("aria-pressed", String(+b.dataset.r === S.sim.rampa));
  const yon = simYon(u), az = u.v.azimut ?? 0;
  const nokta = (a, r) => [64 + r * Math.sin(a * RAD), 64 - r * Math.cos(a * RAD)];
  const [ix, iy] = nokta(yon, 42), [sx, sy] = nokta((az + 180) % 360, 50);
  $("#pusulaIbre").setAttribute("x2", ix); $("#pusulaIbre").setAttribute("y2", iy);
  $("#pusulaUc").setAttribute("cx", ix); $("#pusulaUc").setAttribute("cy", iy);
  $("#pusulaIst").setAttribute("cx", sx); $("#pusulaIst").setAttribute("cy", sy);
  $("#yonAciklama").innerHTML = {
    uzaga: "<b>Uzağa:</b> uçak, istasyondan daha uzakta olduğunu söyler. Model daha zayıf sinyal bekler ama sinyal güçlü gelir.",
    yakina: "<b>Yakına:</b> uçak, daha yakında olduğunu söyler. Model daha güçlü sinyal bekler ama sinyal zayıf gelir.",
    yana: "<b>Yana:</b> istasyona uzaklık pek değişmez, beklenen sinyal de az değişir. Yakalaması en zor durum budur.",
    serbest: `<b>Serbest:</b> pusulayı sürükleyin. Şu an ${yonAdi(yon)} (${sayi(yon, 0)}°).`,
  }[S.sim.yonMod] + '<br><span style="color:var(--vurgu)">●</span> istasyonun yönü';
  const ist = S.durum.istasyon;
  const [hl, hn] = kaydir(u.v.enlem, u.v.boylam, S.sim.km, yon);
  const [d2] = mesafeAz(ist.enlem, ist.boylam, hl, hn);
  $("#simOnizleme").innerHTML = `Bildirilen uzaklık <b>${sayi(u.v.mesafe_km, 0)} km → ${sayi(d2, 0)} km</b> olacak. ` +
    (S.sim.rampa ? "Konum 30 saniye boyunca yavaşça kayacak." : "Konum tek adımda sıçrayacak.") +
    ` Model en az ${S.model ? S.model.min_satir : 6} yeni ölçüm topladıktan sonra karar verir.`;
}

async function simBaslat() {
  const u = S.ucaklar.get(S.sim.id);
  if (!u) return;
  try {
    for (const d of S.ucaklar.values()) if (d.v.sahte && d.id !== u.id) await api("/api/sahte/kaldir", { id: d.id });
    await api("/api/sahte", { id: u.id, km: S.sim.km, yon: simYon(u), rampa_s: S.sim.rampa });
    u.gecmis = [];
    S.sim.calisiyor = true;
    S.sim.baslatT = performance.now();
    simOnizlemeSil();
    bildir("Simülasyon başladı. Sahte konum yalnızca yazılımda üretiliyor.");
  } catch (e) { bildir(e.message, "hata"); }
}
async function simBitir() {
  try { await api("/api/sahte/kaldir", { id: S.sim.id }); } catch (e) { bildir(e.message, "hata"); }
  const u = S.ucaklar.get(S.sim.id);
  if (u) u.gecmis = [];
  simKapat(false);
}
function simKapat(ciz) {
  Object.assign(S.sim, { acik: false, calisiyor: false });
  simOnizlemeSil();
  const a = $("#simAlan");
  if (a) a.innerHTML = "";
  $("#hikaye").hidden = true;
}
function simOnizlemeSil() {
  if (K.onizleme) { K.onizleme.forEach(x => x.remove()); K.onizleme = null; }
}
$("#hikayeKapat").addEventListener("click", simBitir);

// harita üzerindeki simülasyon çizimleri (her karede)
function simHaritaKare(t) {
  for (const u of S.ucaklar.values()) {
    const v = u.v;
    if (v.gercek && harita) {
      const b = u.taban, dt = Math.min((t - b.t) / 1000, 3);
      const gercek = (b.hiz > 30 && b.yon != null) ? kaydir(v.gercek[0], v.gercek[1], b.hiz * 1.852 * dt / 3600, b.yon) : v.gercek;
      if (!u.hayalet) {
        u.hayalet = L.marker(gercek, { interactive: false, keyboard: false, zIndexOffset: 400, icon: L.divIcon({
          className: "hayalet-ikon", iconSize: [34, 34], iconAnchor: [17, 17],
          html: `<div class="ucak hayalet">${UCAK_SVG}<span class="etiket">Gerçek konum</span></div>` }) }).addTo(K.sim);
        u.bag = L.polyline([gercek, u.goster], { color: RENK.alarm, weight: 2.5, opacity: .9, className: "kayma-cizgi", interactive: false }).addTo(K.sim);
        u.bagEtiket = L.marker(gercek, { interactive: false, keyboard: false, zIndexOffset: 700,
          icon: L.divIcon({ className: "metin-ikon", iconSize: [0, 0], html: '<span class="kayma-etiket"></span>' }) }).addTo(K.sim);
      }
      const govde = u.hayalet.getElement() && u.hayalet.getElement().querySelector(".govde");
      if (govde) govde.style.transform = `rotate(${u.aci}deg)`;
      u.hayalet.setLatLng(gercek);
      u.bag.setLatLngs([gercek, u.goster]);
      u.bagEtiket.setLatLng([(gercek[0] + u.goster[0]) / 2, (gercek[1] + u.goster[1]) / 2]);
      const et = u.bagEtiket.getElement() && u.bagEtiket.getElement().querySelector(".kayma-etiket");
      if (et) et.textContent = `${sayi(v.kayma_km, 0)} km sahte kayma`;
    } else if (u.hayalet) {
      for (const k of ["hayalet", "bag", "bagEtiket"]) { u[k].remove(); u[k] = null; }
    }
  }
  // başlatmadan önce önizleme: hedef konum
  const u = S.sim.acik && !S.sim.calisiyor && S.ucaklar.get(S.sim.id);
  if (u && harita && $("#simKm")) {
    const hedef = kaydir(u.goster[0], u.goster[1], S.sim.km, simYon(u));
    if (!K.onizleme) {
      K.onizleme = [
        L.polyline([u.goster, hedef], { color: RENK.alarm, weight: 2, opacity: .7, dashArray: "4 7", interactive: false }).addTo(K.sim),
        L.marker(hedef, { interactive: false, keyboard: false, icon: L.divIcon({ className: "hayalet-ikon", iconSize: [34, 34], iconAnchor: [17, 17],
          html: `<div class="ucak hedef">${UCAK_SVG}<span class="etiket">Bildirilecek konum</span></div>` }) }).addTo(K.sim),
      ];
    }
    K.onizleme[0].setLatLngs([u.goster, hedef]);
    K.onizleme[1].setLatLng(hedef);
    const govde = K.onizleme[1].getElement() && K.onizleme[1].getElement().querySelector(".govde");
    if (govde) govde.style.transform = `rotate(${u.aci}deg)`;
  } else simOnizlemeSil();
}

// haritanın altındaki hikâye şeridi
function hikayeGuncelle() {
  const u = [...S.ucaklar.values()].find(x => x.v.sahte);
  const kutu = $("#hikaye");
  if (!u) {
    kutu.hidden = true;
    // başlatma isteği sunucuya yeni ulaştıysa bir sonraki güncellemeyi bekle
    if (S.sim.calisiyor && performance.now() - (S.sim.baslatT || 0) > 3000) simKapat(false);
    return;
  }
  if (S.sim.id !== u.id || !S.sim.acik) {
    Object.assign(S.sim, { acik: true, calisiyor: true, id: u.id });
    if (S.secili !== u.id) seciliYap(u.id); else simCiz();
  } else if (S.secili === u.id && !$("#simSaat")) simCiz();
  kutu.hidden = false;
  const v = u.v, sh = v.sahte, m = S.model || { esik: 3, min_satir: 6, pencere_s: 60 };
  if ($("#simSaat")) $("#simSaat").textContent = sure(sh.gecen_s);
  const kaydi = v.kayma_km >= sh.km * 0.98;
  const adim = (n, durum, metin) => {
    const el = $(`.h-adim[data-a="${n}"]`, kutu);
    el.className = `h-adim ${durum}`;
    $(`#h${n}`).textContent = metin;
  };
  adim(1, kaydi ? "tamam" : "aktif", kaydi
    ? `Uçak, gerçek yerinin ${sayi(sh.km, 0)} km ${yonAdi(sh.yon)}sunda olduğunu bildiriyor.`
    : `Konum kaydırılıyor: ${sayi(v.kayma_km, 0)} / ${sayi(sh.km, 0)} km`);
  const ornekVar = u.gecmis.length > 0 && v.beklenen != null;
  adim(2, ornekVar ? "tamam" : "aktif", ornekVar
    ? `Bu konumdan ${sayi(v.beklenen, 1)} dBFS bekleniyor; antende ${sayi(v.rssi, 1)} dBFS ölçülüyor.`
    : "Bildirilen konum için ilk ölçüm bekleniyor…");
  const tam = Math.round(m.pencere_s / 5);
  $("#h3bar").style.width = `${Math.min(100, (v.n || 0) / tam * 100)}%`;
  adim(3, v.z != null ? "tamam" : ornekVar ? "aktif" : "", v.z != null
    ? `1 dakikalık ortalama fark ${isaretli(v.fark, 1)} dB (${v.n} ölçüm)`
    : `${v.n || 0}/${m.min_satir} ölçüm toplandı; karar için ${m.min_satir} gerekiyor`);
  if (v.durum === "supheli")
    adim(4, "alarm", `ŞÜPHELİ: ${v.yakalama_s != null ? `${sayi(v.yakalama_s, 0)} sn'de yakalandı` : "yakalandı"} (|z| = ${sayi(Math.abs(v.z), 1)}). Formül: |z| = ${sayi(Math.abs(v.z_b), 1)}`);
  else if (v.z != null)
    adim(4, "aktif", `Henüz eşik aşılmadı: |z| = ${sayi(Math.abs(v.z), 2)} / ${sayi(m.esik, 2)}`);
  else adim(4, "", "Kanıt yeterli olunca karar verilir.");
  hikayeGrafik(u);
}

function hikayeGrafik(u) {
  const c = $("#hikayeGrafik");
  if (!c || !c.offsetWidth) return;
  const { g, w, h } = tuval(c);
  const m = S.model || { esik: 3 };
  const bas = simdiSunucu() - (u.v.sahte ? u.v.sahte.gecen_s : 0);
  const G = u.gecmis.filter(x => x[0] >= bas - 1 && x[4] != null);
  const toplam = Math.max(90, simdiSunucu() - bas + 5);
  const enb = Math.max(m.esik * 1.8, ...G.map(x => Math.abs(x[4])), ...G.map(x => Math.abs(x[5] || 0))) * 1.1;
  const sol = 22, alt = 14, ch = h - alt - 4, cw = w - sol - 4;
  const X = t => sol + (t - bas) / toplam * cw, Y = z => 4 + ch * (1 - Math.min(z, enb) / enb);
  g.font = YAZI; g.fillStyle = RENK.soluk; g.textAlign = "right";
  g.fillText("|z|", sol - 4, 12);
  g.textAlign = "center";
  for (let s = 0; s <= toplam; s += 30) g.fillText(`${s} sn`, Math.min(w - 16, X(bas + s)), h - 2);
  g.fillStyle = alfa(RENK.alarm, .08); g.fillRect(sol, 4, cw, Y(m.esik) - 4);
  g.strokeStyle = RENK.dikkat; g.setLineDash([4, 4]); g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(sol, Y(m.esik)); g.lineTo(w - 4, Y(m.esik)); g.stroke(); g.setLineDash([]);
  const cizgi = (i, renk, kalin) => {
    g.strokeStyle = renk; g.lineWidth = kalin; g.beginPath();
    G.forEach((x, k) => (k ? g.lineTo(X(x[0]), Y(Math.abs(x[i] || 0))) : g.moveTo(X(x[0]), Y(Math.abs(x[i] || 0))))); g.stroke();
  };
  if (!G.length) { g.fillStyle = RENK.soluk; g.fillText("Skor için ölçüm bekleniyor…", sol + cw / 2, ch / 2 + 4); return; }
  cizgi(5, RENK.soluk, 1.5); cizgi(4, RENK.alarm, 2.5);
  const s = G[G.length - 1];
  g.fillStyle = RENK.alarm; g.beginPath(); g.arc(X(s[0]), Y(Math.abs(s[4])), 4, 0, 7); g.fill();
}

// ================================================================ animasyon döngüsü
let sonKare = 0;
function kare(t) {
  requestAnimationFrame(kare);
  if (t - sonKare < 33) return;
  sonKare = t;
  if (S.mod.mod === "ucak" && harita) {
    for (const u of S.ucaklar.values()) {
      const b = u.taban;
      if (!b || !u.marker) continue;
      const dt = Math.min((t - b.t) / 1000, 3);
      let [lat, lon] = (b.hiz > 30 && b.yon != null) ? kaydir(b.lat, b.lon, b.hiz * 1.852 * dt / 3600, b.yon) : [b.lat, b.lon];
      const k = Math.max(0, 1 - (t - b.t) / u.gecisMs), e = k * k * (3 - 2 * k);
      lat += u.ofset[0] * e; lon += u.ofset[1] * e;
      u.goster = [lat, lon];
      u.marker.setLatLng(u.goster);
    }
    simHaritaKare(t);
  } else if (S.mod.mod === "cihaz433") {
    if (S.zarf.kirli) osiloCiz();
    if (S.pAnim) patlamaAnim(t);
  }
}

// ================================================================ 433 MHz
function zarfIsle(m) {
  const z = S.zarf, N = z.tampon.length;
  z.us = m.nokta_us; z.taban = m.taban; z.esik = m.esik; z.t = m.t;
  for (const v of m.db) { z.tampon[z.yaz] = v; z.yaz = (z.yaz + 1) % N; if (z.dolu < N) z.dolu++; }
  z.kirli = true;
  $("#osiloBilgi").textContent = `son ${sayi(N * z.us / 1e6, 0)} saniye · gürültü tabanı ${sayi(m.taban, 1)} dBFS`;
}

function osiloCiz() {
  const z = S.zarf;
  z.kirli = false;
  const c = $("#osiloCiz");
  if (!c.offsetWidth) return;
  const { g, w, h } = tuval(c);
  const N = z.tampon.length, toplamS = N * z.us / 1e6;
  const sol = 46, sag = 8, ust = 8, alt = 20, cw = w - sol - sag, ch = h - ust - alt;
  const taban = z.taban ?? -40, enAlt = Math.min(-30, Math.floor(taban - 8)), enUst = 0;
  const Y = db => ust + ch * (enUst - Math.max(enAlt, Math.min(enUst, db))) / (enUst - enAlt);
  g.font = YAZI; g.textAlign = "right"; g.lineWidth = 1;
  for (let db = 0; db >= enAlt; db -= 10) {
    g.strokeStyle = RENK.izgara; g.beginPath(); g.moveTo(sol, Y(db)); g.lineTo(w - sag, Y(db)); g.stroke();
    g.fillStyle = RENK.soluk; g.fillText(`${sayi(db, 0)}`, sol - 6, Y(db) + 4);
  }
  g.save(); g.translate(11, ust + ch / 2); g.rotate(-Math.PI / 2); g.textAlign = "center"; g.fillText("dBFS", 0, 0); g.restore();
  g.textAlign = "center";
  for (let s = 0; s <= toplamS; s++) {
    const x = sol + cw * (1 - s / toplamS);
    g.fillText(s ? `−${s} sn` : "şimdi", Math.min(w - 20, Math.max(sol + 10, x)), h - 4);
  }
  // patlama işaretleri
  const simdiY = performance.now();
  z.isaret = z.isaret.filter(i => simdiY - i.yerel < 8000);
  for (const i of z.isaret) {
    const bitis = z.t - (i.t - 0.03), x2 = sol + cw * (1 - bitis / toplamS), gen = Math.max(4, cw * (i.sure / 1000) / toplamS);
    const a = Math.max(0, 1 - (simdiY - i.yerel) / 8000);
    g.fillStyle = alfa(RENK.vurgu, .18 * a + .04); g.fillRect(x2 - gen - 3, ust, gen + 6, ch);
  }
  // veri: piksel başına en büyük değer
  const n = z.dolu, ilk = (z.yaz - n + N) % N, px = Math.max(2, Math.floor(cw));
  const nokta = [];
  for (let i = 0; i < px; i++) {
    const a = Math.floor(i * N / px), b = Math.floor((i + 1) * N / px);
    let m = -Infinity;
    for (let k = a; k < b; k++) { const j = k - (N - n); if (j >= 0) { const v = z.tampon[(ilk + j) % N]; if (v > m) m = v; } }
    if (m > -Infinity) nokta.push([sol + i * cw / px, Y(m)]);
  }
  if (nokta.length > 1) {
    const grad = g.createLinearGradient(0, ust, 0, ust + ch);
    grad.addColorStop(0, alfa(RENK.vurgu, .55)); grad.addColorStop(1, alfa(RENK.vurgu, .02));
    g.fillStyle = grad; g.beginPath(); g.moveTo(nokta[0][0], ust + ch);
    for (const [x, y] of nokta) g.lineTo(x, y);
    g.lineTo(nokta[nokta.length - 1][0], ust + ch); g.closePath(); g.fill();
    g.strokeStyle = RENK.vurgu; g.lineWidth = 1.4; g.beginPath();
    nokta.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
  }
  if (z.esik != null) {
    g.setLineDash([5, 5]); g.strokeStyle = RENK.dikkat; g.lineWidth = 1;
    g.beginPath(); g.moveTo(sol, Y(z.esik)); g.lineTo(w - sag, Y(z.esik)); g.stroke(); g.setLineDash([]);
    g.fillStyle = RENK.dikkat; g.textAlign = "left"; g.fillText("yakalama eşiği", sol + 6, Y(z.esik) - 5);
  }
}

function patlamaIsle(p) {
  S.patlamalar.unshift(p);
  if (S.patlamalar.length > 8) S.patlamalar.pop();
  S.zarf.isaret.push({ t: p.t, sure: p.sure_ms, yerel: performance.now() });
  const k = $("#osiloKart");
  k.classList.remove("flas"); void k.offsetWidth; k.classList.add("flas");
  kucuklerCiz();
  patlamaGoster(0, true);
}

function patlamaGoster(i, anim) {
  const p = S.patlamalar[i];
  if (!p) return;
  S.seciliPatlama = i;
  for (const [k, b] of $$("#patlamaGecmis button").entries()) b.setAttribute("aria-pressed", String(k === i));
  $("#patlamaZaman").textContent = new Date(p.t * 1000).toLocaleTimeString("tr-TR");
  $("#pSure").textContent = `${sayi(p.sure_ms, p.sure_ms < 10 ? 1 : 0)} ms`;
  $("#pTepe").textContent = `${sayi(p.tepe_dbfs, 1)} dBFS`;
  $("#pDarbe").textContent = sayi(p.darbe, 0);
  $("#pFrekans").textContent = p.frekans_mhz ? `${sayi(p.frekans_mhz, 3)} MHz` : "—";
  $("#pYorum").textContent = patlamaYorumu(p);
  S.pAnim = { p, bas: anim ? performance.now() : 0 };
  patlamaAnim(performance.now());
}

function patlamaYorumu(p) {
  const guc = p.tepe_dbfs - p.taban_dbfs;
  if (p.darbe >= 15 && guc > 22) return "Yakından gelen güçlü ve çok darbeli bir paket: büyük olasılıkla bir kumanda ya da araba anahtarı.";
  if (p.darbe >= 12) return "Uzaktan gelen düzenli bir paket: büyük olasılıkla bir hava istasyonu, kapı/pencere ya da lastik sensörü.";
  if (p.sure_ms > 300) return "Uzun süren bir yayın: sürekli gönderen bir cihaz ya da parazit olabilir.";
  return "Kısa bir sinyal parçası: uzak ya da zayıf bir verici, veya parazit.";
}

function patlamaCiz(c, p, ilerleme, kucuk) {
  const { g, w, h } = tuval(c);
  const sol = kucuk ? 0 : 46, alt = kucuk ? 0 : 18, ust = kucuk ? 3 : 8, cw = w - sol - (kucuk ? 0 : 8), ch = h - ust - alt;
  const enAlt = Math.floor(p.taban_dbfs - 6), enUst = Math.max(p.tepe_dbfs + 3, p.taban_dbfs + 25);
  const Y = db => ust + ch * (enUst - Math.max(enAlt, db)) / (enUst - enAlt);
  const n = p.zarf.length, toplamMs = n * p.nokta_us / 1000;
  if (!kucuk) {
    g.font = YAZI; g.textAlign = "right";
    for (let db = Math.ceil(enAlt / 10) * 10; db <= enUst; db += 10) {
      g.strokeStyle = RENK.izgara; g.beginPath(); g.moveTo(sol, Y(db)); g.lineTo(sol + cw, Y(db)); g.stroke();
      g.fillStyle = RENK.soluk; g.fillText(sayi(db, 0), sol - 6, Y(db) + 4);
    }
    g.textAlign = "center";
    const adim = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(a => toplamMs / a <= 8) || 1000;
    for (let ms = 0; ms <= toplamMs; ms += adim) g.fillText(`${ms} ms`, Math.min(w - 20, sol + cw * ms / toplamMs + (ms ? 0 : 12)), h - 3);
  }
  const son = Math.max(1, Math.floor(n * ilerleme));
  const grad = g.createLinearGradient(0, ust, 0, ust + ch);
  grad.addColorStop(0, alfa(RENK.vurgu, .6)); grad.addColorStop(1, alfa(RENK.vurgu, .03));
  g.fillStyle = grad; g.beginPath(); g.moveTo(sol, ust + ch);
  for (let i = 0; i < son; i++) g.lineTo(sol + cw * i / (n - 1 || 1), Y(p.zarf[i]));
  g.lineTo(sol + cw * (son - 1) / (n - 1 || 1), ust + ch); g.closePath(); g.fill();
  g.strokeStyle = RENK.vurgu; g.lineWidth = kucuk ? 1 : 1.5; g.beginPath();
  for (let i = 0; i < son; i++) { const x = sol + cw * i / (n - 1 || 1), y = Y(p.zarf[i]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
}

function patlamaAnim(t) {
  const a = S.pAnim;
  if (!a) return;
  const ilerleme = a.bas ? Math.min(1, (t - a.bas) / 750) : 1;
  const c = $("#patlamaCiz");
  if (c.offsetWidth) patlamaCiz(c, a.p, 1 - (1 - ilerleme) ** 3, false);
  if (ilerleme >= 1) S.pAnim = null;
}

function kucuklerCiz() {
  const k = $("#patlamaGecmis");
  k.innerHTML = S.patlamalar.slice(0, 6).map((p, i) => `<button type="button" data-i="${i}" aria-label="${i + 1}. önceki sinyal" aria-pressed="${i === S.seciliPatlama}"><canvas></canvas></button>`).join("");
  $$("canvas", k).forEach((c, i) => patlamaCiz(c, S.patlamalar[i], 1, true));
}
$("#patlamaGecmis").addEventListener("click", e => { const b = e.target.closest("button"); if (b) patlamaGoster(+b.dataset.i, true); });

const TUR = {
  termometre: ["i-termometre", "Sıcaklık sensörü"], hava: ["i-ruzgar", "Hava istasyonu"], lastik: ["i-lastik", "Lastik basınç sensörü"],
  enerji: ["i-simsek", "Enerji ölçer"], olcer: ["i-olcer", "Sensör"], kumanda: ["i-anahtar", "Kumanda / anahtar"],
};
function cihazHtml(c) {
  const [ikon, turAd] = TUR[c.tur] || TUR.olcer;
  const snr = c.snr ?? 0, cubuk = snr > 20 ? 4 : snr > 14 ? 3 : snr > 9 ? 2 : 1;
  const degerler = c.tur === "kumanda"
    ? '<div class="kod-gizli">Bir kumanda sinyali çözüldü. Kod gizlilik için gösterilmez.</div>'
    : `<div class="degerler">${c.degerler.slice(0, 4).map(d => `<div><span>${esc(d.ad)}</span><b class="sayi">${sayi(d.deger, Number.isInteger(d.deger) ? 0 : 1)}<small>${esc(d.birim)}</small></b></div>`).join("")}</div>`;
  return `<div class="cihaz-ust"><span class="cihaz-ikon"><svg><use href="#${ikon}"/></svg></span>
      <div><b title="${esc(c.model)}">${esc(c.model)}</b><small>#${esc(c.anahtar)}${c.kanal != null ? ` · kanal ${esc(c.kanal)}` : ""}</small></div>
      <span class="sinyal" title="Sinyal/gürültü ${sayi(c.snr, 1)} dB">${[4, 7, 10, 13].map((hh, i) => `<i style="height:${hh}px" class="${i < cubuk ? "dolu" : ""}"></i>`).join("")}</span></div>
    ${degerler}
    <div class="cihaz-alt"><span>${turAd} · ${c.sayi} paket${c.pil === false ? ' · <span class="pil-zayif">pil zayıf</span>' : ""}</span><span data-son="${c.son}">${kacOnce(c.son)}</span></div>`;
}
function cihazIsle(c, yeni) {
  if (!c) return;
  const izgara = $("#cihazIzgara");
  let el = izgara.querySelector(`[data-anahtar="${c.anahtar}"]`);
  if (!el) { el = document.createElement("div"); el.dataset.anahtar = c.anahtar; }
  el.className = `cihaz ${c.tur}`;
  el.innerHTML = cihazHtml(c);
  izgara.prepend(el);
  if (yeni) { void el.offsetWidth; el.classList.add("yeni"); }
  S.cihazlar.set(c.anahtar, c);
  $("#cihazSayi").textContent = `${S.cihazlar.size} cihaz`;
  cihazBosDurum();
}
function cihazBosDurum() {
  const izgara = $("#cihazIzgara");
  let bos = $(".bos", izgara);
  if (!S.cihazlar.size && !bos) izgara.innerHTML = '<div class="bos" style="grid-column:1/-1">Henüz çözülen cihaz yok.<br>Yakında bir hava istasyonu, sensör ya da kumanda yayın yaparsa birkaç dakika içinde burada görünür.</div>';
  else if (S.cihazlar.size && bos) bos.remove();
}
setInterval(() => {
  for (const el of $$("[data-son]")) el.textContent = kacOnce(+el.dataset.son);
  for (const el of $$(".cihaz[data-anahtar]")) {
    const c = S.cihazlar.get(el.dataset.anahtar);
    if (c) el.classList.toggle("eski", simdiSunucu() - c.son > 600);
  }
}, 2000);

// ================================================================ spektrum
let spSecenekDolu = false;
function spektrumSecenekleri(s) {
  if (spSecenekDolu || !s) return;
  spSecenekDolu = true;
  $("#spHiz").innerHTML = s.hizlar.map(v => `<option value="${v}">${sayi(v, v < 1 ? 2 : 3)} MHz</option>`).join("");
  $("#spKazanc").innerHTML = s.kazanclar.map(v => `<option value="${v}">${sayi(v, 1)}</option>`).join("");
  $("#spSure").innerHTML = s.sureler.map(v => `<option value="${v}">${v} µs</option>`).join("");
  if (S.mod.spektrum_ayar) spektrumFormDoldur(S.mod.spektrum_ayar, true);
}
function spektrumFormDoldur(a, zorla) {
  const form = $("#spektrumForm");
  if (!spSecenekDolu || (!zorla && S.sp.formDolu && form.contains(document.activeElement))) return;
  $("#spMerkez").value = a.merkez; $("#spHiz").value = a.hiz; $("#spKazanc").value = a.kazanc;
  $("#spSure").value = a.sure; $("#spTetik").checked = a.tetik;
  S.sp.formDolu = true;
  antenNot();
}
function spektrumFormOku() {
  return { merkez: parseFloat($("#spMerkez").value), hiz: parseFloat($("#spHiz").value), kazanc: parseFloat($("#spKazanc").value),
           sure: parseInt($("#spSure").value, 10), tetik: $("#spTetik").checked };
}
function antenNot() {
  const [a, n] = antenOnerisi(parseFloat($("#spMerkez").value) || 433.92);
  $("#spAnten").textContent = `Önerilen anten: ${a}. ${n}`;
}
$("#spMerkez").addEventListener("input", antenNot);
$("#spektrumForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    await api("/api/spektrum", spektrumFormOku());
    if (S.mod.mod === "spektrum") bildir("Alıcı yeni frekansa ayarlanıyor…");
  } catch (err) { bildir(err.message, "hata"); }
});
for (const b of $$(".hazirlar button")) b.addEventListener("click", () => { $("#spMerkez").value = b.dataset.f; antenNot(); $("#spektrumForm").requestSubmit(); });
$("#spDondur").addEventListener("change", e => { S.sp.dondur = e.target.checked; });
$("#spTepeTut").addEventListener("change", e => { S.sp.tepe = null; spektrumCiz(); });

function spektrumIsle(m) {
  if (S.mod.mod !== "spektrum" || $("#spDondur").checked) return;
  const sp = S.sp;
  const anahtar = `${m.ayar.merkez}|${m.ayar.hiz}`;
  if (sp.anahtar !== anahtar) { sp.anahtar = anahtar; sp.tepe = null; sp.olcek = null; selaleSifirla(); }
  sp.son = m;
  if ($("#spTepeTut").checked) sp.tepe = sp.tepe ? sp.tepe.map((v, i) => Math.max(v - 0.08, m.guc[i])) : m.guc.slice();
  let enb = -Infinity;
  for (const v of m.guc) if (v > enb) enb = v;
  const lo = m.taban - 6, hi = Math.max(lo + 25, enb + 4);
  sp.olcek = sp.olcek ? { lo: sp.olcek.lo * .9 + lo * .1, hi: Math.max(sp.olcek.hi * .97 + hi * .03, enb + 2) } : { lo, hi };
  const a = m.ayar;
  $("#spAralik").innerHTML = `<b>${sayi(a.merkez - a.hiz / 2, 3)} – ${sayi(a.merkez + a.hiz / 2, 3)} MHz</b> · merkez ${sayi(a.merkez, 3)} MHz`;
  $("#spGenlik").textContent = `tepe ${sayi(m.tepe, 3)} · ortalama ${sayi(m.ortalama, 3)}`;
  spektrumCiz(); selaleEkle(m.guc); zamanCiz(m);
}

function frekansAdimi(genislik) {
  return [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1].find(a => genislik / a <= 9) || 1;
}

function spektrumCiz() {
  const sp = S.sp, m = sp.son, c = $("#spektrumCiz");
  if (!m || !c.offsetWidth) return;
  const { g, w, h } = tuval(c);
  const a = m.ayar, f0 = a.merkez - a.hiz / 2, sol = 48, sag = 10, ust = 8, alt = 22, cw = w - sol - sag, ch = h - ust - alt;
  const { lo, hi } = sp.olcek;
  const Y = v => ust + ch * (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo), X = i => sol + cw * i / (m.guc.length - 1);
  g.font = YAZI; g.lineWidth = 1;
  g.textAlign = "right";
  for (let v = Math.ceil(lo / 10) * 10; v <= hi; v += 10) {
    g.strokeStyle = RENK.izgara; g.beginPath(); g.moveTo(sol, Y(v)); g.lineTo(w - sag, Y(v)); g.stroke();
    g.fillStyle = RENK.soluk; g.fillText(sayi(v, 0), sol - 6, Y(v) + 4);
  }
  g.save(); g.translate(11, ust + ch / 2); g.rotate(-Math.PI / 2); g.textAlign = "center"; g.fillText("dBFS", 0, 0); g.restore();
  const adim = frekansAdimi(a.hiz);
  g.textAlign = "center";
  for (let f = Math.ceil(f0 / adim) * adim; f <= f0 + a.hiz + 1e-9; f += adim) {
    const x = sol + cw * (f - f0) / a.hiz;
    g.strokeStyle = RENK.izgara; g.beginPath(); g.moveTo(x, ust); g.lineTo(x, ust + ch); g.stroke();
    g.fillStyle = RENK.soluk; g.fillText(sayi(f, adim < 0.1 ? 2 : adim < 1 ? 1 : 0), x, h - 5);
  }
  if (sp.tepe) {
    g.strokeStyle = alfa(RENK.dikkat, .75); g.lineWidth = 1; g.beginPath();
    sp.tepe.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke();
  }
  const grad = g.createLinearGradient(0, ust, 0, ust + ch);
  grad.addColorStop(0, alfa(RENK.vurgu, .45)); grad.addColorStop(1, alfa(RENK.vurgu, .02));
  g.fillStyle = grad; g.beginPath(); g.moveTo(X(0), ust + ch);
  m.guc.forEach((v, i) => g.lineTo(X(i), Y(v)));
  g.lineTo(X(m.guc.length - 1), ust + ch); g.closePath(); g.fill();
  g.strokeStyle = RENK.vurgu; g.lineWidth = 1.3; g.beginPath();
  m.guc.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke();
  if (sp.imlec != null && sp.imlec >= sol && sp.imlec <= w - sag) {
    const i = Math.round((sp.imlec - sol) / cw * (m.guc.length - 1));
    g.strokeStyle = RENK.bilgi; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(sp.imlec, ust); g.lineTo(sp.imlec, ust + ch); g.stroke(); g.setLineDash([]);
    g.fillStyle = RENK.bilgi; g.beginPath(); g.arc(X(i), Y(m.guc[i]), 3.5, 0, 7); g.fill();
    $("#spImlec").textContent = `${sayi(f0 + a.hiz * i / (m.guc.length - 1), 4)} MHz · ${sayi(m.guc[i], 1)} dBFS`;
  }
}
$("#spektrumCiz").addEventListener("mousemove", e => { S.sp.imlec = e.offsetX; spektrumCiz(); });
$("#spektrumCiz").addEventListener("mouseleave", () => { S.sp.imlec = null; $("#spImlec").textContent = "imleci grafiğin üzerine getirin"; spektrumCiz(); });

// şelale: iç çözünürlük sabit (kutu sayısı × 240 satır), CSS ile ölçeklenir
const RENK_HARITASI = (() => {
  const duraklar = [[0, [8, 12, 30]], [.25, [28, 40, 110]], [.5, [30, 120, 170]], [.7, [63, 208, 201]], [.86, [210, 236, 110]], [1, [255, 246, 200]]];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < duraklar.length - 2 && x > duraklar[k + 1][0]) k++;
    const [x0, c0] = duraklar[k], [x1, c1] = duraklar[k + 1], t = (x - x0) / (x1 - x0);
    for (let j = 0; j < 3; j++) lut[i * 3 + j] = c0[j] + (c1[j] - c0[j]) * t;
  }
  return lut;
})();
function selaleSifirla() {
  const c = $("#selaleCiz");
  const g = c.getContext("2d");
  g.fillStyle = "rgb(8,12,30)"; g.fillRect(0, 0, c.width, c.height);
}
function selaleEkle(guc) {
  const c = $("#selaleCiz");
  if (c.width !== guc.length || c.height !== 240) { c.width = guc.length; c.height = 240; selaleSifirla(); }
  const g = c.getContext("2d");
  g.drawImage(c, 0, 0, c.width, c.height - 1, 0, 1, c.width, c.height - 1);
  const satir = g.createImageData(c.width, 1), { lo, hi } = S.sp.olcek;
  for (let i = 0; i < guc.length; i++) {
    const k = Math.max(0, Math.min(255, Math.round((guc[i] - lo) / (hi - lo) * 255)));
    satir.data[i * 4] = RENK_HARITASI[k * 3]; satir.data[i * 4 + 1] = RENK_HARITASI[k * 3 + 1];
    satir.data[i * 4 + 2] = RENK_HARITASI[k * 3 + 2]; satir.data[i * 4 + 3] = 255;
  }
  g.putImageData(satir, 0, 0);
}

function zamanCiz(m) {
  const n = m.i.length, us = m.ayar.sure, sol = 42, alt = 18, ust = 6;
  const zamanEkseni = (g, w, h) => {
    g.font = YAZI; g.fillStyle = RENK.soluk; g.textAlign = "center";
    for (let k = 0; k <= 4; k++) g.fillText(`${sayi(us * k / 4, us < 100 ? 1 : 0)} µs`, Math.min(w - 22, Math.max(sol + 14, sol + (w - sol - 6) * k / 4)), h - 3);
  };
  const cizgi = (g, veri, X, Y, renk) => { g.strokeStyle = renk; g.lineWidth = 1.2; g.beginPath(); veri.forEach((v, k) => (k ? g.lineTo(X(k), Y(v)) : g.moveTo(X(k), Y(v)))); g.stroke(); };
  const genlik = m.i.map((v, k) => Math.hypot(v, m.q[k]));
  const olcek = Math.max(0.03, ...genlik) * 1.15;
  {
    const c = $("#iqCiz");
    if (c.offsetWidth) {
      const { g, w, h } = tuval(c), ch = h - alt - ust, orta = ust + ch / 2, cw = w - sol - 6;
      const X = k => sol + cw * k / (n - 1), Y = v => orta - v / olcek * (ch / 2);
      g.strokeStyle = RENK.izgara; g.font = YAZI; g.textAlign = "right"; g.fillStyle = RENK.soluk;
      for (const v of [olcek, 0, -olcek]) { g.beginPath(); g.moveTo(sol, Y(v)); g.lineTo(w - 6, Y(v)); g.stroke(); g.fillText(sayi(v, 2), sol - 5, Y(v) + 4); }
      zamanEkseni(g, w, h);
      cizgi(g, m.i, X, Y, RENK.bilgi); cizgi(g, m.q, X, Y, RENK.dikkat);
    }
  }
  {
    const c = $("#genlikCiz");
    if (c.offsetWidth) {
      const { g, w, h } = tuval(c), ch = h - alt - ust, cw = w - sol - 6;
      const X = k => sol + cw * k / (n - 1), Y = v => ust + ch - v / olcek * ch;
      g.strokeStyle = RENK.izgara; g.font = YAZI; g.textAlign = "right"; g.fillStyle = RENK.soluk;
      for (const v of [olcek, olcek / 2, 0]) { g.beginPath(); g.moveTo(sol, Y(v)); g.lineTo(w - 6, Y(v)); g.stroke(); g.fillText(sayi(v, 2), sol - 5, Y(v) + 4); }
      zamanEkseni(g, w, h);
      cizgi(g, genlik, X, Y, RENK.alarm);
    }
  }
}

// ================================================================ ayarlar
function cekmeceAc(ac) {
  const c = $("#ayarCekmece");
  c.classList.toggle("acik", ac);
  c.setAttribute("aria-hidden", String(!ac));
  if (ac && S.durum) {
    const i = S.durum.istasyon || {};
    $("#iEnlem").value = i.enlem ?? ""; $("#iBoylam").value = i.boylam ?? "";
    $("#iZemin").value = i.zemin_rakimi_m ?? ""; $("#iAnten").value = i.anten_yerden_yukseklik_m ?? "";
  }
  if (!ac) konumSecBitir();
}
$("#ayarBtn").addEventListener("click", () => cekmeceAc(!$("#ayarCekmece").classList.contains("acik")));
$("#ayarKapat").addEventListener("click", () => cekmeceAc(false));
document.addEventListener("click", e => { if (e.target.closest('[data-ac="ayar"]')) cekmeceAc(true); });
$("#haritadanSec").addEventListener("click", () => {
  if (S.mod.mod !== "ucak" || !harita) { bildir("Harita yalnızca Uçak modunda görünür.", "uyari"); return; }
  S.konumSec = true;
  document.body.classList.add("konum-sec-aktif");
  $("#konumSecIpucu").hidden = false;
});
function konumSecildi(ll) {
  $("#iEnlem").value = ll.lat.toFixed(6); $("#iBoylam").value = ll.lng.toFixed(6);
  konumSecBitir();
  bildir("Konum seçildi. Kaydetmek için Kaydet'e basın.");
}
function konumSecBitir() {
  S.konumSec = false;
  document.body.classList.remove("konum-sec-aktif");
  $("#konumSecIpucu").hidden = true;
}
$("#istasyonForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    await api("/api/istasyon", { enlem: +$("#iEnlem").value, boylam: +$("#iBoylam").value,
      zemin_rakimi_m: +$("#iZemin").value, anten_yerden_yukseklik_m: +$("#iAnten").value });
    bildir("İstasyon kaydedildi. Skorlar yeni konuma göre baştan hesaplanıyor.");
    cekmeceAc(false);
  } catch (err) { bildir(err.message, "hata"); }
});

function temaUygula(secim) {
  try { localStorage.setItem("rfg-tema", secim); } catch (e) { /* özel pencere */ }
  const koyu = secim === "koyu" || (secim === "sistem" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.tema = koyu ? "koyu" : "acik";
  for (const b of $$("#temaSec button")) b.setAttribute("aria-pressed", String(b.dataset.tema === secim));
  renkleriYenile(); karoKur(); istasyonCiz(false);
  for (const u of S.ucaklar.values()) ucakStil(u);
  if (S.secili) seciliGuncelle();
  S.zarf.kirli = true;
  if (S.patlamalar.length) { kucuklerCiz(); patlamaGoster(S.seciliPatlama, false); }
  spektrumCiz();
}
for (const b of $$("#temaSec button")) b.addEventListener("click", () => temaUygula(b.dataset.tema));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if ((localStorage.getItem("rfg-tema") || "sistem") === "sistem") temaUygula("sistem");
});
$("#gizliKonum").checked = S.gizli;
$("#gizliKonum").addEventListener("change", e => {
  S.gizli = e.target.checked;
  try { localStorage.setItem("rfg-gizli", S.gizli ? "1" : "0"); } catch (err) { /* */ }
  istasyonCiz(false);
});

// ================================================================ model penceresi
$("#modelBtn").addEventListener("click", () => {
  const m = S.model;
  if (m) {
    const auc = k => [m.auc_baseline && m.auc_baseline[k], m.auc_mlp && m.auc_mlp[k]];
    const satir = (ad, b, mm, d, iyiKucuk) => {
      const iyiM = iyiKucuk ? mm < b : mm > b;
      return `<tr><td>${ad}</td><td>${sayi(b, d)}</td><td class="${iyiM ? "iyi" : ""}">${sayi(mm, d)}</td></tr>`;
    };
    $("#modelTablo").innerHTML = `<tr><th>Test günleri (modelin hiç görmediği 3 gün)</th><th>Formül</th><th>Model</th></tr>` +
      satir("Ortalama tahmin hatası (RMSE, dB)", m.test_rmse_baseline_db, m.test_rmse_mlp_db, 2, true) +
      ["10km", "25km", "50km", "100km"].map(k => satir(`${k.replace("km", " km")} sahte kayma · AUC`, ...auc(k), 3, false)).join("");
    $("#mAkis4").textContent = `|z| > ${sayi(m.esik, 2)} → şüpheli`;
    $("#modelNot").innerHTML = `Pi'de çalışan model: <b>${esc(m.motor)}</b>, int8 dosyası ${sayi(m.int8_bayt / 1024, 1)} KB` +
      (m.cikarim_us != null ? `, uçak başına çıkarım ${sayi(m.cikarim_us / 1000, 3)} ms` : "") +
      `. int8'e çevirmenin doğruluk kaybı ${sayi(m.int8_rmse_kaybi_db, 3)} dB. AUC: 0,5 yazı-tura, 1,0 kusursuz ayırma demektir.`;
  }
  $("#modelDlg").showModal();
});
for (const b of $$("[data-kapat]")) b.addEventListener("click", () => $("#" + b.dataset.kapat).close());

document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (S.konumSec) konumSecBitir();
  else if ($("#ayarCekmece").classList.contains("acik")) cekmeceAc(false);
  else if (S.sim.acik && !S.sim.calisiyor) simKapat(false);
});

// ================================================================ başlat
renkleriYenile();
for (const b of $$("#temaSec button")) b.setAttribute("aria-pressed", String(b.dataset.tema === (localStorage.getItem("rfg-tema") || "sistem")));
haritaKur();
sekmeleriGuncelle();
cihazBosDurum();
requestAnimationFrame(kare);
baglan();
