// ═══════════════════════════════════════════════════════════════════════════
// Google Calendar Integration — Ripianificazione Visite Mediche
// ═══════════════════════════════════════════════════════════════════════════

import { google } from 'googleapis';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const TOKENS_PATH = join(__dirname, 'google_tokens.json');
const CREDENTIALS_PATH = join(__dirname, 'google_credentials.json');

// ─── OAuth2 Setup ─────────────────────────────────────────────────────────

function getOAuth2Client() {
  if (!existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      'File google_credentials.json non trovato.\n' +
      'Scaricalo da Google Cloud Console → API & Services → Credentials → OAuth 2.0 Client IDs'
    );
  }

  const creds = JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf-8'));
  const { client_id, client_secret, redirect_uris } = creds.installed || creds.web || {};

  if (!client_id || !client_secret) {
    throw new Error('Credenziali OAuth non valide nel file google_credentials.json');
  }

  const redirectUri = redirect_uris?.[0] || 'http://localhost:3001/oauth/callback';
  const oAuth2Client = new google.auth.OAuth2(client_id, client_secret, redirectUri);

  // Carica tokens se esistono
  if (existsSync(TOKENS_PATH)) {
    const tokens = JSON.parse(readFileSync(TOKENS_PATH, 'utf-8'));
    oAuth2Client.setCredentials(tokens);

    // Auto-refresh token
    oAuth2Client.on('tokens', (newTokens) => {
      const existing = JSON.parse(readFileSync(TOKENS_PATH, 'utf-8'));
      const updated = { ...existing, ...newTokens };
      writeFileSync(TOKENS_PATH, JSON.stringify(updated, null, 2));
      console.log('🔄 Google token aggiornato automaticamente');
    });
  }

  return oAuth2Client;
}

function getCalendar() {
  const auth = getOAuth2Client();
  return google.calendar({ version: 'v3', auth });
}

// ─── Check se l'autenticazione è configurata ──────────────────────────────

export function isGoogleCalendarConfigured() {
  return existsSync(CREDENTIALS_PATH) && existsSync(TOKENS_PATH);
}

// ─── Trova slot disponibili in una data ────────────────────────────────────

export async function getAvailableSlots(date, calendarId = 'primary') {
  const calendar = getCalendar();

  // Inizio e fine del giorno richiesto
  const dayStart = new Date(date);
  dayStart.setHours(8, 0, 0, 0); // Dalle 8:00
  const dayEnd = new Date(date);
  dayEnd.setHours(18, 0, 0, 0); // Alle 18:00

  // Prendi tutti gli eventi del giorno
  const response = await calendar.events.list({
    calendarId,
    timeMin: dayStart.toISOString(),
    timeMax: dayEnd.toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
  });

  const events = response.data.items || [];
  const busySlots = events.map(e => ({
    start: new Date(e.start.dateTime || e.start.date),
    end: new Date(e.end.dateTime || e.end.date),
  }));

  // Genera slot disponibili (ogni 30 minuti)
  const available = [];
  for (let hour = 8; hour < 18; hour++) {
    for (let min = 0; min < 60; min += 30) {
      const slotStart = new Date(date);
      slotStart.setHours(hour, min, 0, 0);
      const slotEnd = new Date(slotStart);
      slotEnd.setMinutes(slotEnd.getMinutes() + 30);

      const isBusy = busySlots.some(
        b => slotStart < b.end && slotEnd > b.start
      );

      if (!isBusy) {
        available.push({
          start: slotStart.toISOString(),
          end: slotEnd.toISOString(),
          display: `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
        });
      }
    }
  }

  return available;
}

// ─── Crea un nuovo evento (visita ripianificata) ──────────────────────────

export async function createAppointment({
  patientName,
  specialty,
  hospitalName,
  hospitalAddress,
  dateTime, // ISO string
  durationMinutes = 30,
  notes = '',
  calendarId = 'primary',
}) {
  const calendar = getCalendar();

  const startDate = new Date(dateTime);
  const endDate = new Date(startDate);
  endDate.setMinutes(endDate.getMinutes() + durationMinutes);

  const event = {
    summary: `🏥 Visita ${specialty} — ${patientName}`,
    description: [
      `Paziente: ${patientName}`,
      `Specialità: ${specialty}`,
      `Struttura: ${hospitalName}`,
      '',
      '--- Note dallo screening telefonico ---',
      notes,
      '',
      '⚠️ Visita ripianificata tramite screening telefonico AI',
    ].join('\n'),
    location: hospitalAddress || hospitalName,
    start: {
      dateTime: startDate.toISOString(),
      timeZone: 'Europe/Rome',
    },
    end: {
      dateTime: endDate.toISOString(),
      timeZone: 'Europe/Rome',
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 60 },
        { method: 'popup', minutes: 1440 }, // 24h prima
      ],
    },
    colorId: '9', // Blueberry — distingue le visite ripianificate
  };

  const response = await calendar.events.insert({
    calendarId,
    resource: event,
  });

  console.log(`   📅 Evento creato: ${response.data.htmlLink}`);
  return {
    eventId: response.data.id,
    htmlLink: response.data.htmlLink,
    start: response.data.start.dateTime,
    end: response.data.end.dateTime,
  };
}

// ─── Cancella un evento esistente ──────────────────────────────────────────

export async function cancelAppointment(eventId, calendarId = 'primary') {
  const calendar = getCalendar();
  await calendar.events.delete({ calendarId, eventId });
  console.log(`   🗑️ Evento ${eventId} cancellato dal calendario`);
}

// ─── Cerca un evento per nome paziente e data ─────────────────────────────

export async function findAppointment(patientName, date, calendarId = 'primary') {
  const calendar = getCalendar();

  const dayStart = new Date(date);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(date);
  dayEnd.setHours(23, 59, 59, 999);

  const response = await calendar.events.list({
    calendarId,
    timeMin: dayStart.toISOString(),
    timeMax: dayEnd.toISOString(),
    q: patientName,
    singleEvents: true,
  });

  return response.data.items || [];
}

// ─── Ripianifica: cancella vecchio + crea nuovo ───────────────────────────

export async function rescheduleAppointment({
  patientName,
  specialty,
  hospitalName,
  hospitalAddress,
  originalDate,
  newDateTime,
  durationMinutes = 30,
  notes = '',
  calendarId = 'primary',
}) {
  console.log(`\n📅 [Google Calendar] Ripianificazione visita per ${patientName}`);
  console.log(`   📆 Data originale: ${originalDate}`);
  console.log(`   📆 Nuova data: ${newDateTime}`);

  // 1. Cerca e cancella l'evento originale (se esiste)
  try {
    const existing = await findAppointment(patientName, originalDate, calendarId);
    if (existing.length > 0) {
      await cancelAppointment(existing[0].id, calendarId);
      console.log(`   ✅ Evento originale cancellato`);
    } else {
      console.log(`   ℹ️ Nessun evento originale trovato (verrà solo creato il nuovo)`);
    }
  } catch (err) {
    console.log(`   ⚠️ Impossibile cancellare evento originale: ${err.message}`);
  }

  // 2. Crea il nuovo evento
  const newEvent = await createAppointment({
    patientName,
    specialty,
    hospitalName,
    hospitalAddress,
    dateTime: newDateTime,
    durationMinutes,
    notes,
    calendarId,
  });

  console.log(`   ✅ Visita ripianificata con successo!`);
  return newEvent;
}

// ─── Export OAuth client per il setup ──────────────────────────────────────

export { getOAuth2Client, TOKENS_PATH, CREDENTIALS_PATH };
