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
  tekrarGoster(m.tekrar);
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
  if (mod !== "ucak") { ucaklariTemizle(); S.konumsuz = []; konumsuzCiz(); }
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
  const kayitAcik = !S.durum || S.durum.kaydedici !== false;     // bilinmiyorsa açık say
  const donusDk = Math.round((S.durum ? S.durum.otomatik_donus_s : 180) / 60);
  $("#onayUyari").hidden = !ucaktan;
  $("#onayUyariMetin").textContent = kayitAcik
    ? `Bu modda uçak verisi toplanmaz: Pi, readsb servisini durdurur. Arayüzü kapatırsanız Pi ${donusDk} dakika sonra kendiliğinden uçak moduna döner.`
    : `Bu modda uçak takibi durur (readsb kapanır, tar1090 da boş kalır). Arayüzü kapatırsanız Pi ${donusDk} dakika sonra kendiliğinden uçak moduna döner.`;
  const [anten, not, kol] = hedef === "spektrum" ? antenOnerisi(parseFloat($("#spMerkez").value) || 433.92) : ANTEN[hedef];
  $("#onayAnten").textContent = anten;
  $("#onayAntenNot").textContent = not;
  $("#antenSol").setAttribute("d", `M33 26 ${33 - kol} ${26 - kol * .8}`);
  $("#antenSag").setAttribute("d", `M33 26 ${33 + kol} ${26 - kol * .8}`);
  const kutuGerek = hedef === "ucak" && kayitAcik;          // veri toplanırken anten ayarı şart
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
  harita.on("zoomend", etiketGorunurlugu);
  harita.on("click", e => {
    if (S.konumSec) { konumSecildi(e.latlng); return; }
    if (!S.sim.acik) seciliYap(null);
  });
}
// az uçak varken etiketler hep açık; kalabalıkta yalnızca yakınlaşınca
function etiketGorunurlugu() {
  if (harita) $("#harita").classList.toggle("etiketler-acik", S.ucaklar.size <= 25 || harita.getZoom() >= 9);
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
// --- uçak şekilleri (kuzeye bakar; viewBox 24×24) ve boyutları. Her tip ayrı bir siluet:
// gövde genişliği, kanat açısı, motor sayısı ve yeri, kuyruk biçimi farklıdır.
const SEKIL = {
  dar: { boyut: 30, ad: "Dar gövde jet", yol:                       // A320, B737: kanat altında 2 motor
    '<path d="M12 1.6c.7 0 1.1.8 1.1 1.8V18.8l-1.1 2.7-1.1-2.7V3.4c0-1 .4-1.8 1.1-1.8z"/>' +
    '<path d="M11 9.4 2 14v1.7l9-2.3zM13 9.4l9 4.6v1.7l-9-2.3z"/>' +
    '<ellipse cx="7" cy="12.5" rx=".85" ry="1.5"/><ellipse cx="17" cy="12.5" rx=".85" ry="1.5"/>' +
    '<path d="M11 18.1l-3.7 2.2v1.3l3.7-.9zM13 18.1l3.7 2.2v1.3l-3.7-.9z"/>' },
  genis: { boyut: 37, ad: "Geniş gövde jet", yol:                   // A330, B777, B787: kalın gövde, uzun kanat, 2 iri motor
    '<path d="M12 .9c1 0 1.7 1.1 1.7 2.5V18.6L12 22l-1.7-3.4V3.4C10.3 2 11 .9 12 .9z"/>' +
    '<path d="M10.5 8.8.8 14.6v1.9l9.7-2.7zM13.5 8.8l9.7 5.8v1.9l-9.7-2.7z"/>' +
    '<ellipse cx="6" cy="13.4" rx="1.2" ry="2"/><ellipse cx="18" cy="13.4" rx="1.2" ry="2"/>' +
    '<path d="M10.5 18l-4.4 2.5v1.5l4.4-1.1zM13.5 18l4.4 2.5v1.5l-4.4-1.1z"/>' },
  dortlu: { boyut: 41, ad: "Dört motorlu jet", yol:                  // A380, B747: 4 motor
    '<path d="M12 .8c1.1 0 1.8 1.2 1.8 2.6V18.6L12 22.2l-1.8-3.6V3.4C10.2 2 10.9.8 12 .8z"/>' +
    '<path d="M10.4 8.6.6 14.8v1.9l9.8-2.8zM13.6 8.6l9.8 6.2v1.9l-9.8-2.8z"/>' +
    '<ellipse cx="4.3" cy="14.6" rx=".95" ry="1.7"/><ellipse cx="7.7" cy="12.5" rx=".95" ry="1.7"/>' +
    '<ellipse cx="16.3" cy="12.5" rx=".95" ry="1.7"/><ellipse cx="19.7" cy="14.6" rx=".95" ry="1.7"/>' +
    '<path d="M10.4 18l-4.6 2.6v1.5l4.6-1.1zM13.6 18l4.6 2.6v1.5l-4.6-1.1z"/>' },
  arkamotor: { boyut: 26, ad: "Arka motorlu jet", yol:               // CRJ, iş jetleri, MD-80: motorlar kuyrukta, T kuyruk
    '<path d="M12 1.8c.6 0 1 .8 1 1.7V19.5l-1 2-1-2V3.5c0-.9.4-1.7 1-1.7z"/>' +
    '<path d="M11.1 8.6 3.6 13v1.5l7.5-1.9zM12.9 8.6l7.5 4.4v1.5l-7.5-1.9z"/>' +
    '<ellipse cx="9.7" cy="16.4" rx="1" ry="1.9"/><ellipse cx="14.3" cy="16.4" rx="1" ry="1.9"/>' +
    '<path d="M7.6 19.8h8.8v1.5H7.6z"/>' },
  turboprop: { boyut: 29, ad: "Turboprop", yol:                      // ATR, Dash 8: düz kanat, 2 pervane, T kuyruk
    '<path d="M12 2c.6 0 1 .7 1 1.6V19.6l-1 1.6-1-1.6V3.6c0-.9.4-1.6 1-1.6z"/>' +
    '<path d="M1.2 7.4h21.6v1.9H1.2z"/>' +
    '<path d="M6.5 5.6h1.7v5.4H6.5zM15.8 5.6h1.7v5.4h-1.7z"/>' +
    '<path class="cizgi" d="M4.9 5.3h4.9M14.2 5.3h4.9"/>' +
    '<path d="M8.2 19.4h7.6v1.5H8.2z"/>' },
  pervane: { yol: '<path d="M11 4.6c0-1 .4-1.6 1-1.6s1 .6 1 1.6V7h8.5v2.4l-8.5.9V17l3 1.3V20H8v-1.7l3-1.3v-6.7l-8.5-.9V7H11z"/><path class="cizgi" d="M8.2 2.4h7.6"/>', boyut: 23, ad: "Hafif pervaneli" },
  savas: { yol: '<path d="M12 1.5l1.6 6.5 7.4 8v2.2l-7.5-2.4-.6 3.8 2.6 1.6V23h-7v-1.8l2.6-1.6-.6-3.8L3 18.2V16l7.4-8z"/>', boyut: 29, ad: "Yüksek performans" },
  helikopter: { yol: '<ellipse cx="12" cy="10.5" rx="3.6" ry="5"/><path d="M11.2 15h1.6v6.3h-1.6z"/><path d="M8.6 20.8h6.8v1.6H8.6z"/><path class="cizgi" d="M3.6 3.6l16.8 13.8M20.4 3.6 3.6 17.4"/>', boyut: 30, ad: "Helikopter" },
  planor: { yol: '<path d="M11.3 4.2c0-.7.3-1.2.7-1.2s.7.5.7 1.2V17l2.4 1.2V20H8.9v-1.8l2.4-1.2z"/><path d="M.8 8.3h22.4v1.6H.8z"/>', boyut: 31, ad: "Planör" },
  balon: { yol: '<circle cx="12" cy="9.5" r="7"/><path d="M10 18.6h4v3.6h-4z"/><path class="cizgi" d="M7.2 14.6l3 4M16.8 14.6l-3 4"/>', boyut: 27, ad: "Balon", donmez: true },
  iha: { yol: '<path class="cizgi" d="M6 6l12 12M18 6 6 18"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><rect x="9.4" y="9.4" width="5.2" height="5.2" rx="1"/>', boyut: 26, ad: "İHA" },
  arac: { yol: '<rect x="7" y="4" width="10" height="16" rx="2.5"/>', boyut: 19, ad: "Yer aracı" },
};
// Önce uçak modeli (tar1090 veritabanındaki ICAO tip kodu), yoksa ADS-B kategorisi.
const TIP_SEKIL = [
  [/^(EC|AS3|AS5|H1[2-7]|R22|R44|R66|B06|B407|B429|S76|S92|A109|A119|A139|A169|AW1|MI8|UH6|BK17|H60|EH10|NH90)/, "helikopter"],
  [/^(A38|A34|B74|A124|AN22|IL76|C17|C5M|K35R|E3TF|B52|A225)/, "dortlu"],
  [/^(A30|A310|A33|A35|B76|B77|B78|IL96|A400|MD11|DC10|L101|KC10|A3ST|BLCF|A339|A359)/, "genis"],
  [/^(CRJ|E135|E145|E35L|F100|F70|MD8|MD9|DC9|B712|B72|C25|C5[0-9]|C68A|C700|C750|C650|CL30|CL35|CL60|GLF|GLEX|GL5T|GL7T|F2TH|F900|FA[0-9X]|LJ|E55P|E545|E550|PC24|H25|HDJT|BE40|PRM1|G150|G280|ASTR|GALX|SBR|J328)/, "arkamotor"],
  [/^(AT4|AT7|DH8|SF34|JS41|JS31|D328|B190|SW4|E120|F50|F27|AN24|AN26|AN32|L410|C212|CN35|C295|DHC6|BE20|BE30|B350|C441|P180|Q400)/, "turboprop"],
  [/^(F16|F15|F18|F22|F35|EUFI|TOR|M200|RFAL|HAWK|T38|A10|SU[0-9]|MG29|JAS|F5|T6|PC21|HURJ|F4)/, "savas"],
  [/^(C1[0-9]{2}|C2[0-9]{2}|P28|PA[0-9]|SR2|DA[0-9]|PC12|PC6|TBM|C208|M20|BE[0-9]{2}|AA5|DV20|DR40|TB[0-9]|ULAC)/, "pervane"],
  [/^(GLID|DG[0-9]|ASK|LS[0-9]|DUOD|ARCP)/, "planor"],
];
function sekilSec(v) {
  const k = v.kategori || "", t = String((v.detay && v.detay.t) || "").toUpperCase();
  if (t) for (const [ifade, sekil] of TIP_SEKIL) if (ifade.test(t)) return sekil;
  if (t) return "dar";                         // bilinen ama listede olmayan yolcu jetleri (A320, B737, E190 ...)
  if (k === "A7") return "helikopter";
  return { A1: "pervane", B4: "pervane", A2: "arkamotor", A3: "dar", A4: "dar", A5: "genis", A6: "savas",
           B1: "planor", B2: "balon", B6: "iha", C1: "arac", C2: "arac", C3: "arac" }[k] || "dar";
}
const sekilSvg = (ad, sinif = "govde") => `<svg class="${sinif}" viewBox="0 0 24 24">${SEKIL[ad].yol}</svg>`;

// --- her uçağa ayırt edici, canlı bir renk (kimlikten türetilir: her ekranda aynı)
// Kırmızı tonu yok: kırmızı yalnızca "şüpheli" demektir.
const PALET = {
  koyu: ["#FFD43B", "#4DABF7", "#69DB7C", "#DA77F2", "#FFA94D", "#22B8CF", "#F783AC", "#A9E34B", "#9775FA", "#F8F9FA", "#FCC419", "#38D9A9"],
  acik: ["#E67700", "#1864AB", "#2B8A3E", "#9C36B5", "#D9480F", "#0B7285", "#C2255C", "#5C940D", "#5F3DC4", "#212529", "#A0730A", "#087F5B"],
};
const renkKullanim = new Map();
function renkAta(id) {
  let h = 2166136261;
  for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const n = PALET.koyu.length;
  for (let k = 0; k < n; k++) {               // ekrandaki diğer uçaklarla çakışmasın
    const no = (h + k) % n;
    if (!renkKullanim.get(no)) { renkKullanim.set(no, 1); return no; }
  }
  const no = h % n;
  renkKullanim.set(no, (renkKullanim.get(no) || 0) + 1);
  return no;
}
function renkBirak(no) { const c = renkKullanim.get(no) || 0; if (c <= 1) renkKullanim.delete(no); else renkKullanim.set(no, c - 1); }
const ucakRengi = u => (PALET[document.documentElement.dataset.tema] || PALET.koyu)[u.renkNo];

// --- kimlik bilgileri: çağrı adından havayolu, ICAO adresinden kayıt ülkesi
const HAVAYOLU = {
  THY: "Türk Hava Yolları", PGT: "Pegasus", SXS: "SunExpress", TKJ: "AJet", CAI: "Corendon Airlines", FHY: "Freebird Airlines",
  MNB: "MNG Airlines", DLH: "Lufthansa", OCN: "Discover Airlines", EWG: "Eurowings", CFG: "Condor", BAW: "British Airways",
  AFR: "Air France", KLM: "KLM", AEE: "Aegean Airlines", RYR: "Ryanair", EZY: "easyJet", WZZ: "Wizz Air", UAE: "Emirates",
  QTR: "Qatar Airways", ETD: "Etihad", FDB: "flydubai", ELY: "El Al", AUA: "Austrian", SWR: "Swiss", LOT: "LOT", AFL: "Aeroflot",
  SVA: "Saudia", MSR: "EgyptAir", RJA: "Royal Jordanian", AHY: "Azerbaijan Airlines", KZR: "Air Astana", IBE: "Iberia",
  TAP: "TAP Air Portugal", SAS: "SAS", FIN: "Finnair", BEL: "Brussels Airlines", ITY: "ITA Airways", TUI: "TUI fly",
  TOM: "TUI Airways", CTN: "Croatia Airlines", ROT: "TAROM", MEA: "Middle East Airlines", IRA: "Iran Air", VLG: "Vueling",
};
const havayolu = c => (c && /^[A-Z]{3}\d/.test(c) ? HAVAYOLU[c.slice(0, 3)] : null) || null;
const ULKE = [
  [0x4B8000, 0x4BFFFF, "Türkiye"], [0x3C0000, 0x3FFFFF, "Almanya"], [0x400000, 0x43FFFF, "Birleşik Krallık"],
  [0x380000, 0x3BFFFF, "Fransa"], [0x300000, 0x33FFFF, "İtalya"], [0x340000, 0x37FFFF, "İspanya"],
  [0x480000, 0x487FFF, "Hollanda"], [0x468000, 0x46FFFF, "Yunanistan"], [0x4B0000, 0x4B7FFF, "İsviçre"],
  [0x440000, 0x447FFF, "Avusturya"], [0x448000, 0x44FFFF, "Belçika"], [0x488000, 0x48FFFF, "Polonya"],
  [0x450000, 0x457FFF, "Bulgaristan"], [0x4A0000, 0x4A7FFF, "Romanya"], [0x470000, 0x477FFF, "Macaristan"],
  [0x498000, 0x49FFFF, "Çekya"], [0x4C0000, 0x4C7FFF, "Sırbistan"], [0x4C8000, 0x4C83FF, "Kıbrıs"],
  [0x4CA000, 0x4CAFFF, "İrlanda"], [0x490000, 0x497FFF, "Portekiz"], [0x458000, 0x45FFFF, "Danimarka"],
  [0x4A8000, 0x4AFFFF, "İsveç"], [0x478000, 0x47FFFF, "Norveç"], [0x460000, 0x467FFF, "Finlandiya"],
  [0x508000, 0x50FFFF, "Ukrayna"], [0x100000, 0x1FFFFF, "Rusya"], [0x600000, 0x6003FF, "Azerbaycan"],
  [0x514000, 0x5143FF, "Gürcistan"], [0x683000, 0x6833FF, "Kazakistan"], [0x06A000, 0x06AFFF, "Katar"],
  [0x896000, 0x896FFF, "BAE"], [0x710000, 0x717FFF, "Suudi Arabistan"], [0x738000, 0x73FFFF, "İsrail"],
  [0x010000, 0x017FFF, "Mısır"], [0x740000, 0x747FFF, "Ürdün"], [0x748000, 0x74FFFF, "Lübnan"],
  [0x730000, 0x737FFF, "İran"], [0x728000, 0x72FFFF, "Irak"], [0xA00000, 0xAFFFFF, "ABD"],
  [0xC00000, 0xC3FFFF, "Kanada"], [0x780000, 0x7BFFFF, "Çin"], [0x840000, 0x87FFFF, "Japonya"], [0x800000, 0x83FFFF, "Hindistan"],
];
function ulke(hex) {
  const n = parseInt(hex, 16);
  if (!Number.isFinite(n)) return null;
  const k = ULKE.find(([a, b]) => n >= a && n <= b);
  return k ? k[2] : null;
}
const ACIL_SQUAWK = { "7500": "Kaçırma (7500)", "7600": "Telsiz arızası (7600)", "7700": "Acil durum (7700)" };
const ucakAdi = v => v.cagri || (v.gizli ? "#" + String(v.id).slice(0, 6).toUpperCase() : String(v.id).toUpperCase());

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

function ikonYap(u, sinif = "") {
  const s = SEKIL[u.sekil], kutu = s.boyut + 8;
  return L.divIcon({
    className: "ucak-ikon", iconSize: [kutu, kutu], iconAnchor: [kutu / 2, kutu / 2],
    html: `<div class="ucak ${sinif}" style="width:${kutu}px;height:${kutu}px;--ucak-renk:${ucakRengi(u)}">` +
          `<span class="hale"></span>${sekilSvg(u.sekil).replace("<svg", `<svg style="width:${s.boyut}px;height:${s.boyut}px"`)}` +
          `<span class="etiket"></span></div>` });
}

function ucakOlustur(v) {
  const u = { id: v.id, v, gecmis: [], izNokta: [], goster: [v.enlem, v.boylam], taban: null, ofset: [0, 0], gecisMs: 900,
              aci: v.yon_deg || 0, renkNo: renkAta(v.id), sekil: sekilSec(v) };
  if (harita) {
    u.marker = L.marker([v.enlem, v.boylam], { keyboard: false, icon: ikonYap(u) }).addTo(K.ucak);
    u.marker.on("click", e => { L.DomEvent.stopPropagation(e); seciliYap(u.id); });
    u.el = u.marker.getElement() && u.marker.getElement().firstElementChild;
    u.iz = L.polyline([], { renderer: K.izCizici, weight: 2.5, opacity: .8, interactive: false, lineCap: "round", lineJoin: "round" }).addTo(K.iz);
  }
  return u;
}

function ucakSil(id) {
  const u = S.ucaklar.get(id);
  if (!u) return;
  for (const k of ["marker", "iz", "hayalet", "bag", "bagEtiket"]) if (u[k]) u[k].remove();
  renkBirak(u.renkNo);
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
  const v = u.v;
  // kategori sonradan gelirse şekli güncelle
  const sekil = sekilSec(v);
  if (u.marker && sekil !== u.sekil) {
    u.sekil = sekil;
    u.marker.setIcon(ikonYap(u));
    u.el = u.marker.getElement() && u.marker.getElement().firstElementChild;
  }
  const el = u.el;
  if (!el) return;
  const secili = S.secili === u.id, renk = ucakRengi(u);
  const acil = v.detay && ACIL_SQUAWK[v.detay.squawk];
  el.className = `ucak ${v.durum}${secili ? " secili" : ""}${v.sahte ? " sahte" : ""}${acil ? " acil" : ""}`;
  el.style.setProperty("--ucak-renk", renk);
  el.querySelector(".govde").style.transform = SEKIL[u.sekil].donmez ? "" : `rotate(${u.aci}deg)`;
  const durumAd = { normal: "doğrulandı", izleniyor: "kanıt toplanıyor", supheli: "şüpheli" }[v.durum];
  el.querySelector(".etiket").innerHTML = `<i class="d ${v.durum}" title="${durumAd}"></i>${esc(ucakAdi(v))}` +
    `<small>${v.irtifa_ft != null ? "FL" + Math.round(v.irtifa_ft / 100) : ""}${acil ? " · " + acil : ""}</small>`;
  if (u.iz) u.iz.setStyle({ color: renk, opacity: secili ? 1 : .8, weight: secili ? 3.5 : 2.5 });
  if (u.marker) u.marker.setZIndexOffset(secili ? 1000 : v.durum === "supheli" || acil ? 600 : v.sahte ? 500 : 0);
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
  etiketGorunurlugu();
  S.konumsuz = m.konumsuz || [];
  konumsuzCiz();
  tekrarGoster(m.tekrar);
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
    const u = S.ucaklar.get(v.id);
    const hex = !v.gizli && v.cagri ? ` <span class="hex">${esc(String(v.id).toUpperCase())}</span>` : "";
    const alt = [havayolu(v.cagri) || v.kategori_adi, v.detay && v.detay.t, v.irtifa_ft != null ? `${sayi(v.irtifa_ft * 0.3048, 0)} m` : null,
                 v.detay && v.detay.squawk ? `sq ${v.detay.squawk}` : null].filter(Boolean).join(" · ");
    const durum = v.durum === "izleniyor"
      ? `<small class="cip bekle">kanıt ${v.n || 0}/${S.model ? S.model.min_satir : 6}</small>`
      : v.durum === "supheli" ? '<small class="cip alarm">şüpheli</small>' : '<small class="cip tamam">doğrulandı</small>';
    const html = `<span class="nokta" style="background:${ucakRengi(u)}"></span><span class="ad"><b>${esc(ucakAdi(v))}</b>${hex}` +
      `${v.sahte ? '<span class="sahte-rozet">SİMÜLASYON</span>' : ""}<small>${esc(alt)}</small></span>` +
      `<span class="sag sayi">${sayi(v.mesafe_km, 0)} km${durum}</span>`;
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
// sinyali alınan ama konum bildirmeyen uçaklar (haritada gösterilemez)
function konumsuzCiz() {
  const L2 = (S.konumsuz || []).slice().sort((a, b) => (b.rssi ?? -99) - (a.rssi ?? -99));
  $("#konumsuzBaslik").hidden = !L2.length || S.mod.mod !== "ucak";
  $("#konumsuzSayi").textContent = L2.length;
  $("#konumsuzListe").innerHTML = S.mod.mod !== "ucak" ? "" : L2.map(v => {
    const ad = v.cagri || (v.gizli ? "#" + String(v.id).slice(0, 6).toUpperCase() : String(v.id).toUpperCase());
    const hex = !v.gizli && v.cagri ? ` <span class="hex">${esc(String(v.id).toUpperCase())}</span>` : "";
    const alt = [havayolu(v.cagri), v.irtifa_ft != null ? `${sayi(v.irtifa_ft * 0.3048, 0)} m` : null,
                 v.squawk ? `sq ${v.squawk}` : null, v.mesaj != null ? `${sayi(v.mesaj, 0)} mesaj` : null].filter(Boolean).join(" · ");
    return `<li class="konumsuz"><span class="nokta"></span><span class="ad"><b>${esc(ad)}</b>${hex}<small>${esc(alt || "konum yok")}</small></span>` +
      `<span class="sag sayi">${sayi(v.rssi, 1)} dBFS<small>${v.seen != null ? `${sayi(v.seen, 0)} sn önce` : ""}</small></span></li>`;
  }).join("");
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
    <details class="bilgi" open><summary>Uçak bilgileri</summary><div class="bilgi-izgara" id="sBilgi"></div></details>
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
  $("#sAd").innerHTML = `<span class="renk-isaret" style="background:${ucakRengi(u)}"></span>${esc(ucakAdi(v))}`;
  $("#sAlt").textContent = [havayolu(v.cagri), `${SEKIL[u.sekil].ad} · ${v.kategori_adi}`, v.gizli ? "kayıttan: kimlik özet" : ulke(v.id)]
    .filter(Boolean).join(" · ");
  $("#sBilgi").innerHTML = bilgiSatirlari(v).map(([ad, deger, sinif]) =>
    `<div class="${sinif || ""}"><span>${esc(ad)}</span><b>${esc(deger)}</b></div>`).join("");
  $("#sMesafe").textContent = `${sayi(v.mesafe_km, 1)} km`;
  $("#sIrtifa").textContent = v.irtifa_ft != null ? `${sayi(v.irtifa_ft * 0.3048, 0)} m` : "—";
  $("#sHiz").textContent = v.hiz_kt != null ? `${sayi(v.hiz_kt * 1.852, 0)} km/sa` : "—";
  // dar kutuya sığsın: kısaltma + derece (tam adı imleç üstünde)
  const KISA = ["K", "KD", "D", "GD", "G", "GB", "B", "KB"];
  $("#sYon").textContent = v.yon_deg != null ? `${KISA[Math.round((((v.yon_deg % 360) + 360) % 360) / 45) % 8]} · ${sayi(v.yon_deg, 0)}°` : "—";
  $("#sYon").title = v.yon_deg != null ? yonAdi(v.yon_deg) : "";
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

// tar1090'daki ayrıntı paneline benzer: readsb'nin verdiği her alan (yalnızca canlı gösterilir, kaydedilmez)
function bilgiSatirlari(v) {
  const d = v.detay || {};
  const ft = x => (x == null || !Number.isFinite(+x) ? null : `${sayi(x, 0)} ft · ${sayi(x * 0.3048, 0)} m`);
  const kt = x => (x == null ? null : `${sayi(x, 0)} kt · ${sayi(x * 1.852, 0)} km/sa`);
  const derece = x => (x == null ? null : `${sayi(x, 0)}° (${yonAdi(x)})`);
  const kaynak = { adsb_icao: "ADS-B", adsb_icao_nt: "ADS-B (transponder dışı)", adsr_icao: "ADS-R", tisb_icao: "TIS-B",
                   tisb_trackfile: "TIS-B", mlat: "MLAT", mode_s: "Mode S (konum yok)", adsb_other: "ADS-B (anonim)" }[d.type] || d.type;
  const satir = [
    ["Çağrı adı", v.cagri || null],
    ["ICAO adresi", v.gizli ? null : String(v.id).toUpperCase()],
    ["Squawk", d.squawk ? (ACIL_SQUAWK[d.squawk] || d.squawk) : null, ACIL_SQUAWK[d.squawk] ? "acil" : ""],
    ["Havayolu", havayolu(v.cagri)],
    ["Kayıt ülkesi", v.gizli ? null : ulke(v.id)],
    ["Tescil", d.r || null], ["Tip kodu", d.t || null], ["Model", d.desc || null], ["İşletmeci", d.ownOp || null],
    ["Askerî", d.askeri ? "evet (veritabanına göre)" : null],
    ["Kategori", v.kategori ? `${v.kategori} · ${v.kategori_adi}` : null],
    ["Barometrik irtifa", v.yerde ? "yerde" : ft(v.irtifa_baro_ft)],
    ["GPS irtifası", ft(v.irtifa_geo_ft)],
    ["Seçili irtifa", ft(d.nav_altitude_mcp ?? d.nav_altitude_fms)],
    ["QNH", d.nav_qnh != null ? `${sayi(d.nav_qnh, 1)} hPa` : null],
    ["Dikey hız", v.dikey != null ? `${isaretli(v.dikey, 0)} ft/dk` : null],
    ["Yer hızı", kt(v.hiz_kt)], ["Gösterge hızı (IAS)", kt(d.ias)], ["Gerçek hava hızı (TAS)", kt(d.tas)],
    ["Mach", d.mach != null ? sayi(d.mach, 3) : null],
    ["Rota", derece(v.yon_deg)], ["Burun yönü", derece(d.true_heading ?? d.mag_heading)],
    ["Seçili rota", d.nav_heading != null ? `${sayi(d.nav_heading, 0)}°` : null],
    ["Yatış açısı", d.roll != null ? `${sayi(d.roll, 1)}°` : null],
    ["Rüzgâr", d.ws != null ? `${sayi(d.wd, 0)}° yönünden ${sayi(d.ws, 0)} kt` : null],
    ["Dış hava sıcaklığı", d.oat != null ? `${sayi(d.oat, 0)} °C` : null],
    ["Konum kaynağı", kaynak || null],
    ["ADS-B sürümü", d.version != null ? `v${d.version}` : null],
    ["NIC / NACp / SIL", v.nic != null || d.nac_p != null ? `${v.nic ?? "—"} / ${d.nac_p ?? "—"} / ${d.sil ?? "—"}` : null],
    ["Mesaj sayısı", d.messages != null ? sayi(d.messages, 0) : null],
    ["Son mesaj", d.seen != null ? `${sayi(d.seen, 1)} sn önce` : null],
    ["Sinyal (RSSI)", v.rssi != null ? `${sayi(v.rssi, 1)} dBFS` : null],
    ["Acil durum", d.emergency && d.emergency !== "none" ? d.emergency : null, "acil"],
  ];
  return satir.filter(([, x]) => x != null && x !== "").map(([a, b, c]) => [a, String(b), c]);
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
    <header><span class="rozet">Simülasyon · yalnızca yazılımda</span><h2>Sahte konum dene: ${esc(ucakAdi(u.v))}</h2>
      <p>Bildirilen konum yazılımda kaydırılır, ölçülen sinyal gerçek kalır. Yayın yapılmaz.</p></header>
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
    uzaga: "Daha uzakta olduğunu söyler; sinyal beklenenden <b>güçlü</b> gelir.",
    yakina: "Daha yakında olduğunu söyler; sinyal beklenenden <b>zayıf</b> gelir.",
    yana: "Uzaklık pek değişmez; yakalaması <b>en zor</b> durum.",
    serbest: "Pusulayı sürükleyerek yön seçin.",
  }[S.sim.yonMod] + `<span class="yon-deger">${yonAdi(yon)} · ${sayi(yon, 0)}°</span>` +
    '<span class="yon-lejant"><span style="color:var(--vurgu)">●</span> istasyon yönü</span>';
  const ist = S.durum.istasyon;
  const [hl, hn] = kaydir(u.v.enlem, u.v.boylam, S.sim.km, yon);
  const [d2] = mesafeAz(ist.enlem, ist.boylam, hl, hn);
  $("#simOnizleme").innerHTML = `Uzaklık <b>${sayi(u.v.mesafe_km, 0)} → ${sayi(d2, 0)} km</b> · ` +
    (S.sim.rampa ? "30 sn'de kayar" : "tek adımda sıçrar") +
    ` · karar için ≥${S.model ? S.model.min_satir : 6} ölçüm (~30 sn)`;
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

// ================================================================ kayıt tekrarı: zaman seçimi
// Kayıttaki zamanlar UTC; seçici Türkiye saatiyle çalışır (UTC+3, yaz saati uygulaması yok).
const TR_OFSET_S = 3 * 3600;
const iki = n => String(n).padStart(2, "0");
const trTarih = t => new Date((t + TR_OFSET_S) * 1000);           // UTC alanları Türkiye saatini verir
const trGun = t => { const d = trTarih(t); return `${d.getUTCFullYear()}-${iki(d.getUTCMonth() + 1)}-${iki(d.getUTCDate())}`; };
const trSaat = (t, saniye) => { const d = trTarih(t); return `${iki(d.getUTCHours())}:${iki(d.getUTCMinutes())}${saniye ? ":" + iki(d.getUTCSeconds()) : ""}`; };
const TK = { bilgi: null, acik: false, t: null, bekle: null };

function tekrarGoster(m) {
  $("#tekrarKart").hidden = !m;
  if (!m) return;
  if (m.t == null) { $("#tekrarSaat").textContent = `${tarihTr(m.gun)} ${m.saat_utc} UTC`; return; }
  TK.t = m.t;
  $("#tekrarSaat").textContent = `${tarihTr(trGun(m.t))} ${trSaat(m.t, true)}`;
  $("#tekrarUtc").textContent = `${m.saat_utc} UTC`;
  tekrarImlec();
}

async function tekrarBilgiAl() {
  clearTimeout(TK.bekle);
  try {
    const r = await fetch("/api/tekrar");
    if (!r.ok) return;
    TK.bilgi = await r.json();
  } catch (e) { return; }
  tekrarFormDoldur(TK.bilgi.t);
  tekrarCubukCiz();
  if (!TK.bilgi.yogunluk && TK.acik) TK.bekle = setTimeout(tekrarBilgiAl, 3000);   // arka planda hesaplanıyor
}

function tekrarFormDoldur(t) {
  const b = TK.bilgi;
  if (!b) return;
  const gunler = [];
  for (let g = trGun(b.t0), k = 0; k < 10; k++) {
    gunler.push(g);
    if (g >= trGun(b.t1)) break;
    const d = new Date(g + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1);
    g = d.toISOString().slice(0, 10);
  }
  $("#tekrarGun").innerHTML = gunler.map(g => `<option value="${g}">${tarihTr(g)}</option>`).join("");
  $("#tekrarGun").value = trGun(t);
  $("#tekrarZaman").value = trSaat(t);
}

function tekrarCubukCiz() {
  const b = TK.bilgi, el = $("#tyCubuk");
  $("#tyBas").textContent = `${tarihTr(trGun(b.t0))} ${trSaat(b.t0)}`;
  $("#tyBit").textContent = `${tarihTr(trGun(b.t1))} ${trSaat(b.t1)}`;
  if (!b.yogunluk) {
    el.innerHTML = '<div class="ty-yukleniyor">Yoğunluk hesaplanıyor…</div>';
    $("#tyEnCok").textContent = "";
    return;
  }
  const enCok = Math.max(1, ...b.yogunluk.map(x => x[1]));
  el.innerHTML = b.yogunluk.map(([t, n]) =>
    `<div class="c" data-t="${t}" style="height:${Math.max(4, n / enCok * 100)}%" title="${trSaat(t)}–${trSaat(t + b.dilim_s)} · ortalama ${sayi(n, 1)} uçak"></div>`
  ).join("") + '<div class="ty-imlec" id="tyImlec"></div>';
  const tepe = b.yogunluk.reduce((a, x) => (x[1] > a[1] ? x : a));
  $("#tyEnCok").textContent = `en kalabalık ${trSaat(tepe[0])} · ${sayi(tepe[1], 1)} uçak`;
  tekrarImlec();
}

function tekrarImlec() {
  const b = TK.bilgi, im = $("#tyImlec");
  if (!b || !im || TK.t == null) return;
  const oran = Math.min(1, Math.max(0, (TK.t - b.t0) / (b.t1 - b.t0)));
  im.style.left = `calc(${(oran * 100).toFixed(2)}% - 1px)`;
}

async function tekrarGit(t) {
  if (S.sim.acik) simKapat(false);                 // sunucu da simülasyonu sıfırlar
  try {
    const v = await api("/api/tekrar", { t });
    TK.t = v.t;
    tekrarFormDoldur(v.t);
    tekrarImlec();
    bildir(`Kayıt ${tarihTr(trGun(v.t))} ${trSaat(v.t)} anından oynatılıyor.`);
  } catch (e) { bildir(e.message, "hata"); }
}

$("#tekrarAc").addEventListener("click", () => {
  TK.acik = !TK.acik;
  $("#tekrarPanel").hidden = !TK.acik;
  $("#tekrarAc").setAttribute("aria-expanded", String(TK.acik));
  $("#tekrarAc").textContent = TK.acik ? "Kapat" : "Zamanı seç";
  if (TK.acik) tekrarBilgiAl(); else clearTimeout(TK.bekle);
});
$("#tyCubuk").addEventListener("click", e => {          // alanın neresine tıklanırsa o zamana git
  const b = TK.bilgi;
  if (!b || !b.yogunluk) return;
  const r = $("#tyCubuk").getBoundingClientRect();
  const oran = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const t = Math.round((b.t0 + oran * (b.t1 - b.t0)) / 60) * 60;      // dakikaya yuvarla
  tekrarGit(Math.min(Math.max(t, b.t0), b.t1 - 60));
});
$("#tekrarGit").addEventListener("click", () => {
  const b = TK.bilgi;
  const [y, a, g] = ($("#tekrarGun").value || "").split("-").map(Number);
  const [sa, dk] = ($("#tekrarZaman").value || "").split(":").map(Number);
  if (!b || !y || !Number.isFinite(sa) || !Number.isFinite(dk)) { bildir("Gün ve saat seçin.", "uyari"); return; }
  const t = Date.UTC(y, a - 1, g, sa, dk) / 1000 - TR_OFSET_S;
  if (t < b.t0 || t > b.t1) {
    bildir(`Kayıt ${tarihTr(trGun(b.t0))} ${trSaat(b.t0)} ile ${tarihTr(trGun(b.t1))} ${trSaat(b.t1)} arasında.`, "uyari");
    return;
  }
  tekrarGit(Math.min(t, b.t1 - 60));
});
$("#tekrarKalabalik").addEventListener("click", () => {
  const b = TK.bilgi;
  if (!b || !b.yogunluk) { bildir("Yoğunluk henüz hesaplanıyor; birkaç saniye sonra deneyin.", "uyari"); return; }
  const tepe = b.yogunluk.reduce((x, y) => (y[1] > x[1] ? y : x));
  tekrarGit(Math.min(tepe[0] + b.dilim_s / 2, b.t1 - 60));
});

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
          html: `<div class="ucak hayalet" style="width:34px;height:34px">${sekilSvg(u.sekil).replace("<svg", '<svg style="width:26px;height:26px"')}<span class="etiket">Gerçek konum</span></div>` }) }).addTo(K.sim);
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
          html: `<div class="ucak hedef" style="width:34px;height:34px">${sekilSvg(u.sekil).replace("<svg", '<svg style="width:26px;height:26px"')}<span class="etiket">Bildirilecek konum</span></div>` }) }).addTo(K.sim),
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
