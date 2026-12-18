// CAI Smart – funzione server: codici di firma via email, protocollo, archivio e invio della CAI in PDF.
// Segreti richiesti (Supabase › Edge Functions › Secrets):
//   GMAIL_USER          indirizzo Gmail che spedisce
//   GMAIL_APP_PASSWORD  password per le app di Google (non la password normale)
//   INSURER_A_EMAIL     destinatario "compagnia A" (demo)  – facoltativo, altrimenti GMAIL_USER
//   INSURER_B_EMAIL     destinatario "compagnia B" (demo)  – facoltativo, altrimenti GMAIL_USER
//   OTP_SECRET          stringa casuale per firmare i token – facoltativo
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const env = (k: string) => Deno.env.get(k) ?? "";
const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
const SECRET = env("OTP_SECRET") || env("SUPABASE_SERVICE_ROLE_KEY");
const GU = env("GMAIL_USER").trim(), GP = env("GMAIL_APP_PASSWORD").replace(/\s/g, "");
const INS = { A: env("INSURER_A_EMAIL") || GU, B: env("INSURER_B_EMAIL") || GU };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (m: string, status = 400) => json({ error: m }, status);
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (d: Uint8Array | string) => hex(await crypto.subtle.digest("SHA-256", typeof d === "string" ? enc.encode(d) : d));
async function hmac(msg: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
async function makeToken(email: string) { const exp = Date.now() + 3 * 3600e3; return btoa(`${email}|${exp}|${await hmac(email + "|" + exp)}`); }
async function readToken(t: unknown): Promise<string | null> {
  try { const [email, exp, sig] = atob(String(t)).split("|"); if (+exp < Date.now()) return null; return sig === await hmac(email + "|" + exp) ? email : null; } catch { return null; }
}
const b64bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
// Oggetto email solo ASCII e corto: evita intestazioni spezzate male
const subj = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7E]/g, "").slice(0, 70);
const escH = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

async function mail(to: string[], subject: string, text: string, html: string, attachments: { filename: string; content: Uint8Array; contentType: string }[] = []) {
  if (!GU || !GP) throw new Error("Invio email non configurato (mancano GMAIL_USER / GMAIL_APP_PASSWORD).");
  const c = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: GU, password: GP } } });
  try {
    await c.send({ from: `CAI Smart <${GU}>`, to, subject: subj(subject), content: text, html,
      attachments: attachments.map((a) => ({ filename: a.filename, content: a.content, encoding: "binary" as const, contentType: a.contentType })) });
  } finally { await c.close(); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("Metodo non consentito", 405);
  let body: Record<string, any>;
  try { body = await req.json(); } catch { return fail("Richiesta non valida"); }
  try {
    switch (body.action) {
      case "otp": return await otp(body);
      case "verify": return await verify(body);
      case "begin": return await begin(body);
      case "submit": return await submit(body);
      default: return fail("Azione sconosciuta");
    }
  } catch (e) {
    console.error(e);
    return fail(e instanceof Error ? e.message : "Errore del server", 500);
  }
});

async function otp(b: Record<string, any>) {
  const email = String(b.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return fail("Email non valida");
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const { count: perMail } = await sb.from("cai_otp").select("id", { count: "exact", head: true }).eq("email", email).gte("created_at", hourAgo);
  if ((perMail ?? 0) >= 5) return fail("Troppi codici richiesti per questa email: riprova tra un'ora.", 429);
  const { count: all } = await sb.from("cai_otp").select("id", { count: "exact", head: true }).gte("created_at", hourAgo);
  if ((all ?? 0) >= 80) return fail("Servizio momentaneamente occupato: riprova più tardi.", 429);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000);
  const { data: ins } = await sb.from("cai_otp").insert({ email, code_hash: await sha256(code + "|" + email + "|" + SECRET), expires_at: new Date(Date.now() + 15 * 60e3).toISOString() }).select("id").single();
  const nome = escH(b.nome);
  try { await mail([email], `Codice CAI: ${code}`,
    `Ciao ${b.nome || ""},\n\nil tuo codice per firmare la constatazione amichevole (veicolo ${b.ruolo || ""}) è: ${code}\nVale 15 minuti.\n\nSe non stai compilando una CAI, ignora questa email.\n\nCAI Smart – prototipo dimostrativo`,
    `<p>Ciao ${nome},</p><p>il tuo codice per firmare la constatazione amichevole (veicolo ${escH(b.ruolo)}) è:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>Vale 15 minuti. Se non stai compilando una CAI, ignora questa email.</p><p style="color:#667">CAI Smart – prototipo dimostrativo</p>`); }
  catch (e) { if (ins?.id) await sb.from("cai_otp").delete().eq("id", ins.id); throw e; }
  return json({ ok: true });
}

async function verify(b: Record<string, any>) {
  const email = String(b.email || "").trim().toLowerCase(), code = String(b.code || "").trim();
  const { data } = await sb.from("cai_otp").select("*").eq("email", email).eq("used", false).gte("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1);
  const row = data?.[0];
  if (!row) return fail("Codice scaduto o mai richiesto: premi «Invia codice».");
  if (row.tries >= 5) return fail("Troppi tentativi: richiedi un nuovo codice.");
  if (row.code_hash !== await sha256(code + "|" + email + "|" + SECRET)) {
    await sb.from("cai_otp").update({ tries: row.tries + 1 }).eq("id", row.id);
    return fail("Codice errato.");
  }
  await sb.from("cai_otp").update({ used: true }).eq("id", row.id);
  return json({ token: await makeToken(email), email });
}

async function signers(tokens: Record<string, unknown>) {
  const a = await readToken(tokens?.A), bb = await readToken(tokens?.B);
  if (!a || !bb) throw new Error("Firme non verificate o scadute: rifate la verifica del codice.");
  if (a === bb) throw new Error("I due conducenti devono firmare con email diverse.");
  return { a, b: bb };
}

async function begin(b: Record<string, any>) {
  const s = await signers(b.tokens);
  const { data: id, error } = await sb.rpc("cai_new_id");
  if (error || !id) throw new Error("Protocollo non disponibile");
  const createdAt = new Date().toISOString();
  const { error: e2 } = await sb.from("cai_pratiche").insert({ id, created_at: createdAt, email_a: s.a, email_b: s.b });
  if (e2) throw e2;
  return json({ id, createdAt });
}

async function submit(b: Record<string, any>) {
  const s = await signers(b.tokens);
  const { data: row } = await sb.from("cai_pratiche").select("*").eq("id", b.id).single();
  if (!row) return fail("Pratica non trovata");
  if (row.status === "sent") return fail("Questa CAI è già stata inviata");
  if (row.email_a !== s.a || row.email_b !== s.b) return fail("Firmatari diversi da quelli della pratica");
  const pdf = b64bytes(String(b.pdf || ""));
  if (pdf.length < 1000 || pdf.length > 18e6) return fail("PDF mancante o troppo grande");
  const hash = await sha256(pdf);
  const path = `${row.id}/${row.id}.pdf`;
  const up = await sb.storage.from("cai").upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) throw up.error;
  const att = [{ filename: `${row.id}.pdf`, content: pdf, contentType: "application/pdf" }];
  for (const a of (Array.isArray(b.audio) ? b.audio.slice(0, 2) : [])) {
    const bytes = b64bytes(String(a.b64 || ""));
    if (bytes.length && bytes.length < 6e6) { att.push({ filename: String(a.name || "vocale.webm").replace(/[^\w.\-]/g, ""), content: bytes, contentType: String(a.type || "audio/webm") }); await sb.storage.from("cai").upload(`${row.id}/${a.name}`, bytes, { contentType: a.type, upsert: true }); }
  }
  const d = b.data || {}, L = d.luogo || {}, A = d.A || {}, B = d.B || {};
  const receivedAt = new Date().toISOString();
  const quando = new Date(receivedAt).toLocaleString("it-IT", { timeZone: "Europe/Rome" });
  const righe = [
    `Protocollo: ${row.id}`, `Ricevuta: ${quando}`, `Sinistro: ${L.data || ""} ${L.ora || ""} – ${L.ind || ""} ${L.lat ? `(GPS ${L.lat}, ${L.lon})` : ""}`,
    `Veicolo A: ${A.targa || ""} – ${A.nome || ""} ${A.cognome || ""} – ${A.compagnia || ""} pol. ${A.polizza || ""}`,
    `Veicolo B: ${B.targa || ""} – ${B.nome || ""} ${B.cognome || ""} – ${B.compagnia || ""} pol. ${B.polizza || ""}`,
    `Firmata da: ${s.a} (A) e ${s.b} (B), con codice di verifica via email`, `Impronta SHA-256 del PDF: ${hash}`,
  ];
  const text = righe.join("\n") + "\n\nIn allegato la constatazione amichevole firmata in PDF" + (att.length > 1 ? " e i messaggi vocali." : ".") + "\n\nCAI Smart – prototipo dimostrativo: messaggio di prova.";
  const html = `<h2 style="font-family:sans-serif">Constatazione amichevole ${escH(row.id)}</h2><table style="font-family:sans-serif;font-size:14px">${righe.map((r) => { const i = r.indexOf(": "); return `<tr><td style="color:#667;padding:2px 12px 2px 0">${escH(r.slice(0, i))}</td><td>${escH(r.slice(i + 2))}</td></tr>`; }).join("")}</table><p style="font-family:sans-serif">In allegato il PDF firmato.</p><p style="font-family:sans-serif;color:#667">CAI Smart – prototipo dimostrativo: messaggio di prova.</p>`;
  const insurers = [...new Set([INS.A, INS.B])].filter(Boolean);
  await mail(insurers, `[${row.id}] Nuova CAI - ${A.targa || ""} / ${B.targa || ""}`, text, html, att);
  await mail([s.a, s.b], `Copia della tua CAI ${row.id}`, "Copia per il conducente.\n\n" + text, "<p style=\"font-family:sans-serif\">Copia per il conducente.</p>" + html, att);
  await sb.from("cai_pratiche").update({ status: "sent", data: d, pdf_path: path, pdf_sha256: hash, sent_at: receivedAt }).eq("id", row.id);
  const sentTo = [
    { ruolo: "Compagnia veicolo A (demo)", email: INS.A }, { ruolo: "Compagnia veicolo B (demo)", email: INS.B },
    { ruolo: "Conducente A", email: s.a }, { ruolo: "Conducente B", email: s.b },
  ];
  return json({ id: row.id, receivedAt, sha256: hash, sentTo });
}
