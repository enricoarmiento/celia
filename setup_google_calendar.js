// ═══════════════════════════════════════════════════════════════════════════
// Setup Google Calendar OAuth — Autorizzazione interattiva
// Esegui: npm run setup-calendar
// ═══════════════════════════════════════════════════════════════════════════

import { google } from 'googleapis';
import { createServer } from 'http';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const CREDENTIALS_PATH = join(__dirname, 'google_credentials.json');
const TOKENS_PATH = join(__dirname, 'google_tokens.json');
const OAUTH_PORT = 3001;
const REDIRECT_URI = `http://localhost:${OAUTH_PORT}/oauth/callback`;

const SCOPES = ['https://www.googleapis.com/auth/calendar'];

console.log(`
╔═══════════════════════════════════════════════════════════╗
║  📅 Setup Google Calendar — Screening Medico             ║
╠═══════════════════════════════════════════════════════════╣
║                                                           ║
║  Questo script configura l'accesso a Google Calendar      ║
║  per la ripianificazione automatica delle visite.         ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
`);

// ─── Step 1: Verifica credenziali ─────────────────────────────────────────

if (!existsSync(CREDENTIALS_PATH)) {
  console.log(`
❌ File google_credentials.json non trovato!

📋 Segui questi passi per crearlo:

  1. Vai su https://console.cloud.google.com/
  2. Crea un progetto (o seleziona uno esistente)
  3. Vai su "API e servizi" → "Libreria"
  4. Cerca "Google Calendar API" e abilitala
  5. Vai su "API e servizi" → "Credenziali"
  6. Clicca "+ CREA CREDENZIALI" → "ID client OAuth"
  7. Tipo di applicazione: "App desktop"
  8. Scarica il file JSON
  9. Rinominalo "google_credentials.json"
  10. Copialo nella cartella: ${__dirname}

Poi riesegui: npm run setup-calendar
`);
  process.exit(1);
}

// ─── Step 2: Leggi credenziali ────────────────────────────────────────────

const creds = JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf-8'));
const { client_id, client_secret } = creds.installed || creds.web || {};

if (!client_id || !client_secret) {
  console.log('❌ Il file google_credentials.json non contiene client_id e client_secret validi.');
  process.exit(1);
}

console.log(`✅ Credenziali trovate`);
console.log(`   Client ID: ${client_id.substring(0, 30)}...`);

// ─── Step 3: Genera URL di autorizzazione ─────────────────────────────────

const oAuth2Client = new google.auth.OAuth2(client_id, client_secret, REDIRECT_URI);

const authUrl = oAuth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: SCOPES,
  prompt: 'consent', // Forza il refresh token
});

console.log(`
🔗 Apri questo link nel browser per autorizzare l'accesso:

   ${authUrl}

⏳ In attesa dell'autorizzazione su http://localhost:${OAUTH_PORT}...
`);

// ─── Step 4: Server temporaneo per ricevere il callback OAuth ─────────────

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${OAUTH_PORT}`);

  if (url.pathname === '/oauth/callback') {
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');

    if (error) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`
        <html><body style="font-family:sans-serif;text-align:center;padding:60px;">
          <h1>❌ Autorizzazione negata</h1>
          <p>${error}</p>
          <p>Puoi chiudere questa finestra.</p>
        </body></html>
      `);
      console.log(`\n❌ Autorizzazione negata: ${error}`);
      server.close();
      process.exit(1);
    }

    if (!code) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`
        <html><body style="font-family:sans-serif;text-align:center;padding:60px;">
          <h1>❌ Codice di autorizzazione mancante</h1>
          <p>Puoi chiudere questa finestra e riprovare.</p>
        </body></html>
      `);
      server.close();
      process.exit(1);
    }

    try {
      // Scambia il codice per i tokens
      const { tokens } = await oAuth2Client.getToken(code);
      writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2));

      oAuth2Client.setCredentials(tokens);

      // Verifica accesso al calendario
      const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
      const calList = await calendar.calendarList.list();
      const primaryCal = calList.data.items.find(c => c.primary) || calList.data.items[0];

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`
        <html><body style="font-family:sans-serif;text-align:center;padding:60px;background:#0f172a;color:#e2e8f0;">
          <h1 style="color:#22c55e;">✅ Autorizzazione completata!</h1>
          <p style="font-size:18px;">Google Calendar collegato con successo.</p>
          <p style="color:#94a3b8;">Calendario: ${primaryCal?.summary || 'Principale'}</p>
          <p style="color:#64748b;margin-top:30px;">Puoi chiudere questa finestra.</p>
        </body></html>
      `);

      console.log(`
╔═══════════════════════════════════════════════════════════╗
║  ✅ GOOGLE CALENDAR CONFIGURATO!                         ║
╠═══════════════════════════════════════════════════════════╣
║                                                           ║
║  Calendario: ${(primaryCal?.summary || 'Principale').padEnd(39)}║
║  Tokens salvati in: google_tokens.json                    ║
║                                                           ║
║  Il sistema può ora:                                      ║
║  • Cercare slot disponibili                               ║
║  • Creare nuovi appuntamenti                              ║
║  • Ripianificare visite cancellate                        ║
║                                                           ║
║  Riavvia il server: npm start                             ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
`);

    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`
        <html><body style="font-family:sans-serif;text-align:center;padding:60px;">
          <h1>❌ Errore</h1>
          <p>${err.message}</p>
        </body></html>
      `);
      console.error('❌ Errore scambio token:', err.message);
    }

    setTimeout(() => {
      server.close();
      process.exit(0);
    }, 2000);
  }
});

server.listen(OAUTH_PORT, () => {
  // Auto-open the URL nei sistemi supportati
  import('child_process').then(({ exec }) => {
    const cmd = process.platform === 'darwin' ? 'open' :
                process.platform === 'win32' ? 'start' : 'xdg-open';
    exec(`${cmd} "${authUrl}"`);
  });
});
