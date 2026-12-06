import { firebaseConfig, EMAIL_NEGOZIO, GIORNI_AVVISO } from "./config.js";
import { countdown, formatoData, leggiData, giorniMancanti, oggi } from "./countdown.js";
import { comprimiFoto } from "./foto.js";
import { scansiona } from "./scanner.js";
import { creaDemo } from "./data-demo.js";

const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const memoria = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

let dati;
let prodotti = [];
let filtro = "ritirare";
let ricerca = "";
let inModifica = null; // id del prodotto in modifica
let fotoCorrente = null;
let dettaglioId = null;
let stopAscolto = null;

// ── Avvio ────────────────────────────────────────────────────
async function avvio() {
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  $("#menu-giorni").textContent = GIORNI_AVVISO;

  if (firebaseConfig) {
    const { creaFirebase } = await import("./data-firebase.js");
    dati = creaFirebase(firebaseConfig, EMAIL_NEGOZIO);
  } else {
    dati = creaDemo();
    $("#demo-banner").hidden = false;
    $("#l-codice-box").hidden = true;
    $("#l-codice").required = false;
  }

  const { loggato } = await dati.init();
  if (loggato && memoria.get("nome")) mostraLista();
  else mostraLogin();
}

function mostraLogin() {
  $("#caricamento").hidden = true;
  $("#v-lista").hidden = true;
  $("#v-login").hidden = false;
  $("#l-nome").value = memoria.get("nome") || "";
}

$("#f-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nome = $("#l-nome").value.trim();
  const err = $("#l-errore");
  err.hidden = true;
  if (!nome) return;
  const btn = e.submitter;
  btn.disabled = true;
  btn.textContent = "Accesso…";
  try {
    if (!dati.demo) await dati.login($("#l-codice").value);
    memoria.set("nome", nome);
    $("#l-codice").value = "";
    mostraLista();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Entra";
  }
});

function mostraLista() {
  $("#caricamento").hidden = true;
  $("#v-login").hidden = true;
  $("#v-lista").hidden = false;
  stopAscolto?.();
  stopAscolto = dati.ascolta(
    (lista) => {
      prodotti = lista.slice().sort((a, b) => a.scadenza.localeCompare(b.scadenza));
      disegna();
      if (dettaglioId) aggiornaDettaglio();
    },
    (e) => {
      if (/permission/.test(e.code)) {
        toast("Accesso scaduto, rientra con il codice negozio");
        dati.logout();
        mostraLogin();
      } else toast("Errore di connessione: " + e.code);
    }
  );
}

// ── Lista ────────────────────────────────────────────────────
// Ogni prodotto ha il suo <li> che viene creato una volta e poi riusato:
// cambiare scheda, cercare o ricevere un aggiornamento non ricostruisce più
// tutta la lista (con 500 foto era la parte più lenta dell'app).
const voci = new Map(); // id → { firma, el }

function firmaDi(p, giorno) {
  const f = p.foto || "";
  return [p.nome, p.codice, p.scadenza, p.da, f.length, f.slice(-24), giorno].join("|");
}

function creaVoce(p) {
  const c = countdown(p.scadenza);
  const li = document.createElement("li");
  li.className = `voce l-${c.livello}`;
  li.dataset.id = p.id;
  const img = p.foto
    ? `<img class="miniatura" src="${p.foto}" alt="" loading="lazy" decoding="async" width="60" height="60" />`
    : `<div class="miniatura">📦</div>`;
  li.innerHTML = `${img}
    <div class="info">
      <div class="nome">${esc(p.nome)}</div>
      <div class="dati">${formatoData(p.scadenza)}${p.codice ? " · " + esc(p.codice) : ""}</div>
      <span class="pill l-${c.livello}">${c.testo}</span>
    </div>`;
  return li;
}

function voceDi(p, giorno) {
  const firma = firmaDi(p, giorno);
  let v = voci.get(p.id);
  if (!v || v.firma !== firma) {
    v = { firma, el: creaVoce(p) };
    voci.set(p.id, v);
  }
  return v.el;
}

function disegna() {
  const giorno = oggi().getTime(); // a mezzanotte cambia e i countdown si rifanno
  const giorni = new Map(prodotti.map((p) => [p.id, giorniMancanti(p.scadenza)]));
  const daRitirare = prodotti.filter((p) => giorni.get(p.id) <= GIORNI_AVVISO);
  $("#n-ritirare").textContent = daRitirare.length;
  $("#n-tutti").textContent = prodotti.length;

  // via dalla memoria le voci dei prodotti che non ci sono più
  if (voci.size > prodotti.length) {
    const vivi = new Set(prodotti.map((p) => p.id));
    for (const id of voci.keys()) if (!vivi.has(id)) voci.delete(id);
  }

  const r = $("#riepilogo");
  const scaduti = daRitirare.filter((p) => giorni.get(p.id) < 0).length;
  if (daRitirare.length) {
    r.className = "riepilogo allarme";
    r.innerHTML = `${daRitirare.length} ${daRitirare.length === 1 ? "prodotto da ritirare" : "prodotti da ritirare"}
      <small>${scaduti ? `di cui ${scaduti} già ${scaduti === 1 ? "scaduto" : "scaduti"} · ` : ""}scadenza entro ${GIORNI_AVVISO} giorni</small>`;
  } else {
    r.className = "riepilogo tutto-ok";
    r.innerHTML = `Niente da ritirare <small>Nessun prodotto scade nei prossimi ${GIORNI_AVVISO} giorni</small>`;
  }

  let vista = filtro === "ritirare" ? daRitirare : prodotti;
  const q = ricerca.trim().toLowerCase();
  if (q) vista = vista.filter((p) => p.nome.toLowerCase().includes(q) || (p.codice || "").includes(q));

  // replaceChildren sposta i nodi già pronti: niente HTML da rileggere
  $("#lista").replaceChildren(...vista.map((p) => voceDi(p, giorno)));

  const v = $("#vuoto");
  v.hidden = vista.length > 0;
  if (!vista.length) {
    if (q) v.innerHTML = `<b>🔍</b>Nessun prodotto trovato per “${esc(ricerca)}”.`;
    else if (filtro === "ritirare" && prodotti.length) v.innerHTML = `<b>✅</b>Niente da ritirare oggi.`;
    else v.innerHTML = `<b>📦</b>Nessun prodotto registrato.<br>Tocca “Aggiungi prodotto” per iniziare.`;
  }
}

document.querySelectorAll(".scheda").forEach((b) =>
  b.addEventListener("click", () => {
    filtro = b.dataset.filtro;
    document.querySelectorAll(".scheda").forEach((x) => x.classList.toggle("attiva", x === b));
    disegna();
  })
);
// La ricerca aspetta un attimo che finisci di scrivere invece di ridisegnare a ogni lettera
let timerRicerca;
$("#cerca").addEventListener("input", (e) => {
  clearTimeout(timerRicerca);
  timerRicerca = setTimeout(() => {
    ricerca = e.target.value;
    disegna();
  }, 150);
});
$("#lista").addEventListener("click", (e) => {
  const li = e.target.closest(".voce");
  if (li) apriDettaglio(li.dataset.id);
});

// Il countdown cambia a mezzanotte: ridisegna quando si torna sull'app.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && prodotti.length) disegna();
});

// ── Fogli (con tasto "indietro" di Android) ─────────────────
const aperti = [];
function apri(id) {
  $(id).hidden = false;
  aperti.push(id);
  history.pushState({ foglio: id }, "");
}
function chiudi() {
  if (aperti.length) history.back();
}
window.addEventListener("popstate", () => {
  const id = aperti.pop();
  if (!id) return;
  $(id).hidden = true;
  if (id === "#s-scanner") fermaScanner?.();
  if (id === "#s-dettaglio") dettaglioId = null;
});
document.querySelectorAll("[data-chiudi]").forEach((b) => b.addEventListener("click", chiudi));
document.querySelectorAll(".foglio").forEach((f) =>
  f.addEventListener("click", (e) => {
    if (e.target === f) chiudi();
  })
);

// ── Modulo prodotto ──────────────────────────────────────────
function apriModulo(p = null) {
  inModifica = p?.id || null;
  $("#form-titolo").textContent = p ? "Modifica prodotto" : "Nuovo prodotto";
  $("#p-codice").value = p?.codice || "";
  $("#p-nome").value = p?.nome || "";
  $("#p-scadenza").value = p ? formatoData(p.scadenza) : "";
  impostaFoto(p?.foto || null);
  $("#p-noto").hidden = true;
  $("#p-errore").hidden = true;
  aggiornaAnteprima();
  apri("#s-form");
}

function impostaFoto(f) {
  fotoCorrente = f;
  $("#p-foto-img").hidden = !f;
  if (f) $("#p-foto-img").src = f;
  $("#p-foto-vuoto").hidden = !!f;
  $("#b-foto-via").hidden = !f;
}

$("#b-aggiungi").addEventListener("click", () => apriModulo());

$("#p-foto").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  $("#p-foto-vuoto").textContent = "Elaboro…";
  try {
    impostaFoto(await comprimiFoto(file));
  } catch {
    toast("Non riesco a leggere la foto");
  } finally {
    $("#p-foto-vuoto").textContent = "📷 Scatta una foto";
  }
});
$("#b-foto-via").addEventListener("click", () => impostaFoto(null));

// Scadenza: inserisce le barre da solo mentre scrivi (050327 → 05/03/27)
$("#p-scadenza").addEventListener("input", (e) => {
  const el = e.target;
  if (!e.inputType?.startsWith("delete")) {
    const c = el.value.replace(/\D/g, "").slice(0, 8);
    el.value = c.slice(0, 2) + (c.length > 2 ? "/" + c.slice(2, 4) : "") + (c.length > 4 ? "/" + c.slice(4) : "");
  }
  aggiornaAnteprima();
});
function aggiornaAnteprima() {
  const iso = leggiData($("#p-scadenza").value);
  const a = $("#p-anteprima");
  if (!iso) {
    a.textContent =
      $("#p-scadenza").value.length >= 8
        ? "Data non valida"
        : "Solo numeri: 05032027. Se c'è solo mese e anno: 032027";
    a.style.color = "var(--tenue)";
    return;
  }
  const c = countdown(iso);
  a.textContent = `${formatoData(iso)} → ${c.testo}`;
  a.style.color = `var(--${c.livello === "scaduto" ? "urgente" : c.livello})`;
}

// Lo stesso codice a barre può essere letto come EAN-13 o UPC-A (con/senza 0 iniziale)
function varianti(codice) {
  const v = [codice];
  if (/^\d{12}$/.test(codice)) v.push("0" + codice);
  if (/^0\d{12}$/.test(codice)) v.push(codice.slice(1));
  return v;
}

async function codiceInserito(codice) {
  const n = $("#p-noto");
  n.hidden = true;
  if (!codice) return;
  n.className = "nota-info";
  n.textContent = "Controllo se è già stato registrato…";
  n.hidden = false;

  const codici = varianti(codice);
  // 1) prodotti attualmente in lista  2) archivio dei prodotti visti in passato
  let noto = prodotti.find((p) => codici.includes(p.codice) && p.nome) || null;
  let errore = false;
  for (const c of codici) {
    if (noto) break;
    try {
      noto = await dati.cercaCatalogo(c);
    } catch {
      errore = true;
    }
  }
  if ($("#p-codice").value.trim() !== codice) return; // il codice è cambiato nel frattempo

  if (noto) {
    if (!$("#p-nome").value) $("#p-nome").value = noto.nome;
    if (!fotoCorrente && noto.foto) impostaFoto(noto.foto);
    n.className = "nota-ok";
    n.textContent = "✓ Prodotto già registrato in passato: nome e foto compilati";
    $("#p-scadenza").focus();
  } else if (errore) {
    n.className = "nota-info";
    n.textContent = "Non riesco a controllare l'archivio (connessione?): compila a mano";
  } else {
    n.className = "nota-info";
    n.textContent = "Prodotto nuovo: scrivi nome e scatta la foto";
    $("#p-nome").focus();
  }
}
$("#p-codice").addEventListener("change", (e) => codiceInserito(e.target.value.trim()));
// Se il codice viene scritto a mano, controlla appena ha la lunghezza di un codice a barre
let timerCodice;
$("#p-codice").addEventListener("input", (e) => {
  clearTimeout(timerCodice);
  const v = e.target.value.trim();
  if (/^(\d{8}|\d{12,13})$/.test(v)) timerCodice = setTimeout(() => codiceInserito(v), 500);
});

$("#f-prodotto").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#p-errore");
  const nome = $("#p-nome").value.trim();
  const scadenza = leggiData($("#p-scadenza").value);
  const codice = $("#p-codice").value.trim().replace(/\s/g, "");
  err.hidden = false;
  if (!nome) return (err.textContent = "Scrivi il nome del prodotto");
  if (!scadenza) return (err.textContent = "Scrivi la scadenza come GG/MM/AAAA (o MM/AAAA)");
  if (codice && !/^[\w\-]{1,40}$/.test(codice)) return (err.textContent = "Il codice contiene caratteri non validi");
  err.hidden = true;

  const campi = { codice, nome, scadenza, foto: fotoCorrente };
  try {
    if (inModifica) {
      await dati.modifica(inModifica, campi);
      toast("Modifiche salvate");
    } else {
      await dati.aggiungi({ ...campi, da: memoria.get("nome") || "" });
      toast(`Salvato: ${countdown(scadenza).testo.toLowerCase()}`);
    }
    chiudi();
  } catch (ex) {
    err.textContent = "Non sono riuscito a salvare: " + ex.message;
    err.hidden = false;
  }
});

// ── Scanner ──────────────────────────────────────────────────
let fermaScanner = null;
$("#b-scansiona").addEventListener("click", async () => {
  apri("#s-scanner");
  try {
    const { risultato, ferma } = await scansiona($("#video"));
    fermaScanner = ferma;
    const codice = await risultato;
    navigator.vibrate?.(80);
    $("#p-codice").value = codice;
    chiudi();
    codiceInserito(codice);
  } catch (e) {
    chiudi();
    toast(
      e?.name === "NotAllowedError"
        ? "Serve il permesso per la fotocamera (impostazioni del browser)"
        : "Fotocamera non disponibile: scrivi il codice a mano"
    );
  }
});
$("#b-scanner-chiudi").addEventListener("click", chiudi);

// ── Dettaglio ────────────────────────────────────────────────
function apriDettaglio(id) {
  dettaglioId = id;
  aggiornaDettaglio();
  apri("#s-dettaglio");
}
function aggiornaDettaglio() {
  const p = prodotti.find((x) => x.id === dettaglioId);
  if (!p) return;
  const c = countdown(p.scadenza);
  $("#dettaglio").innerHTML = `
    ${p.foto ? `<img class="det-foto" src="${p.foto}" alt="" />` : ""}
    <div class="det-nome">${esc(p.nome)}</div>
    <span class="pill det-pill l-${c.livello}">${c.testo}</span>
    <div class="det-riga"><span>Scadenza</span><span>${formatoData(p.scadenza)}</span></div>
    ${p.codice ? `<div class="det-riga"><span>Codice</span><span>${esc(p.codice)}</span></div>` : ""}
    ${p.da ? `<div class="det-riga"><span>Registrato da</span><span>${esc(p.da)}</span></div>` : ""}`;
}
$("#b-modifica").addEventListener("click", () => {
  const p = prodotti.find((x) => x.id === dettaglioId);
  if (!p) return;
  history.back();
  setTimeout(() => apriModulo(p), 50);
});
$("#b-ritirato").addEventListener("click", async () => {
  const p = prodotti.find((x) => x.id === dettaglioId);
  if (!p) return;
  chiudi();
  await dati.rimuovi(p.id);
  const { id, creato, ...copia } = p;
  toast(`“${p.nome}” tolto dalla lista`, "Annulla", () => dati.aggiungi(copia));
});

// ── Menu ─────────────────────────────────────────────────────
$("#b-menu").addEventListener("click", () => {
  $("#menu-chi").textContent = `Sei entrato come ${memoria.get("nome") || "?"}${dati.demo ? " (modalità demo)" : ""}.`;
  apri("#s-menu");
});
$("#b-esci").addEventListener("click", async () => {
  if (!confirm("Vuoi uscire? Per rientrare servirà il codice negozio.")) return;
  stopAscolto?.();
  await dati.logout();
  memoria.set("nome", "");
  chiudi();
  mostraLogin();
});

// ── Toast ────────────────────────────────────────────────────
let timerToast;
function toast(testo, azione, fn) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(testo)}</span>${azione ? `<button>${esc(azione)}</button>` : ""}`;
  t.hidden = false;
  if (azione) t.querySelector("button").onclick = () => { t.hidden = true; fn(); };
  clearTimeout(timerToast);
  timerToast = setTimeout(() => (t.hidden = true), azione ? 6000 : 2500);
}

avvio();
