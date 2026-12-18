/* CAI Smart – web app per la constatazione amichevole di incidente.
   Nessuna build: JavaScript semplice. Server opzionale (Supabase Edge Function "cai"). */
(() => {
'use strict';
const CFG = window.CAI_CONFIG || {};
const SERVER = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
const STEPS = ['Inizio','Sicurezza','Conducente A','Conducente B','Veicoli','Assicurazioni','Luogo e ora','Dinamica','Danni','Dichiarazioni','Verifica','Firme','Invio','Ricevuta'];
const LAST = 12;
const CIRC = ['in sosta / in fermata','ripartiva dopo una sosta / apriva una portiera','stava parcheggiando','usciva da un parcheggio, luogo privato o strada vicinale','entrava in un parcheggio, luogo privato o strada vicinale','si immetteva in una piazza a senso rotatorio','circolava su una piazza a senso rotatorio','tamponava procedendo nello stesso senso e nella stessa fila','procedeva nello stesso senso ma in una fila diversa','cambiava fila','sorpassava','girava a destra','girava a sinistra','retrocedeva','invadeva la sede stradale riservata alla circolazione in senso inverso','proveniva da destra','non aveva osservato il segnale di precedenza o il semaforo rosso'];
const ZONE = ['Anteriore','Posteriore','Lato sinistro','Lato destro','Tetto / altro'];
const METEO = ['Pioggia','Buio','Nebbia','Neve / ghiaccio','Sereno'];
const TILES = {
  sat: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: 'Immagini © Esri', max: 19 },
  str: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap', max: 19 }
};

/* ---------- utilità ---------- */
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const nowT = () => { const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
const app = $('#app');
const veh = () => ({ nome: '', cognome: '', nascita: '', docNum: '', docScad: '', patNum: '', patCat: 'B', patScad: '', tel: '', email: '', propDiv: false, prop: '', targa: '', marca: '', modello: '', colore: '', compagnia: '', polizza: '', polScad: '', fotoId: '', fotoIdR: '', fotoPat: '', fotoTarga: '', fotoAuto: '', fotoPol: '' });
const fresh = () => ({ v: 2, step: 0, safety: { feriti: null, ripartono: true, accordo: true, testimoni: false, testiTxt: '' }, A: veh(), B: veh(),
  luogo: { lat: '', lon: '', acc: '', ind: '', data: today(), ora: nowT(), meteo: [], altri: false },
  dyn: { layer: 'sat', c: null, z: 19, a: null, b: null, ra: 0, rb: 0, circA: [], circB: [] },
  dmg: { A: [], B: [], zA: [], zB: [] }, dich: { A: '', B: '', oss: '' }, audio: { A: null, B: null },
  firma: { A: null, B: null }, tok: { A: null, B: null }, sent: null, pending: null });
let S = fresh();
const get = p => p.split('.').reduce((o, k) => o == null ? o : o[k], S);
function set(p, v) { const ks = p.split('.'); let o = S; for (const k of ks.slice(0, -1)) o = o[k]; o[ks[ks.length - 1]] = v; save(); }
function toast(t, ms = 4500) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(e._t); e._t = setTimeout(() => e.style.display = 'none', ms); }
const nome = w => [S[w].nome, S[w].cognome].filter(Boolean).join(' ') || 'Conducente ' + w;
const veicoloLbl = w => [S[w].marca, S[w].modello].filter(Boolean).join(' ') || 'Veicolo ' + w;
const plate = s => String(s || '').replace(/[\s-]/g, '').toUpperCase();
const loadScript = src => new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); });

/* ---------- salvataggio bozza (IndexedDB, regge foto e audio) ---------- */
const idb = (() => { let dbp; const open = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('cai-smart', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('kv', mode); const q = fn(t.objectStore('kv')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)), del: k => tx('readwrite', s => s.delete(k)) }; })();
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(async () => { try { await idb.set('draft', JSON.parse(JSON.stringify(S))); $('#sv').textContent = 'Bozza salvata sul telefono'; } catch (e) { $('#sv').textContent = 'Bozza non salvata'; } }, 350); }

/* ---------- server ---------- */
async function api(action, body = {}, timeout = 45000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(CFG.supabaseUrl.replace(/\/$/, '') + '/functions/v1/cai', { method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseAnonKey, Authorization: 'Bearer ' + CFG.supabaseAnonKey },
      body: JSON.stringify({ action, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || ('Errore server ' + r.status)); e.server = true; throw e; }
    return j;
  } finally { clearTimeout(t); }
}

/* ---------- componenti ---------- */
const fld = (l, p, t = 'text', x = '') => `<label class="f"><span>${l}</span><input data-k="${p}" type="${t}" value="${esc(get(p))}" ${x}></label>`;
const pills = (p, opts) => `<div class="row">${opts.map(([l, v]) => `<button class="pill ${get(p) === v ? 'on' : ''}" data-set="${p}" data-v='${JSON.stringify(v)}'>${l}</button>`).join('')}</div>`;
const togs = (p, opts) => `<div class="row">${opts.map(v => `<button class="pill ${get(p).includes(v) ? 'on' : ''}" data-tog="${p}" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
const tag = w => `<span class="t${w}">${w}</span>`;
const cam = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="2"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l2-2h4l2 2"/></svg>';
function photo(label, p, kind, who) {
  const v = get(p);
  const read = kind && v ? `<button class="small" data-ocr="${kind}" data-who="${who}" data-p="${p}">Leggi i dati dalla foto</button>` : '';
  return `<div class="row" style="align-items:stretch"><label class="ph ${v ? 'ok' : ''}" style="flex:1 1 200px">${v ? `<img src="${v}" alt="">` : cam}<span>${v ? 'Foto acquisita · tocca per rifarla' : esc(label)}</span><input type="file" accept="image/*" capture="environment" data-photo="${p}"></label>${read}</div>`;
}

/* ---------- controlli ---------- */
function checks() {
  const L = [], add = (lv, t, s) => L.push({ lv, t, s }); const d = S.luogo.data;
  if (S.safety.feriti === true) add('err', 'Ci sono feriti', 'Con feriti la CAI non basta: chiamare il 112. Il resto si può compilare per documentare.');
  if (S.safety.feriti === null) add('err', 'Domanda sui feriti senza risposta', 'Rispondere al passo Sicurezza.');
  for (const w of ['A', 'B']) {
    const v = S[w], n = 'veicolo ' + w;
    if (!v.nome || !v.cognome) add('err', `Conducente ${n}: nome mancante`, 'Fotografare il documento o scrivere nome e cognome.');
    else add('ok', `Conducente ${n}: ${v.nome} ${v.cognome}`, v.fotoId ? 'Documento fotografato.' : 'Dati inseriti a mano, senza foto del documento.');
    if (SERVER && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) add('err', `Email del conducente ${w} mancante`, 'Serve per il codice di firma e per ricevere la copia.');
    if (v.docScad && v.docScad < d) add('warn', `Documento d'identità ${w} scaduto`, 'Non blocca la CAI, viene annotato.');
    if (!v.patNum) add('warn', `Patente ${w}: numero mancante`, 'Consigliato fotografarla.');
    if (v.patScad && v.patScad < d) add('warn', `Patente ${w} scaduta alla data del sinistro`, 'Non blocca la CAI, è segnalato alla compagnia.');
    else if (v.patScad && (new Date(v.patScad) - new Date(d)) / 864e5 < 60) add('warn', `Patente ${w} in scadenza`, 'Scade entro 60 giorni: solo un avviso.');
    if (v.propDiv && !v.prop) add('err', `Proprietario ${n} non indicato`, 'È stato detto che il proprietario è un’altra persona.');
    if (!v.targa) add('err', `Targa ${w} mancante`, 'Fotografarla o scriverla.');
    else if (!/^[A-Z]{2}\d{3}[A-Z]{2}$/.test(plate(v.targa))) add('warn', `Targa ${w} non in formato italiano`, 'Veicolo straniero o targa speciale? Controllare e aggiungere la carta verde.');
    else add('ok', `Targa ${w}: ${plate(v.targa)}`, v.fotoTarga ? 'Targa fotografata.' : 'Scritta a mano.');
    if (!v.compagnia || !v.polizza) add('err', `Assicurazione ${w} incompleta`, 'Servono compagnia e numero di polizza.');
    else if (v.polScad && v.polScad < d) add('err', `Polizza ${w} scaduta alla data del sinistro`, 'Con veicolo non assicurato la CAI non basta: valutare l’intervento delle forze dell’ordine.');
    else add('ok', `Assicurazione ${w}: ${v.compagnia}`, v.polScad ? 'Valida alla data del sinistro.' : 'Scadenza non indicata.');
    if (!S.dmg[w].length) add('warn', `Nessuna foto dei danni del veicolo ${w}`, 'Consigliata almeno una foto della zona d’urto.');
  }
  if (S.A.targa && plate(S.A.targa) === plate(S.B.targa)) add('err', 'Le due targhe sono uguali', 'Controllare i veicoli.');
  if (S.A.nome && (S.A.nome + S.A.cognome).toLowerCase() === (S.B.nome + S.B.cognome).toLowerCase()) add('warn', 'Stesso nome per i due conducenti', 'Controllare l’abbinamento persona–auto.');
  if (SERVER && S.A.email && S.A.email.toLowerCase() === S.B.email.toLowerCase()) add('err', 'Stessa email per i due conducenti', 'Ognuno deve firmare con la propria email.');
  if (!S.luogo.ind && !S.luogo.lat) add('err', 'Luogo mancante', 'Indicare indirizzo o rilevare la posizione.'); else add('ok', 'Luogo indicato', S.luogo.ind || `${S.luogo.lat}, ${S.luogo.lon}`);
  if (d > today()) add('err', 'Data nel futuro', 'Correggere la data del sinistro.');
  if (!S.dyn.circA.length && !S.dyn.circB.length) add('warn', 'Nessuna circostanza spuntata', 'Spuntare almeno una casella al passo Dinamica.');
  if (!S.dyn.a || !S.dyn.b) add('warn', 'Auto non posizionate sulla mappa', 'Al passo Dinamica trascinarle nel punto d’urto.');
  else if (!S.dyn.contact) add('warn', 'Sulla mappa le auto non si toccano', 'Avvicinarle nel punto d’urto.');
  else add('ok', 'Dinamica disegnata sulla mappa', 'Le due auto sono nel punto d’urto.');
  if (S.dyn.circA.includes(8) && S.dmg.zA.length && !S.dmg.zA.includes('Anteriore')) add('warn', 'Tamponamento ma danni A non anteriori', 'Controllare la casella 8 o le zone danneggiate.');
  if (S.dyn.circA.includes(8) && S.dmg.zB.length && !S.dmg.zB.includes('Posteriore')) add('warn', 'Tamponamento ma danni B non posteriori', 'Controllare.');
  if (!S.dich.A && !S.dich.B && !S.audio.A && !S.audio.B) add('warn', 'Nessuna dichiarazione', 'Consigliate due righe o un vocale per conducente.');
  if (!S.safety.accordo) add('warn', 'Dinamica contestata', 'Ogni conducente firma i dati comuni e la propria versione.');
  return L;
}

/* ---------- schermate ---------- */
const V = {};
V[0] = () => `<div style="display:flex;flex-direction:column;gap:16px;padding-top:12px">
<div class="row"><img src="icon.svg" width="44" height="44" alt="" style="border-radius:12px"><div class="gt" style="font-size:20px">CAI Smart</div></div>
<h1 style="font-size:30px">Incidente senza feriti? Compiliamo insieme la constatazione amichevole.</h1>
<p class="mut" style="font-size:16px">Foto dei documenti, posizione GPS, dinamica sulla mappa, firma col dito e invio della CAI in PDF. Circa 10 minuti.</p>
<p class="demo">Prototipo dimostrativo: usa dati di prova. ${SERVER ? 'La CAI viene inviata per email agli indirizzi di prova del progetto, non a compagnie reali.' : 'Modalità locale: alla fine potrai scaricare o condividere il PDF.'}</p>
${S.resumeAt ? `<button class="pri" data-go="${S.resumeAt}">Riprendi la bozza (${esc(STEPS[S.resumeAt])})</button><button class="sec" id="new">Inizia una nuova CAI</button>` : '<button class="pri" data-go="1">Inizia una nuova CAI</button>'}
${S.sent ? `<button class="sec" data-go="13">Vedi l'ultima ricevuta (${esc(S.sent.id)})</button>` : ''}
<div class="card" style="border-color:#7A2E2E;background:#2A1416"><p style="margin:0;color:#FFD5D5"><b>Ci sono feriti o pericolo in strada?</b> Chiama subito il numero di emergenza <b>112</b>.</p><a href="tel:112" style="min-height:48px;border-radius:12px;background:#E5484D;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;text-decoration:none">Chiama il 112</a></div>
<p class="mut" id="inst"></p></div>`;
V[1] = () => `<h2 class="h2">Prima mettetevi al sicuro</h2><p class="mut">Quattro frecce, giubbotto catarifrangente, triangolo. Poi riparatevi insieme in un'auto.</p>
<div class="card"><b>Qualcuno è ferito, anche lievemente?</b>${pills('safety.feriti', [['No', false], ['Sì', true]])}${S.safety.feriti === true ? '<p style="margin:0;color:var(--err)">Chiama il 112. Puoi continuare a compilare per salvare foto e dati, ma la CAI da sola non basta.</p>' : ''}</div>
<div class="card"><b>Le auto possono ripartire da sole?</b>${pills('safety.ripartono', [['Sì', true], ['No', false]])}</div>
<div class="card"><b>Siete d'accordo su come è andata?</b>${pills('safety.accordo', [['Sì', true], ['Non del tutto', false]])}${S.safety.accordo ? '' : '<p class="mut">Si compila lo stesso: ognuno racconta la sua versione e la dinamica viene segnata come contestata.</p>'}</div>
<div class="card"><b>Ci sono testimoni?</b>${pills('safety.testimoni', [['No', false], ['Sì', true]])}${S.safety.testimoni ? `<label class="f"><span>Nome e telefono dei testimoni</span><textarea data-k="safety.testiTxt" rows="2">${esc(S.safety.testiTxt)}</textarea></label>` : ''}</div>`;
const cond = w => `<h2 class="h2">${tag(w)} Chi guidava il veicolo ${w}?</h2><p class="mut">Fotografa i documenti e premi «Leggi i dati dalla foto»: il telefono legge il testo, voi controllate.</p>
<div class="card"><b>Carta d'identità</b>${photo("Fronte del documento", w + '.fotoId', 'id', w)}${photo("Retro (con le righe <<<)", w + '.fotoIdR', 'mrz', w)}<div class="g2">${fld('Nome', w + '.nome')}${fld('Cognome', w + '.cognome')}</div><div class="g2">${fld('Data di nascita', w + '.nascita', 'date')}${fld('Scadenza documento', w + '.docScad', 'date')}</div>${fld('Numero documento', w + '.docNum')}</div>
<div class="card"><b>Patente</b>${photo('Fotografa la patente', w + '.fotoPat', 'pat', w)}<div class="g2">${fld('Numero patente', w + '.patNum')}${fld('Categoria', w + '.patCat')}</div>${fld('Scadenza patente', w + '.patScad', 'date')}</div>
<div class="card">${fld('Email' + (SERVER ? ' (riceve il codice per firmare e la copia)' : ''), w + '.email', 'email', 'autocomplete="email" inputmode="email"')}${fld('Cellulare', w + '.tel', 'tel', 'inputmode="tel" autocomplete="tel"')}<label class="chk"><input type="checkbox" data-k="${w}.propDiv" data-r="1" ${S[w].propDiv ? 'checked' : ''} style="width:22px;height:22px"> Il proprietario dell'auto è un'altra persona</label>${S[w].propDiv ? fld('Nome e indirizzo del proprietario', w + '.prop') : ''}</div>`;
V[2] = () => cond('A'); V[3] = () => cond('B');
V[4] = () => `<h2 class="h2">Quali auto?</h2><p class="mut">Inquadra la targa da vicino e premi «Leggi i dati dalla foto».</p>` + ['A', 'B'].map(w => `<div class="card"><div class="row">${tag(w)}<b>Veicolo ${w}</b></div>${photo('Fotografa la targa', w + '.fotoTarga', 'targa', w)}<div class="g2">${fld('Targa', w + '.targa', 'text', 'autocapitalize="characters"')}${fld('Colore', w + '.colore')}</div><div class="g2">${fld('Marca', w + '.marca')}${fld('Modello', w + '.modello')}</div>${photo("Foto dell'auto intera", w + '.fotoAuto')}</div>`).join('');
V[5] = () => `<h2 class="h2">Copertura assicurativa</h2><p class="mut">Fotografa polizza, certificato o carta verde: leggo numero e scadenza. Nell'app definitiva i dati arriveranno direttamente dalla targa.</p>` + ['A', 'B'].map(w => `<div class="card"><div class="row">${tag(w)}<b>${esc(veicoloLbl(w))} ${esc(plate(S[w].targa))}</b></div>${photo('Fotografa polizza o carta verde', w + '.fotoPol', 'pol', w)}${fld('Compagnia', w + '.compagnia')}<div class="g2">${fld('Numero polizza', w + '.polizza')}${fld('Valida fino al', w + '.polScad', 'date')}</div></div>`).join('');
V[6] = () => `<h2 class="h2">Dove e quando</h2>
<button class="pri" id="geo">Rileva la posizione</button><p class="mut" id="geomsg">${S.luogo.lat ? `GPS: ${esc(S.luogo.lat)}, ${esc(S.luogo.lon)}${S.luogo.acc ? ` · precisione ${esc(S.luogo.acc)} m` : ''}` : 'Usa il GPS del telefono. Se non è disponibile, scrivi il luogo.'}</p>
<div class="card">${fld('Luogo (via, rotatoria, località, comune)', 'luogo.ind')}<div class="g2">${fld('Latitudine', 'luogo.lat', 'text', 'inputmode="decimal"')}${fld('Longitudine', 'luogo.lon', 'text', 'inputmode="decimal"')}</div><button class="small" id="geocode">Trova sulla mappa l'indirizzo scritto</button></div>
<div class="card"><div class="g2">${fld('Data', 'luogo.data', 'date')}${fld('Ora', 'luogo.ora', 'time')}</div></div>
<div class="card"><b>Condizioni</b>${togs('luogo.meteo', METEO)}</div>
<div class="card"><b>Danni ad altri veicoli o a cose?</b>${pills('luogo.altri', [['No', false], ['Sì', true]])}</div>`;
V[7] = () => `<h2 class="h2">Come è successo</h2><p class="mut">La mappa è centrata sul luogo dell'incidente. Trascina l'auto A dove ha urtato e l'auto B dove è stata colpita, poi ruotale nel senso di marcia (il lato scuro è il parabrezza).</p>
<div class="row"><button class="pill ${S.dyn.layer === 'sat' ? 'on' : ''}" data-layer="sat">Satellite</button><button class="pill ${S.dyn.layer === 'str' ? 'on' : ''}" data-layer="str">Stradale</button><button class="small" id="recenter">Rimetti le auto al centro</button></div>
<div id="lmap" role="application" aria-label="Mappa del luogo dell'incidente con le auto A e B"></div>
<div class="row sp"><span class="row">${tag('A')}<button class="small" data-rot="ra" data-d="-30" aria-label="Ruota A a sinistra">↺</button><button class="small" data-rot="ra" data-d="30" aria-label="Ruota A a destra">↻</button></span><span class="row">${tag('B')}<button class="small" data-rot="rb" data-d="-30" aria-label="Ruota B a sinistra">↺</button><button class="small" data-rot="rb" data-d="30" aria-label="Ruota B a destra">↻</button></span></div>
<p class="mut" id="cmsg"></p>
<div class="card"><b>Caselle del modulo CAI</b><table class="c"><tr><td style="width:34px">${tag('A')}</td><td style="width:34px">${tag('B')}</td><td></td></tr>${CIRC.map((c, i) => `<tr><td><input type="checkbox" aria-label="A, casella ${i + 1}" data-arr="dyn.circA" value="${i + 1}" ${S.dyn.circA.includes(i + 1) ? 'checked' : ''}></td><td><input type="checkbox" aria-label="B, casella ${i + 1}" data-arr="dyn.circB" value="${i + 1}" ${S.dyn.circB.includes(i + 1) ? 'checked' : ''}></td><td>${i + 1} · ${c}</td></tr>`).join('')}</table></div>`;
V[8] = () => `<h2 class="h2">Danni alle auto</h2><p class="mut">Le foto vengono numerate (A1, A2… B1, B2…) e inserite nel PDF.</p>` + ['A', 'B'].map(w => `<div class="card"><div class="row">${tag(w)}<b>Danni ${esc(veicoloLbl(w))}</b></div><span class="mut">Zone danneggiate</span>${togs('dmg.z' + w, ZONE)}<div class="grid3">${S.dmg[w].map((src, i) => `<div class="th"><img src="${src}" alt="Foto ${w}${i + 1}"><b>${w}${i + 1}</b><button data-delph="${w}" data-i="${i}" aria-label="Elimina foto ${w}${i + 1}">×</button></div>`).join('')}<label class="ph" style="aspect-ratio:1;justify-content:center;flex-direction:column;gap:4px;font-size:13px">${cam}+ Foto<input type="file" accept="image/*" capture="environment" multiple data-dmg="${w}"></label></div></div>`).join('');
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const canRec = !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
V[9] = () => `<h2 class="h2">Raccontate cosa è successo</h2><p class="mut">Scrivete due righe, dettatele${canRec ? ' oppure registrate un messaggio vocale: l\'audio viene allegato alla CAI' : ''}.</p>` + ['A', 'B'].map(w => `<div class="card"><div class="row">${tag(w)}<b>Versione di ${esc(nome(w))}</b></div><textarea class="ta" data-k="dich.${w}" rows="4">${esc(S.dich[w])}</textarea><div class="row">${SR ? `<button class="small" data-dict="${w}">Detta il testo</button>` : ''}${canRec ? `<button class="small" data-rec="${w}">${S.audio[w] ? 'Registra di nuovo' : 'Registra un vocale'}</button>` : ''}</div>${S.audio[w] ? `<audio controls src="${S.audio[w].data}"></audio><span class="mut">Vocale ${w} · ${S.audio[w].sec} s <button class="small" data-delaudio="${w}">Elimina</button></span>` : ''}</div>`).join('') + `<label class="f"><span>Osservazioni comuni</span><textarea data-k="dich.oss" rows="2">${esc(S.dich.oss)}</textarea></label>`;
V[10] = () => { const L = checks(), n = { err: 0, warn: 0, ok: 0 }; L.forEach(c => n[c.lv]++); const col = { err: 'var(--err)', warn: 'var(--warn)', ok: 'var(--ok)' }, o = { err: 0, warn: 1, ok: 2 }; L.sort((a, b) => o[a.lv] - o[b.lv]);
  return `<h2 class="h2">Controllo finale</h2><p class="mut">${n.err ? `<b style="color:var(--err)">${n.err} problemi bloccano la firma.</b> Torna indietro per correggerli.` : 'Niente blocca la firma.'} ${n.warn} avvisi, ${n.ok} controlli superati.</p><div class="card">${L.map(c => `<div class="chk"><span class="dot" style="background:${col[c.lv]}"></span><span><b>${esc(c.t)}</b><br><span class="mut">${esc(c.s)}</span></span></div>`).join('')}</div>`; };
V[11] = () => `<h2 class="h2">Firmate la constatazione</h2><p class="mut">${SERVER ? 'Ognuno riceve un codice di 6 cifre alla propria email, lo inserisce e firma col dito.' : 'Modalità locale: il codice compare in alto invece di arrivare per email.'}</p>` + ['A', 'B'].map(w => { const f = S.firma[w];
  return `<div class="card"><div class="row sp"><span class="row">${tag(w)}<b>${esc(nome(w))}</b></span><span class="mut">${esc(S[w].email || S[w].tel || '')}</span></div>${f ? `<img src="${f.img}" alt="Firma di ${esc(nome(w))}" style="width:100%;background:#F4F7FA;border-radius:12px"><span class="mut" style="color:var(--ok)">Firmato il ${esc(f.quando)} · codice verificato${f.email ? ' (' + esc(f.email) + ')' : ''}</span><button class="small" data-unsign="${w}">Rifai la firma</button>` : `<div class="row"><button class="small" data-otp="${w}">Invia codice</button><input id="otp-${w}" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Codice" aria-label="Codice ricevuto da ${esc(nome(w))}" style="width:120px;background:#121A24;border:1px solid #3A4A5E;border-radius:10px;padding:10px;font-size:16px"><button class="small" data-ver="${w}">Verifica</button></div><div id="sw-${w}" ${S.tok[w] ? '' : 'hidden'}><canvas class="sig" id="cv-${w}" aria-label="Riquadro per la firma di ${esc(nome(w))}"></canvas><div class="row" style="margin-top:8px"><button class="small" data-clear="${w}">Cancella</button><button class="small" data-sign="${w}" style="border-color:var(--ok)">Conferma la firma</button></div></div>`}</div>`; }).join('');
V[12] = () => `<h2 class="h2">Invio alle assicurazioni</h2><p class="mut">Con un tasto la CAI firmata parte insieme verso:</p>
<div class="card"><div class="row">${tag('A')}<span>${esc(S.A.compagnia || 'compagnia A')} · polizza ${esc(S.A.polizza)}</span></div><div class="row">${tag('B')}<span>${esc(S.B.compagnia || 'compagnia B')} · polizza ${esc(S.B.polizza)}</span></div><span class="mut">e in copia ai due conducenti${SERVER ? ` (${esc(S.A.email)}, ${esc(S.B.email)})` : ''}.</span></div>
<div class="card"><span class="mut">Allegati: modulo CAI in PDF con firme · ${S.dmg.A.length + S.dmg.B.length} foto dei danni · mappa della dinamica · dichiarazioni${(S.audio.A || S.audio.B) ? ' · vocali' : ''} · registro dei controlli.</span></div>
<p class="demo">${SERVER ? 'Prototipo: le «compagnie» sono gli indirizzi email di prova del progetto.' : 'Modalità locale: il PDF viene creato sul telefono e puoi condividerlo (email, WhatsApp…).'}</p>
${S.pending ? '<p class="demo" style="color:var(--warn)">Invio in attesa di rete: partirà da solo appena torna il segnale.</p>' : ''}
<button class="pri" id="send" style="min-height:60px;font-size:18px">Invia la CAI</button>`;
V[13] = () => { const r = S.sent; if (!r) return '<p class="mut">Nessuna CAI inviata.</p>';
  return `<div style="display:flex;flex-direction:column;gap:14px;padding-top:8px"><div style="width:64px;height:64px;border-radius:32px;background:var(--ok);display:flex;align-items:center;justify-content:center"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#0F1720" stroke-width="3" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg></div>
<h1 style="font-size:28px">${r.server ? 'CAI inviata e protocollata' : 'CAI pronta'}</h1>
<div class="card"><span class="mut">Protocollo CAI</span><div class="big">${esc(r.id)}</div>
<span class="mut">${r.server ? 'Ricevuta dal server il ' : 'Creata il '}${esc(new Date(r.quando).toLocaleString('it-IT'))}</span>
${(r.sentTo || []).map(x => `<div class="row sp"><span>${esc(x.ruolo)}</span><span class="mut">${esc(x.email)}</span></div>`).join('')}
<span class="mut">Impronta del PDF (SHA-256): ${esc(r.hash.slice(0, 12))}…${esc(r.hash.slice(-6))}</span></div>
<button class="pri" id="share">Condividi il PDF</button><button class="sec" id="dl">Scarica il PDF</button>
${r.server ? '' : '<p class="demo">Modalità locale: la CAI non è stata spedita automaticamente. Condividila con il tasto qui sopra.</p>'}
<button class="sec" id="new">Nuova CAI</button></div>`; };

/* ---------- render ---------- */
let MAP = null;
function render() {
  if (MAP) { MAP.remove(); MAP = null; }
  const st = S.step; $('#top').hidden = st === 0 || st === 13; $('#nav').hidden = st === 0 || st === 13;
  $('#pn').textContent = `Passo ${st} di ${LAST}`; $('#pt').textContent = STEPS[st]; $('#pb').style.width = Math.round(st / LAST * 100) + '%';
  app.innerHTML = V[st]();
  const nx = $('#next'); nx.style.display = st === LAST ? 'none' : ''; nx.disabled = false;
  if (st === 1 && S.safety.feriti === null) nx.disabled = true;
  if (st === 10 && checks().some(c => c.lv === 'err')) nx.disabled = true;
  if (st === 11 && !(S.firma.A && S.firma.B)) nx.disabled = true;
  if (st === 7) initMap();
  if (st === 11) ['A', 'B'].forEach(w => { if (!S.firma[w] && S.tok[w]) sigPad(w); });
  if (st === 0) installHint();
  window.scrollTo(0, 0);
}
function go(n) { S.step = Math.max(0, Math.min(13, n)); if (S.step > 0 && S.step < 13) S.resumeAt = S.step; save(); render(); }
$('#back').onclick = () => go(S.step - 1); $('#next').onclick = () => go(S.step + 1);

/* ---------- foto ---------- */
function shrink(file, max = 1280, q = .72) { return new Promise((res, rej) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', q)); }; im.onerror = rej; im.src = u; }); }
const toBlob = d => { const [h, b] = d.split(','), bin = atob(b), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: h.slice(5).split(';')[0] }); };
const b64 = d => d.split(',')[1];

/* ---------- lettura testo dalle foto (OCR sul telefono) ---------- */
let OCRW = null;
async function ocrWorker() {
  if (OCRW) return OCRW;
  await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
  OCRW = await window.Tesseract.createWorker(['ita', 'eng'], 1, { logger: m => { if (m.status === 'recognizing text') { const b = document.querySelector('[data-ocr][disabled]'); if (b) b.textContent = 'Leggo… ' + Math.round(m.progress * 100) + '%'; } } });
  return OCRW;
}
const D = s => { const m = String(s).match(/(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{4})/); return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : ''; };
const allDates = t => [...t.matchAll(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/g)].map(m => `${m[3]}-${pad(m[2])}-${pad(m[1])}`).filter(x => +x.slice(0, 4) > 1900 && +x.slice(0, 4) < 2100).sort();
const yy = (s, future) => { if (!/^\d{6}$/.test(s)) return ''; let y = +s.slice(0, 2); const cy = new Date().getFullYear() % 100; y = future ? 2000 + y : (y > cy ? 1900 + y : 2000 + y); return `${y}-${s.slice(2, 4)}-${s.slice(4, 6)}`; };
const cap = s => s.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase()).trim();
function parse(kind, text) {
  const T = text.toUpperCase(), lines = T.split('\n').map(l => l.trim()).filter(Boolean), out = {};
  if (kind === 'targa') { const m = T.replace(/[^A-Z0-9\n ]/g, ' ').match(/\b([A-Z]{2})\s?(\d{3})\s?([A-Z]{2})\b/); if (m) out.targa = m[1] + m[2] + m[3]; }
  if (kind === 'mrz') {
    const mz = lines.map(l => l.replace(/\s/g, '').replace(/[«‹]/g, '<')).filter(l => (l.match(/</g) || []).length >= 3 && l.length >= 25);
    if (mz.length >= 2) {
      const l1 = mz[0], l2 = mz[1], l3 = mz[2] || '';
      const dn = l1.slice(5, 14).replace(/</g, ''); if (dn) out.docNum = dn;
      const b = yy(l2.slice(0, 6).replace(/O/g, '0'), false), e = yy(l2.slice(8, 14).replace(/O/g, '0'), true); if (b) out.nascita = b; if (e) out.docScad = e;
      if (l3) { const [sn, gn] = l3.split('<<'); if (sn) out.cognome = cap(sn.replace(/</g, ' ')); if (gn) out.nome = cap(gn.replace(/</g, ' ')); }
    }
  }
  if (kind === 'id') {
    const after = re => { const i = lines.findIndex(l => re.test(l)); if (i < 0) return ''; const same = lines[i].replace(re, '').replace(/^[\s\/:A-Z]*?(SURNAME|NAME)\b/, '').replace(/[^A-ZÀ-Ü' ]/g, '').trim(); return same.length > 1 ? same : (lines[i + 1] || '').replace(/[^A-ZÀ-Ü' ]/g, '').trim(); };
    const c = after(/COGNOME/), n = after(/^NOME|\bNOME\b(?!.*COGNOME)/); if (c) out.cognome = cap(c); if (n) out.nome = cap(n);
    const ds = allDates(T); if (ds.length) { out.nascita = ds[0]; if (ds.length > 1) out.docScad = ds[ds.length - 1]; }
    const num = T.match(/\b(C[A-Z]\d{5}[A-Z]{2}|[A-Z]{2}\d{7})\b/); if (num) out.docNum = num[1];
  }
  if (kind === 'pat') {
    const f = n => { const l = lines.find(x => new RegExp('^' + n.replace('.', '\\.') + '[\\s.:]').test(x)); return l ? l.replace(new RegExp('^' + n.replace('.', '\\.') + '[\\s.:]*'), '').trim() : ''; };
    const c = f('1.'), n = f('2.'); if (c) out.cognome = cap(c.replace(/[^A-ZÀ-Ü' ]/g, '')); if (n) out.nome = cap(n.replace(/[^A-ZÀ-Ü' ]/g, ''));
    const b = D(f('3.')); if (b) out.nascita = b; const e = D(f('4B.') || f('4B')); if (e) out.patScad = e;
    const num = f('5.').replace(/\s/g, '') || (T.match(/\b([A-Z]{2}\d{7}[A-Z])\b/) || [])[1]; if (num) out.patNum = num;
    const cat = f('9.'); if (cat) out.patCat = cat.replace(/[^A-Z0-9, ]/g, '').trim();
    if (!out.patScad) { const ds = allDates(T); if (ds.length) out.patScad = ds[ds.length - 1]; }
  }
  if (kind === 'pol') {
    const m = T.match(/(?:POLIZZA|POL\.)\s*(?:N[°.O]?\.?\s*)?[:\s]*([A-Z0-9][A-Z0-9\-\/.]{4,})/); if (m) out.polizza = m[1];
    const sc = T.match(/(?:SCADENZA|FINO AL|AL\s|VALIDIT[AÀ][^\n]*AL)\s*[:\s]*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/); if (sc) out.polScad = D(sc[1]); else { const ds = allDates(T); if (ds.length) out.polScad = ds[ds.length - 1]; }
    const co = lines.find(l => /ASSICURAZION|ASSICURA|INSURANCE|\bS\.?P\.?A\b/.test(l) && l.length < 50); if (co) out.compagnia = cap(co.replace(/[^A-ZÀ-Ü0-9.' ]/g, ''));
  }
  return out;
}
async function doOCR(btn) {
  const k = btn.dataset.ocr, w = btn.dataset.who, src = get(btn.dataset.p); if (!src) return;
  btn.disabled = true; btn.textContent = 'Preparo la lettura…';
  try {
    const wk = await ocrWorker(); const { data } = await wk.recognize(src);
    const v = parse(k, data.text || ''); let n = 0;
    for (const [key, val] of Object.entries(v)) if (key in S[w] && val) { S[w][key] = key === 'targa' ? plate(val) : val; n++; }
    save(); render(); toast(n ? `Letti ${n} dati dalla foto: controllali bene.` : 'Non sono riuscito a leggere i dati: prova una foto più nitida o scrivili a mano.');
  } catch (e) { btn.disabled = false; btn.textContent = 'Leggi i dati dalla foto'; toast(navigator.onLine ? 'Lettura non riuscita: scrivi i dati a mano.' : 'La prima lettura richiede la rete: scrivi i dati a mano.'); }
}

/* ---------- posizione ---------- */
function geo() {
  const m = $('#geomsg'); m.textContent = 'Cerco la posizione…';
  if (!navigator.geolocation) { m.textContent = 'Questo telefono non offre il GPS al browser: scrivi il luogo.'; return; }
  navigator.geolocation.getCurrentPosition(async p => {
    S.luogo.lat = p.coords.latitude.toFixed(6); S.luogo.lon = p.coords.longitude.toFixed(6); S.luogo.acc = Math.round(p.coords.accuracy);
    S.dyn.c = null; S.dyn.a = S.dyn.b = null;
    try { const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${S.luogo.lat}&lon=${S.luogo.lon}&accept-language=it&zoom=17`); const j = await r.json(); if (j.display_name && !S.luogo.ind) S.luogo.ind = j.display_name.split(',').slice(0, 4).join(','); } catch (e) {}
    save(); render(); toast(`Posizione rilevata (precisione ${S.luogo.acc} m)`);
  }, err => { m.textContent = err.code === 1 ? 'Permesso di posizione negato: attivalo nelle impostazioni del browser, o scrivi il luogo.' : 'Posizione non disponibile: scrivi il luogo.'; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}
async function geocode() {
  const q = S.luogo.ind.trim(); if (!q) return toast('Scrivi prima il luogo.');
  try { const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=it&accept-language=it&q=${encodeURIComponent(q)}`); const j = await r.json();
    if (!j[0]) return toast('Indirizzo non trovato: prova a scriverlo diversamente.');
    S.luogo.lat = (+j[0].lat).toFixed(6); S.luogo.lon = (+j[0].lon).toFixed(6); S.luogo.acc = ''; S.dyn.c = null; S.dyn.a = S.dyn.b = null; save(); render(); toast('Luogo trovato sulla mappa.');
  } catch (e) { toast('Ricerca non riuscita: serve la rete.'); }
}

/* ---------- mappa dinamica ---------- */
const carSVG = (w, r) => { const col = w === 'A' ? '#7FB0FF' : '#F5C542'; return `<svg class="car" viewBox="-17 -25 34 50" style="transform:rotate(${r}deg)" aria-hidden="true"><rect x="-14" y="-22" width="28" height="44" rx="6" fill="${col}" stroke="#0F1720" stroke-width="2"/><rect x="-10" y="-17" width="20" height="9" rx="2" fill="#0F1720" opacity=".6"/><text x="0" y="12" text-anchor="middle" font-size="15" font-weight="700" font-family="Inter,sans-serif" fill="#0B1220">${w}</text></svg>`; };
function initMap() {
  if (!window.L) { $('#lmap').innerHTML = '<p class="mut" style="padding:16px">Mappa non disponibile senza rete.</p>'; return; }
  const c = S.dyn.c || (S.luogo.lat ? { lat: +S.luogo.lat, lng: +S.luogo.lon } : { lat: 45.0573, lng: 12.0718 });
  const map = L.map('lmap', { zoomControl: true, maxZoom: 20 }).setView(c, S.dyn.z || 19); MAP = map;
  const t = TILES[S.dyn.layer]; L.tileLayer(t.url, { maxNativeZoom: t.max, maxZoom: 20, attribution: t.attr }).addTo(map);
  if (S.dyn.layer === 'sat') L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 20, opacity: .7 }).addTo(map);
  if (S.luogo.lat) L.circleMarker([+S.luogo.lat, +S.luogo.lon], { radius: 5, color: '#fff', weight: 2, fillColor: '#E5484D', fillOpacity: 1 }).addTo(map).bindTooltip('Posizione GPS');
  const place = () => { const p = map.latLngToContainerPoint(map.getCenter()); const a = map.containerPointToLatLng([p.x - 45, p.y + 40]), b = map.containerPointToLatLng([p.x + 45, p.y + 40]); S.dyn.a = { lat: a.lat, lng: a.lng }; S.dyn.b = { lat: b.lat, lng: b.lng }; };
  if (!S.dyn.a || !S.dyn.b) place();
  const icon = w => L.divIcon({ className: '', html: carSVG(w, w === 'A' ? S.dyn.ra : S.dyn.rb), iconSize: [34, 50], iconAnchor: [17, 25] });
  const mk = { A: L.marker(S.dyn.a, { draggable: true, icon: icon('A'), keyboard: true, title: 'Auto A' }).addTo(map), B: L.marker(S.dyn.b, { draggable: true, icon: icon('B'), keyboard: true, title: 'Auto B' }).addTo(map) };
  const upd = () => { const pa = map.latLngToContainerPoint(S.dyn.a), pb = map.latLngToContainerPoint(S.dyn.b); S.dyn.contact = Math.hypot(pa.x - pb.x, pa.y - pb.y) < 46; S.dyn.dist = map.distance(S.dyn.a, S.dyn.b).toFixed(1);
    $('#cmsg').innerHTML = S.dyn.contact ? '<span style="color:var(--ok)">Le auto si toccano: punto d’urto segnato.</span>' : 'Avvicina le due auto nel punto dell’urto.'; save(); };
  for (const w of ['A', 'B']) mk[w].on('drag dragend', e => { const ll = e.target.getLatLng(); S.dyn[w.toLowerCase()] = { lat: ll.lat, lng: ll.lng }; upd(); });
  map.on('moveend zoomend', () => { const cc = map.getCenter(); S.dyn.c = { lat: cc.lat, lng: cc.lng }; S.dyn.z = map.getZoom(); upd(); });
  map._cai = { mk, icon, place, upd }; upd();
}

/* immagine della mappa per il PDF: compone le tessere attorno alle auto */
async function mapImage() {
  const W = 720, H = 540, z = Math.min(19, S.dyn.z || 19);
  const crs = L.CRS.EPSG3857, mid = { lat: (S.dyn.a.lat + S.dyn.b.lat) / 2, lng: (S.dyn.a.lng + S.dyn.b.lng) / 2 };
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#17212C'; x.fillRect(0, 0, W, H);
  const center = crs.latLngToPoint(L.latLng(mid), z), o = { x: center.x - W / 2, y: center.y - H / 2 };
  const url = TILES[S.dyn.layer].url, tiles = [];
  for (let tx = Math.floor(o.x / 256); tx <= Math.floor((o.x + W) / 256); tx++) for (let ty = Math.floor(o.y / 256); ty <= Math.floor((o.y + H) / 256); ty++) tiles.push([tx, ty]);
  let ok = 0;
  await Promise.all(tiles.map(([tx, ty]) => new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { x.drawImage(im, tx * 256 - o.x, ty * 256 - o.y); ok++; res(); }; im.onerror = res; im.src = url.replace('{z}', z).replace('{x}', tx).replace('{y}', ty); setTimeout(res, 8000); })));
  for (const w of ['A', 'B']) { const p = crs.latLngToPoint(L.latLng(S.dyn[w.toLowerCase()]), z); const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(carSVG(w, 0).replace('<svg class="car"', '<svg xmlns="http://www.w3.org/2000/svg" width="34" height="50"')); try { await im.decode(); } catch (e) {} x.save(); x.translate(p.x - o.x, p.y - o.y); x.rotate((w === 'A' ? S.dyn.ra : S.dyn.rb) * Math.PI / 180); x.drawImage(im, -17, -25); x.restore(); }
  x.fillStyle = '#ffffffcc'; x.fillRect(0, H - 22, W, 22); x.fillStyle = '#0F1720'; x.font = '12px sans-serif'; x.fillText((S.dyn.layer === 'sat' ? 'Immagini © Esri' : '© OpenStreetMap') + ` · ${mid.lat.toFixed(6)}, ${mid.lng.toFixed(6)}`, 8, H - 7);
  try { return { img: c.toDataURL('image/jpeg', .82), tiles: ok }; } catch (e) { return null; }
}

/* ---------- firma ---------- */
function sigPad(w) {
  const c = $('#cv-' + w); if (!c || c._ok) return; c._ok = 1;
  const r = c.getBoundingClientRect(), dp = window.devicePixelRatio || 1; c.width = r.width * dp; c.height = r.height * dp;
  const x = c.getContext('2d'); x.scale(dp, dp); x.lineWidth = 2.6; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#14213D'; let on = false; c._n = 0;
  const p = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  c.onpointerdown = e => { on = true; c.setPointerCapture(e.pointerId); const [a, b] = p(e); x.beginPath(); x.moveTo(a, b); };
  c.onpointermove = e => { if (!on) return; const [a, b] = p(e); x.lineTo(a, b); x.stroke(); c._n++; };
  c.onpointerup = c.onpointercancel = () => { on = false; };
}
function sigImg(c) { const o = document.createElement('canvas'); o.width = 420; o.height = Math.round(420 * c.height / c.width); const x = o.getContext('2d'); x.fillStyle = '#F4F7FA'; x.fillRect(0, 0, o.width, o.height); x.drawImage(c, 0, 0, o.width, o.height); return o.toDataURL('image/png'); }
const LOCALOTP = {};
async function sendOtp(w) {
  if (!SERVER) { const code = String(Math.floor(100000 + Math.random() * 900000)); LOCALOTP[w] = code; toast(`Codice di prova per ${nome(w)}: ${code}`, 15000); return; }
  if (!S[w].email) return toast(`Manca l'email di ${nome(w)} (passo Conducente ${w}).`);
  try { await api('otp', { email: S[w].email, nome: nome(w), ruolo: w }); toast(`Codice inviato a ${S[w].email}. Controlla anche lo spam.`, 8000); } catch (e) { toast(e.server ? e.message : 'Invio del codice non riuscito: serve la rete.'); }
}
async function verifyOtp(w) {
  const v = $('#otp-' + w).value.trim(); if (!/^\d{6}$/.test(v)) return toast('Il codice ha 6 cifre.');
  try {
    if (SERVER) { const j = await api('verify', { email: S[w].email, code: v }); S.tok[w] = j.token; }
    else { if (v !== LOCALOTP[w]) return toast(LOCALOTP[w] ? 'Codice errato.' : 'Prima premi «Invia codice».'); S.tok[w] = 'locale'; }
    save(); $('#sw-' + w).hidden = false; sigPad(w); toast('Codice corretto: ora firma nel riquadro.');
  } catch (e) { toast(e.server ? e.message : 'Verifica non riuscita: serve la rete.'); }
}

/* ---------- voce ---------- */
let REC = null;
async function record(btn, w) {
  if (REC) { REC.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    const mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined), parts = [], t0 = Date.now(); REC = mr;
    mr.ondataavailable = e => e.data.size && parts.push(e.data);
    mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); REC = null; const blob = new Blob(parts, { type: mr.mimeType || 'audio/webm' }); const fr = new FileReader(); fr.onload = () => { S.audio[w] = { data: fr.result, type: blob.type, sec: Math.round((Date.now() - t0) / 1000) }; save(); render(); }; fr.readAsDataURL(blob); };
    mr.start(); btn.classList.add('rec'); btn.textContent = 'Stop (max 2 min)'; setTimeout(() => { if (REC === mr) mr.stop(); }, 120000);
  } catch (e) { toast('Microfono non disponibile: concedi il permesso o scrivi il testo.'); }
}
let DICT = null;
function dictate(btn, w) {
  if (DICT) { DICT.stop(); return; }
  const r = new SR(); r.lang = 'it-IT'; r.interimResults = true; r.continuous = true; DICT = r;
  const ta = document.querySelector(`[data-k="dich.${w}"]`); let base = ta.value ? ta.value.trim() + ' ' : '';
  r.onresult = e => { let fin = '', tmp = ''; for (let i = e.resultIndex; i < e.results.length; i++) (e.results[i].isFinal ? (fin += e.results[i][0].transcript) : (tmp += e.results[i][0].transcript)); if (fin) base += fin.trim() + ' '; ta.value = base + tmp; set('dich.' + w, ta.value.trim()); };
  r.onend = () => { DICT = null; btn.classList.remove('rec'); btn.textContent = 'Detta il testo'; };
  r.onerror = e => { if (e.error === 'not-allowed') toast('Permesso microfono negato.'); };
  r.start(); btn.classList.add('rec'); btn.textContent = 'Stop dettatura';
}

/* ---------- PDF ---------- */
async function buildPDF(id, quando) {
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
  const { jsPDF } = window.jspdf, doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true }); let y = 16; const W = 180;
  const line = (t, sz = 10, b = false) => { doc.setFont('helvetica', b ? 'bold' : 'normal'); doc.setFontSize(sz); for (const l of doc.splitTextToSize(String(t), W)) { if (y > 282) { doc.addPage(); y = 16; } doc.text(l, 15, y); y += sz * .45; } };
  line('Constatazione amichevole di incidente', 16, true); line(`Protocollo ${id} · ${new Date(quando).toLocaleString('it-IT')}`, 9); line('Prototipo dimostrativo CAI Smart: documento di prova.', 8); y += 3;
  line('1-5 · Dati generali', 12, true);
  line(`Data e ora: ${S.luogo.data} ${S.luogo.ora}   Luogo: ${S.luogo.ind || '-'} ${S.luogo.lat ? `(GPS ${S.luogo.lat}, ${S.luogo.lon}${S.luogo.acc ? ' ±' + S.luogo.acc + ' m' : ''})` : ''}`);
  line(`Feriti: ${S.safety.feriti ? 'SÌ' : 'no'} · Danni ad altri veicoli/cose: ${S.luogo.altri ? 'sì' : 'no'} · Testimoni: ${S.safety.testimoni ? S.safety.testiTxt || 'sì' : 'no'} · Condizioni: ${S.luogo.meteo.join(', ') || '-'}`);
  if (!S.safety.accordo) line('Dinamica contestata: le dichiarazioni dei conducenti divergono.', 10, true); y += 2;
  for (const w of ['A', 'B']) { const v = S[w]; line(`Veicolo ${w}`, 12, true);
    line(`Conducente: ${nome(w)}, nato/a il ${v.nascita || '-'} · documento ${v.docNum || '-'} (scad. ${v.docScad || '-'})`);
    line(`Patente: ${v.patNum || '-'} cat. ${v.patCat || '-'} scad. ${v.patScad || '-'} · Tel. ${v.tel || '-'} · Email ${v.email || '-'}`); if (v.propDiv) line(`Proprietario: ${v.prop}`);
    line(`Veicolo: ${veicoloLbl(w)} · targa ${plate(v.targa)} · colore ${v.colore || '-'}`); line(`Assicurazione: ${v.compagnia || '-'} · polizza ${v.polizza || '-'} · valida fino al ${v.polScad || '-'}`);
    line(`12 · Circostanze: ${(w === 'A' ? S.dyn.circA : S.dyn.circB).map(n => n + ' ' + CIRC[n - 1]).join('; ') || 'nessuna'}`);
    line(`10-11 · Zone danneggiate: ${(w === 'A' ? S.dmg.zA : S.dmg.zB).join(', ') || '-'} · Foto: ${S.dmg[w].length}`);
    line(`14 · Dichiarazione: ${S.dich[w] || '-'}${S.audio[w] ? ` (vocale allegato, ${S.audio[w].sec} s)` : ''}`); y += 2; }
  if (S.dich.oss) line(`Osservazioni comuni: ${S.dich.oss}`);
  doc.addPage(); y = 16; line('13 · Dinamica sulla mappa', 12, true);
  const mi = S.dyn.a && S.dyn.b ? await mapImage().catch(() => null) : null;
  if (mi) { doc.addImage(mi.img, 'JPEG', 15, y, 180, 135); y += 140; line(`Auto A e B posizionate dai conducenti · distanza tra i centri ${S.dyn.dist || '-'} m`, 8); } else line('Mappa non disponibile.');
  y += 4; line('15 · Firme', 12, true); let sy = y;
  for (const w of ['A', 'B']) { const f = S.firma[w], x0 = w === 'A' ? 15 : 110; doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.text(`Conducente ${w} – ${nome(w)}`, x0, sy + 4); if (f) { doc.addImage(f.img, 'PNG', x0, sy + 6, 85, 30); doc.setFontSize(7.5); doc.text(doc.splitTextToSize(`${f.quando} · codice di verifica ${f.email ? 'inviato a ' + f.email : 'locale'} · firma elettronica semplice (prototipo)`, 85), x0, sy + 40); } }
  y = sy + 50; const ctl = checks().filter(c => c.lv !== 'ok'); if (ctl.length) { line('Annotazioni dei controlli automatici', 11, true); ctl.forEach(c => line(`• ${c.t}: ${c.s}`, 9)); }
  const docs = []; for (const w of ['A', 'B']) for (const [k, l] of [['fotoId', 'documento'], ['fotoPat', 'patente'], ['fotoTarga', 'targa'], ['fotoPol', 'polizza']]) if (S[w][k]) docs.push([S[w][k], `${w} – ${l}`]);
  const grid = (list, title) => list.forEach(([src, lab], i) => { if (i % 4 === 0) { doc.addPage(); y = 16; line(title, 12, true); } const k = i % 4, x0 = 15 + (k % 2) * 92, y0 = y + Math.floor(k / 2) * 118; try { doc.addImage(src, 'JPEG', x0, y0, 88, 110, undefined, 'FAST'); } catch (e) {} doc.setFillColor(255, 255, 255); doc.rect(x0, y0, 30, 7, 'F'); doc.setFontSize(10); doc.setTextColor(0); doc.text(lab, x0 + 2, y0 + 5); });
  for (const w of ['A', 'B']) grid(S.dmg[w].map((s, i) => [s, `${w}${i + 1}`]), `Foto dei danni – veicolo ${w}`);
  grid(docs, 'Foto dei documenti');
  return doc.output('blob');
}
const sha = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
const blobB64 = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); });
let PDFBLOB = null;

/* ---------- invio ---------- */
async function send(btn) {
  btn.disabled = true; btn.textContent = 'Preparo la CAI…';
  try {
    if (SERVER) {
      if (!navigator.onLine) { S.pending = true; save(); render(); return toast('Sei offline: la CAI partirà appena torna la rete.', 7000); }
      const b = await api('begin', { tokens: S.tok });
      btn.textContent = 'Creo il PDF…'; const pdf = await buildPDF(b.id, b.createdAt); PDFBLOB = pdf;
      btn.textContent = 'Invio in corso…';
      const audio = ['A', 'B'].filter(w => S.audio[w]).map(w => ({ name: `vocale-${w}.${/mp4/.test(S.audio[w].type) ? 'm4a' : 'webm'}`, type: S.audio[w].type.split(';')[0], b64: b64(S.audio[w].data) }));
      const data = summaryData();
      const r = await api('submit', { id: b.id, tokens: S.tok, data, pdf: await blobB64(pdf), audio }, 120000);
      S.sent = { id: b.id, quando: r.receivedAt, hash: r.sha256, sentTo: r.sentTo, server: true }; S.pending = null;
    } else {
      const id = 'CAI-' + new Date().getFullYear() + '-' + Math.random().toString(36).slice(2, 8).toUpperCase(), q = new Date().toISOString();
      btn.textContent = 'Creo il PDF…'; const pdf = await buildPDF(id, q); PDFBLOB = pdf;
      S.sent = { id, quando: q, hash: await sha(pdf), sentTo: [], server: false };
    }
    try { await idb.set('pdf', PDFBLOB); } catch (e) {}
    S.step = 13; S.resumeAt = 0; save(); render();
  } catch (e) { console.error(e); btn.disabled = false; btn.textContent = 'Invia la CAI'; toast(e.server ? e.message : (navigator.onLine ? 'Invio non riuscito: riprova.' : 'Sei offline: riprova quando torna la rete.'), 7000); if (!navigator.onLine) { S.pending = true; save(); } }
}
function summaryData() {
  const v = w => { const x = { ...S[w] }; for (const k of ['fotoId', 'fotoIdR', 'fotoPat', 'fotoTarga', 'fotoAuto', 'fotoPol']) x[k] = !!x[k]; return x; };
  return { luogo: S.luogo, sicurezza: S.safety, A: v('A'), B: v('B'), dinamica: { ...S.dyn }, danni: { A: S.dmg.A.length, B: S.dmg.B.length, zoneA: S.dmg.zA, zoneB: S.dmg.zB }, dichiarazioni: S.dich, firme: { A: S.firma.A && { quando: S.firma.A.quando, email: S.firma.A.email }, B: S.firma.B && { quando: S.firma.B.quando, email: S.firma.B.email } }, controlli: checks().filter(c => c.lv !== 'ok') };
}
async function pdfBlob() { if (PDFBLOB) return PDFBLOB; try { PDFBLOB = await idb.get('pdf'); } catch (e) {} return PDFBLOB; }
async function sharePDF() {
  const b = await pdfBlob(); if (!b) return toast('PDF non trovato su questo telefono.');
  const f = new File([b], `${S.sent.id}.pdf`, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: 'Constatazione amichevole ' + S.sent.id, text: `CAI ${S.sent.id} – ${S.luogo.data} ${S.luogo.ora}` }); } catch (e) {} }
  else downloadPDF();
}
async function downloadPDF() { const b = await pdfBlob(); if (!b) return toast('PDF non trovato su questo telefono.'); const u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = `${S.sent.id}.pdf`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000); }

/* ---------- eventi ---------- */
app.addEventListener('click', async e => {
  const t = e.target.closest('button,[data-go]'); if (!t) return; const d = t.dataset;
  if (d.go) return go(+d.go);
  if (d.set) { set(d.set, JSON.parse(d.v)); return render(); }
  if (d.tog) { const a = get(d.tog), i = a.indexOf(d.v); i < 0 ? a.push(d.v) : a.splice(i, 1); save(); return render(); }
  if (d.ocr) return doOCR(t);
  if (d.layer) { S.dyn.layer = d.layer; save(); return render(); }
  if (d.rot) { S.dyn[d.rot] = (S.dyn[d.rot] + +d.d + 360) % 360; save(); if (MAP) { const w = d.rot === 'ra' ? 'A' : 'B'; MAP._cai.mk[w].setIcon(MAP._cai.icon(w)); } return; }
  if (t.id === 'recenter' && MAP) { MAP._cai.place(); MAP._cai.mk.A.setLatLng(S.dyn.a); MAP._cai.mk.B.setLatLng(S.dyn.b); MAP._cai.upd(); return; }
  if (d.delph) { S.dmg[d.delph].splice(+d.i, 1); save(); return render(); }
  if (d.otp) return sendOtp(d.otp);
  if (d.ver) return verifyOtp(d.ver);
  if (d.clear) { const c = $('#cv-' + d.clear); c._ok = 0; sigPad(d.clear); return; }
  if (d.sign) { const c = $('#cv-' + d.sign); if (!c._n || c._n < 8) return toast('Firma nel riquadro prima di confermare.'); const q = new Date(); S.firma[d.sign] = { img: sigImg(c), quando: q.toLocaleDateString('it-IT') + ' ' + q.toLocaleTimeString('it-IT'), ts: q.toISOString(), email: SERVER ? S[d.sign].email : '' }; save(); return render(); }
  if (d.unsign) { S.firma[d.unsign] = null; S.tok[d.unsign] = null; save(); return render(); }
  if (d.rec) return record(t, d.rec);
  if (d.dict) return dictate(t, d.dict);
  if (d.delaudio) { S.audio[d.delaudio] = null; save(); return render(); }
  if (t.id === 'geo') return geo();
  if (t.id === 'geocode') return geocode();
  if (t.id === 'send') return send(t);
  if (t.id === 'share') return sharePDF();
  if (t.id === 'dl') return downloadPDF();
  if (t.id === 'new') { const sent = S.sent; S = fresh(); S.sent = sent; PDFBLOB = null; save(); return render(); }
  if (t.id === 'instbtn' && window._bip) { window._bip.prompt(); }
});
app.addEventListener('input', e => { const k = e.target.dataset.k; if (k && e.target.type !== 'checkbox') set(k, e.target.value); });
app.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.k && t.type === 'checkbox') { set(d.k, t.checked); if (d.r) render(); return; }
  if (d.arr) { const a = get(d.arr), v = +t.value, i = a.indexOf(v); t.checked ? (i < 0 && a.push(v)) : (i >= 0 && a.splice(i, 1)); a.sort((x, y) => x - y); save(); return; }
  if (d.photo && t.files[0]) { try { set(d.photo, await shrink(t.files[0], 1600, .8)); render(); } catch (err) { toast('Foto non leggibile.'); } return; }
  if (d.dmg && t.files.length) { for (const f of t.files) { try { S.dmg[d.dmg].push(await shrink(f, 1280, .7)); } catch (err) {} } save(); render(); }
});

/* ---------- rete, installazione, avvio ---------- */
const netUI = () => { $('#net').hidden = navigator.onLine; };
addEventListener('online', () => { netUI(); if (S.pending && S.step === 12) { toast('Rete tornata: invio la CAI.'); const b = $('#send'); if (b) send(b); } });
addEventListener('offline', netUI);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); window._bip = e; if (S.step === 0) installHint(); });
function installHint() {
  const el = $('#inst'); if (!el) return;
  if (matchMedia('(display-mode: standalone)').matches) { el.textContent = ''; return; }
  if (window._bip) el.innerHTML = '<button class="sec" id="instbtn">Installa l\'app sul telefono</button>';
  else if (/iPhone|iPad/.test(navigator.userAgent)) el.textContent = 'Per installarla su iPhone: tasto Condividi di Safari › «Aggiungi alla schermata Home».';
  else el.textContent = 'Per installarla: menu del browser › «Installa app» o «Aggiungi a schermata Home».';
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
(async () => {
  try { const x = await idb.get('draft'); if (x && x.A) { S = Object.assign(fresh(), x); S.step = 0; } } catch (e) {}
  if (S.firma && (!S.firma.A || !S.firma.B)) S.tok = S.tok || { A: null, B: null };
  netUI(); render();
})();
})();
