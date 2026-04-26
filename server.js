// ═══════════════════════════════════════════════════════════════════════════
// RETELL AI — Medical Screening Voice Agent Backend
// Server Express per gestione chiamate outbound e webhook
// ═══════════════════════════════════════════════════════════════════════════

import 'dotenv/config';
import express from 'express';
import Retell from 'retell-sdk';
import { randomUUID } from 'crypto';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { isGoogleCalendarConfigured, rescheduleAppointment, createAppointment } from './google_calendar.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ─── Configuration ────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
const RETELL_API_KEY = process.env.RETELL_API_KEY;
const FROM_NUMBER = process.env.FROM_NUMBER;
const CUP_TRANSFER_NUMBER = process.env.CUP_TRANSFER_NUMBER || '+390000000000';
const DATA_DIR = process.env.DATA_DIR || './call_reports';

if (!RETELL_API_KEY) {
  console.error('❌ RETELL_API_KEY mancante nel file .env');
  process.exit(1);
}

// Crea la directory per i report se non esiste
const reportsDir = join(__dirname, DATA_DIR);
if (!existsSync(reportsDir)) {
  mkdirSync(reportsDir, { recursive: true });
}

// ─── Initialize Retell Client ─────────────────────────────────────────────────

const retellClient = new Retell({ apiKey: RETELL_API_KEY });

// ─── Express Server ───────────────────────────────────────────────────────────

const app = express();

// Middleware per il parsing del body
// NOTA: Il webhook Retell richiede il raw body per la verifica della firma
app.use('/webhook/retell', express.raw({ type: 'application/json' }));
app.use(express.json());

// Serve la pagina di test Web Call
app.use(express.static(join(__dirname, 'public')));

// ─── In-Memory Call Registry ──────────────────────────────────────────────────
// Registro chiamate in corso (in produzione usare Redis o DB)

const callRegistry = new Map();

// ═══════════════════════════════════════════════════════════════════════════
// API ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════

// ─── Health Check ─────────────────────────────────────────────────────────────

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'retell-medical-screening',
    timestamp: new Date().toISOString(),
    activeCallsCount: callRegistry.size,
  });
});

// ─── 0. Web Call (test dal browser — NESSUN NUMERO DI TELEFONO) ──────────────
// POST /api/call/web
// Body: { patientName, hospitalName, specialty, appointmentDate, ... }
// Restituisce access_token per il client JS nel browser

app.post('/api/call/web', async (req, res) => {
  try {
    const {
      patientName,
      hospitalName,
      specialty,
      appointmentDate,
      appointmentTime,
      hospitalAddress,
      agentId,
      agentType,  // 'standard' o 'flow'
      gender,     // 'M' o 'F'
    } = req.body;

    const patientTitle = gender === 'F' ? 'Signora' : 'Signor';

    // Leggi agentId dal deployment_info.json se non fornito
    let resolvedAgentId = agentId;
    if (!resolvedAgentId) {
      const deployPath = join(__dirname, 'deployment_info.json');
      if (existsSync(deployPath)) {
        const deployInfo = JSON.parse(readFileSync(deployPath, 'utf-8'));
        // Scegli l'agent giusto in base al tipo richiesto
        if (agentType === 'flow' && deployInfo.flow_agent_id) {
          resolvedAgentId = deployInfo.flow_agent_id;
          console.log(`   🔀 Usando agente Conversational Flow`);
        } else {
          resolvedAgentId = deployInfo.agent_id;
          console.log(`   📝 Usando agente Standard`);
        }
      }
    }

    if (!resolvedAgentId) {
      return res.status(400).json({
        error: 'agent_id non trovato. Esegui prima: npm run setup',
      });
    }

    const dynamicVariables = {
      patient_name: patientName || 'Paziente',
      patient_title: patientTitle,
      hospital_name: hospitalName || 'Ospedale San Raffaele',
      specialty: specialty || 'Ortopedia',
      appointment_date: appointmentDate || '28 aprile 2026',
      appointment_time: appointmentTime || '10:30',
      hospital_address: hospitalAddress || 'Via Roma 123, Milano',
      cup_transfer_number: CUP_TRANSFER_NUMBER,
    };

    const trackingId = randomUUID();

    console.log(`\n🌐 Avvio Web Call (browser)`);
    console.log(`   📋 Paziente: ${patientName || 'Test'}`);
    console.log(`   🤖 Agent: ${resolvedAgentId}`);

    const webCallResponse = await retellClient.call.createWebCall({
      agent_id: resolvedAgentId,
      retell_llm_dynamic_variables: dynamicVariables,
      metadata: {
        tracking_id: trackingId,
        patient_name: patientName || 'Test',
        hospital_name: hospitalName || 'Ospedale San Raffaele',
        specialty: specialty || 'Ortopedia',
        appointment_date: appointmentDate || '28 aprile 2026',
        appointment_time: appointmentTime || '10:30',
        call_type: 'web_call',
        created_at: new Date().toISOString(),
      },
    });

    console.log(`   ✅ Web Call creata: ${webCallResponse.call_id}`);
    console.log(`   🔑 Access Token: ${webCallResponse.access_token?.substring(0, 20)}...`);

    // Registra nel registry
    callRegistry.set(webCallResponse.call_id, {
      trackingId,
      callId: webCallResponse.call_id,
      status: 'registered',
      type: 'web_call',
      patientName: patientName || 'Test',
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({
      success: true,
      access_token: webCallResponse.access_token,
      call_id: webCallResponse.call_id,
      tracking_id: trackingId,
    });
  } catch (error) {
    console.error('❌ Errore Web Call:', error.message);
    res.status(500).json({
      error: 'Errore durante la creazione della Web Call',
      details: error.message,
    });
  }
});

// ─── 1. Avvia una chiamata outbound ───────────────────────────────────────────
// POST /api/call/outbound
// Body: { patientName, hospitalName, specialty, appointmentDate,
//         appointmentTime, hospitalAddress, toNumber }

app.post('/api/call/outbound', async (req, res) => {
  try {
    const {
      patientName,
      hospitalName,
      specialty,
      appointmentDate,
      appointmentTime,
      hospitalAddress,
      toNumber,
      agentId,
    } = req.body;

    // Validazione parametri obbligatori
    if (!toNumber || !patientName) {
      return res.status(400).json({
        error: 'Parametri mancanti',
        required: ['toNumber', 'patientName'],
      });
    }

    // Prepara le variabili dinamiche per il prompt
    const dynamicVariables = {
      patient_name: patientName || 'Signore/Signora',
      hospital_name: hospitalName || 'Ospedale',
      specialty: specialty || 'la specialità',
      appointment_date: appointmentDate || 'la data prevista',
      appointment_time: appointmentTime || "l'orario previsto",
      hospital_address: hospitalAddress || "l'indirizzo dell'ospedale",
      cup_transfer_number: CUP_TRANSFER_NUMBER,
    };

    // Genera un tracking ID interno
    const trackingId = randomUUID();

    console.log(`\n📞 Avvio chiamata outbound`);
    console.log(`   📋 Paziente: ${patientName}`);
    console.log(`   📱 Numero: ${toNumber}`);
    console.log(`   🏥 Ospedale: ${hospitalName}`);
    console.log(`   🔗 Tracking ID: ${trackingId}`);

    // Crea la chiamata outbound tramite Retell SDK
    const callParams = {
      from_number: FROM_NUMBER,
      to_number: toNumber,
      retell_llm_dynamic_variables: dynamicVariables,
      metadata: {
        tracking_id: trackingId,
        patient_name: patientName,
        hospital_name: hospitalName,
        specialty: specialty,
        appointment_date: appointmentDate,
        appointment_time: appointmentTime,
        created_at: new Date().toISOString(),
      },
    };

    // Se un agent_id specifico viene fornito, usa override
    if (agentId) {
      callParams.override_agent_id = agentId;
    }

    const phoneCallResponse = await retellClient.call.createPhoneCall(callParams);

    console.log(`   ✅ Chiamata registrata: ${phoneCallResponse.call_id}`);

    // Salva nel registro in-memory
    callRegistry.set(phoneCallResponse.call_id, {
      trackingId,
      callId: phoneCallResponse.call_id,
      status: 'registered',
      patientName,
      toNumber,
      hospitalName,
      specialty,
      appointmentDate,
      appointmentTime,
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({
      success: true,
      message: 'Chiamata avviata con successo',
      data: {
        callId: phoneCallResponse.call_id,
        trackingId,
        status: phoneCallResponse.call_status,
        agentId: phoneCallResponse.agent_id,
      },
    });
  } catch (error) {
    console.error('❌ Errore avvio chiamata:', error.message);
    res.status(500).json({
      error: 'Errore durante l\'avvio della chiamata',
      details: error.message,
    });
  }
});

// ─── 2. Avvia chiamate batch ──────────────────────────────────────────────────
// POST /api/call/batch
// Body: { agentId, patients: [{ patientName, toNumber, ... }] }

app.post('/api/call/batch', async (req, res) => {
  try {
    const { patients, agentId } = req.body;

    if (!patients || !Array.isArray(patients) || patients.length === 0) {
      return res.status(400).json({
        error: 'Array "patients" richiesto e non vuoto',
      });
    }

    console.log(`\n📞📞 Avvio batch di ${patients.length} chiamate`);

    const results = [];

    for (const patient of patients) {
      try {
        // Intervallo tra le chiamate per evitare rate limiting
        if (results.length > 0) {
          await new Promise(r => setTimeout(r, 2000));
        }

        const dynamicVariables = {
          patient_name: patient.patientName || 'Signore/Signora',
          hospital_name: patient.hospitalName || 'Ospedale',
          specialty: patient.specialty || 'la specialità',
          appointment_date: patient.appointmentDate || 'la data prevista',
          appointment_time: patient.appointmentTime || "l'orario previsto",
          hospital_address: patient.hospitalAddress || "l'indirizzo dell'ospedale",
          cup_transfer_number: CUP_TRANSFER_NUMBER,
        };

        const trackingId = randomUUID();

        const callParams = {
          from_number: FROM_NUMBER,
          to_number: patient.toNumber,
          retell_llm_dynamic_variables: dynamicVariables,
          metadata: {
            tracking_id: trackingId,
            patient_name: patient.patientName,
            batch: true,
            created_at: new Date().toISOString(),
          },
        };

        if (agentId) {
          callParams.override_agent_id = agentId;
        }

        const response = await retellClient.call.createPhoneCall(callParams);

        // Registra nel registry
        callRegistry.set(response.call_id, {
          trackingId,
          callId: response.call_id,
          status: 'registered',
          patientName: patient.patientName,
          toNumber: patient.toNumber,
          createdAt: new Date().toISOString(),
        });

        results.push({
          success: true,
          patientName: patient.patientName,
          callId: response.call_id,
          trackingId,
        });

        console.log(`   ✅ ${patient.patientName} → ${response.call_id}`);
      } catch (err) {
        results.push({
          success: false,
          patientName: patient.patientName,
          error: err.message,
        });
        console.error(`   ❌ ${patient.patientName}: ${err.message}`);
      }
    }

    res.json({
      total: patients.length,
      success: results.filter(r => r.success).length,
      failed: results.filter(r => !r.success).length,
      results,
    });
  } catch (error) {
    console.error('❌ Errore batch:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ─── 3. Recupera dettagli di una chiamata ─────────────────────────────────────
// GET /api/call/:callId

app.get('/api/call/:callId', async (req, res) => {
  try {
    const { callId } = req.params;
    const callData = await retellClient.call.retrieve(callId);

    // Merge con dati locali se disponibili
    const localData = callRegistry.get(callId);

    res.json({
      retellData: callData,
      localData: localData || null,
    });
  } catch (error) {
    console.error('❌ Errore recupero chiamata:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ─── 4. Elenco chiamate recenti ───────────────────────────────────────────────
// GET /api/calls

app.get('/api/calls', (_req, res) => {
  const calls = Array.from(callRegistry.values())
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  res.json({
    total: calls.length,
    calls,
  });
});

// ─── 5. Recupera report clinico di una chiamata ───────────────────────────────
// GET /api/report/:callId

app.get('/api/report/:callId', (req, res) => {
  const { callId } = req.params;
  const reportPath = join(reportsDir, `${callId}.json`);

  if (!existsSync(reportPath)) {
    return res.status(404).json({
      error: 'Report non ancora disponibile per questa chiamata',
    });
  }

  const report = JSON.parse(readFileSync(reportPath, 'utf-8'));
  res.json(report);
});

// ═══════════════════════════════════════════════════════════════════════════
// POLLING MODE (alternativa al webhook — non serve ngrok!)
// ═══════════════════════════════════════════════════════════════════════════
// Se non hai configurato il webhook (cioè non hai ngrok), il server
// controlla automaticamente lo stato delle chiamate ogni 15 secondi.

const POLLING_INTERVAL_MS = 15000; // 15 secondi
let pollingActive = true;

async function pollCallStatus(callId) {
  try {
    const callData = await retellClient.call.retrieve(callId);

    if (!callData) return null;

    const localEntry = callRegistry.get(callId);
    const previousStatus = localEntry?.status;

    // Se la chiamata è terminata e non l'abbiamo ancora processata
    if (callData.call_status === 'ended' && previousStatus !== 'ended' && previousStatus !== 'analyzed') {
      console.log(`\n🔄 [Polling] Chiamata terminata rilevata: ${callId}`);
      handleCallEnded(callData);
    }

    // Se l'analisi è disponibile e non l'abbiamo ancora processata
    if (callData.call_analysis && previousStatus !== 'analyzed') {
      console.log(`\n🔄 [Polling] Analisi disponibile per: ${callId}`);
      await handleCallAnalyzed(callData);
    }

    return callData;
  } catch (err) {
    // Ignora errori 404 (chiamata non trovata)
    if (err.status !== 404) {
      console.error(`   ⚠️  [Polling] Errore per ${callId}: ${err.message}`);
    }
    return null;
  }
}

// Polling automatico in background
async function pollAllActiveCalls() {
  if (!pollingActive) return;

  const activeCalls = Array.from(callRegistry.entries())
    .filter(([_, entry]) => entry.status === 'registered' || entry.status === 'ongoing' || entry.status === 'ended');

  if (activeCalls.length > 0) {
    for (const [callId] of activeCalls) {
      await pollCallStatus(callId);
      // Piccola pausa tra le richieste
      await new Promise(r => setTimeout(r, 500));
    }
  }

  // Pianifica il prossimo check
  setTimeout(pollAllActiveCalls, POLLING_INTERVAL_MS);
}

// Avvia il polling dopo 5 secondi dall'avvio del server
setTimeout(() => {
  console.log('🔄 Polling mode attivo — controllo chiamate ogni 15s (no ngrok necessario)');
  pollAllActiveCalls();
}, 5000);

// ─── 6. Forza check manuale di una chiamata ───────────────────────────────
// GET /api/poll/:callId — controlla subito lo stato di una chiamata

app.get('/api/poll/:callId', async (req, res) => {
  try {
    const { callId } = req.params;
    console.log(`\n🔄 [Poll manuale] Controllo chiamata: ${callId}`);

    const callData = await pollCallStatus(callId);

    if (!callData) {
      return res.status(404).json({ error: 'Chiamata non trovata' });
    }

    const localEntry = callRegistry.get(callId);

    res.json({
      callStatus: callData.call_status,
      localStatus: localEntry?.status || 'unknown',
      hasAnalysis: !!callData.call_analysis,
      hasTranscript: !!callData.transcript,
      durationMs: callData.duration_ms,
      disconnectionReason: callData.disconnection_reason,
      callAnalysis: callData.call_analysis || null,
    });
  } catch (error) {
    console.error('❌ Errore poll manuale:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// WEBHOOK HANDLER (funziona se hai ngrok, altrimenti il polling sopra
// si occupa di tutto automaticamente)
// ═══════════════════════════════════════════════════════════════════════════

app.post('/webhook/retell', async (req, res) => {
  // ─── 1. Verifica firma ────────────────────────────────────────────────
  const signature = req.headers['x-retell-signature'];
  const rawBody = req.body.toString();

  try {
    const isValid = retellClient.verify(rawBody, signature);
    if (!isValid) {
      console.warn('⚠️  Webhook: firma non valida');
      return res.status(401).json({ error: 'Firma non valida' });
    }
  } catch (err) {
    // In development, logga ma prosegui
    console.warn('⚠️  Webhook: verifica firma fallita (development mode):', err.message);
  }

  const event = JSON.parse(rawBody);
  const eventType = event.event;
  const callData = event.data;

  console.log(`\n🔔 Webhook ricevuto: ${eventType}`);
  console.log(`   📞 Call ID: ${callData?.call_id}`);

  // ─── 2. Gestione eventi ───────────────────────────────────────────────
  switch (eventType) {
    case 'call_started':
      handleCallStarted(callData);
      break;

    case 'call_ended':
      handleCallEnded(callData);
      break;

    case 'call_analyzed':
      await handleCallAnalyzed(callData);
      break;

    default:
      console.log(`   ℹ️  Evento non gestito: ${eventType}`);
  }

  // Rispondi sempre 200 per confermare la ricezione
  res.status(200).json({ received: true });
});

// ═══════════════════════════════════════════════════════════════════════════
// WEBHOOK EVENT HANDLERS
// ═══════════════════════════════════════════════════════════════════════════

function handleCallStarted(callData) {
  console.log(`   ✅ Chiamata iniziata`);
  console.log(`   📱 Da: ${callData.from_number} → A: ${callData.to_number}`);

  // Aggiorna il registro
  if (callRegistry.has(callData.call_id)) {
    const entry = callRegistry.get(callData.call_id);
    entry.status = 'ongoing';
    entry.startedAt = new Date().toISOString();
    callRegistry.set(callData.call_id, entry);
  }
}

function handleCallEnded(callData) {
  const duration = callData.duration_ms
    ? `${(callData.duration_ms / 1000).toFixed(1)}s`
    : 'N/A';

  console.log(`   🔴 Chiamata terminata`);
  console.log(`   ⏱️  Durata: ${duration}`);
  console.log(`   🔌 Motivo disconnessione: ${callData.disconnection_reason}`);

  // Se è stato trasferito
  if (callData.disconnection_reason === 'call_transfer') {
    console.log(`   🔀 Chiamata trasferita a: ${callData.transfer_destination}`);
  }

  // Aggiorna il registro
  if (callRegistry.has(callData.call_id)) {
    const entry = callRegistry.get(callData.call_id);
    entry.status = 'ended';
    entry.endedAt = new Date().toISOString();
    entry.durationMs = callData.duration_ms;
    entry.disconnectionReason = callData.disconnection_reason;
    entry.transcript = callData.transcript;
    callRegistry.set(callData.call_id, entry);
  }

  // Salva transcript grezzo
  if (callData.transcript) {
    const transcriptPath = join(reportsDir, `${callData.call_id}_transcript.txt`);
    writeFileSync(transcriptPath, callData.transcript, 'utf-8');
    console.log(`   💾 Transcript salvato: ${transcriptPath}`);
  }
}

async function handleCallAnalyzed(callData) {
  console.log(`   🔬 Analisi post-chiamata completata`);

  const analysis = callData.call_analysis;
  if (!analysis) {
    console.warn('   ⚠️  Nessun dato di analisi disponibile');
    return;
  }

  // Log dell'analisi
  console.log(`   📊 Sintesi: ${analysis.call_summary}`);
  console.log(`   ✅ Successo: ${analysis.call_successful}`);
  console.log(`   😊 Sentimento: ${analysis.user_sentiment}`);
  console.log(`   📬 Segreteria: ${analysis.in_voicemail}`);

  // ─── Genera Report Clinico Strutturato ────────────────────────────────

  const customData = analysis.custom_analysis_data || {};
  const metadata = callData.metadata || {};

  const clinicalReport = {
    // ─── Metadati Report ──────────────────────────────────────────────
    report_id: randomUUID(),
    call_id: callData.call_id,
    generated_at: new Date().toISOString(),
    report_version: '1.0',

    // ─── Informazioni Paziente ────────────────────────────────────────
    paziente: {
      nome: metadata.patient_name || customData.patient_name || 'Non identificato',
      numero_telefono: callData.to_number,
    },

    // ─── Informazioni Appuntamento ────────────────────────────────────
    appuntamento: {
      ospedale: metadata.hospital_name || 'N/A',
      specialita: metadata.specialty || 'N/A',
      data: metadata.appointment_date || 'N/A',
      ora: metadata.appointment_time || 'N/A',
    },

    // ─── Esito Screening ──────────────────────────────────────────────
    esito_screening: {
      conferma_presenza: customData.conferma_presenza || 'non_determinato',
      chiamata_completata: analysis.call_successful,
      sentimento_paziente: analysis.user_sentiment,
      in_segreteria: analysis.in_voicemail,
      motivo_disconnessione: callData.disconnection_reason,
    },

    // ─── Dati Clinici Raccolti ────────────────────────────────────────
    dati_clinici: {
      tipo_visita: customData.tipo_visita || 'non_specificato',
      motivo_principale: customData.motivo_principale || 'Non raccolto',
      storia_clinica: customData.storia_clinica || 'Non raccolta',
      terapia_farmacologica: customData.terapia_farmacologica || 'Non raccolta',
      allergie: customData.allergie || 'Non raccolte',
      familiarita: customData.familiarita || 'Non raccolta',
      note_aggiuntive: customData.note_aggiuntive || '',
    },

    // ─── Riepilogo AI ─────────────────────────────────────────────────
    riepilogo_ai: analysis.call_summary,

    // ─── Metriche Chiamata ────────────────────────────────────────────
    metriche: {
      durata_secondi: callData.duration_ms
        ? Math.round(callData.duration_ms / 1000)
        : null,
      recording_url: callData.recording_url || null,
      costo: callData.call_cost || null,
    },

    // ─── Transcript Completo ──────────────────────────────────────────
    transcript: callData.transcript || null,
  };

  // ─── Salva il report come JSON ────────────────────────────────────────

  const reportPath = join(reportsDir, `${callData.call_id}.json`);
  writeFileSync(reportPath, JSON.stringify(clinicalReport, null, 2), 'utf-8');
  console.log(`   💾 Report clinico salvato: ${reportPath}`);

  // ─── Genera Report Leggibile per il Medico ────────────────────────────

  const readableReport = generateReadableReport(clinicalReport);
  const readableReportPath = join(reportsDir, `${callData.call_id}_report.txt`);
  writeFileSync(readableReportPath, readableReport, 'utf-8');
  console.log(`   📄 Report leggibile salvato: ${readableReportPath}`);

  // ─── Simula invio al sistema gestionale ───────────────────────────────

  console.log(`\n   ──────────────────────────────────────────────────────`);
  console.log(`   📤 INVIO AL SISTEMA GESTIONALE (simulato)`);
  console.log(`   ──────────────────────────────────────────────────────`);
  console.log(JSON.stringify(clinicalReport.dati_clinici, null, 2));
  console.log(`   ──────────────────────────────────────────────────────\n`);

  // Aggiorna il registro in-memory
  if (callRegistry.has(callData.call_id)) {
    const entry = callRegistry.get(callData.call_id);
    entry.status = 'analyzed';
    entry.report = clinicalReport;
    callRegistry.set(callData.call_id, entry);
  }

  // ─── Google Calendar: Ripianificazione automatica ───────────────────

  if (isGoogleCalendarConfigured()) {
    const conferma = customData.conferma_presenza;
    const nuovaData = customData.nuova_data_preferita;

    if (conferma === 'disdetto' && nuovaData && nuovaData !== 'non_applicabile') {
      console.log(`\n   📅 [Google Calendar] Ripianificazione automatica...`);
      console.log(`   📆 Data preferita dal paziente: ${nuovaData}`);

      try {
        // Tenta di parsare la data (formato YYYY-MM-DD HH:MM)
        let newDateTime;
        const dateMatch = nuovaData.match(/(\d{4}-\d{2}-\d{2})\s*(\d{2}:\d{2})?/);
        if (dateMatch) {
          const datePart = dateMatch[1];
          const timePart = dateMatch[2] || '09:00';
          newDateTime = new Date(`${datePart}T${timePart}:00`);
        } else {
          // Data non parsabile — la salviamo come nota
          console.log(`   ⚠️ Data non parsabile automaticamente: "${nuovaData}". Salvata come nota.`);
          const notePath = join(reportsDir, `${callData.call_id}_ripianificazione.txt`);
          writeFileSync(notePath, [
            'RIPIANIFICAZIONE RICHIESTA',
            `Paziente: ${clinicalReport.paziente.nome}`,
            `Data originale: ${clinicalReport.appuntamento.data} alle ${clinicalReport.appuntamento.ora}`,
            `Preferenza paziente: ${nuovaData}`,
            `Call ID: ${callData.call_id}`,
            `Data richiesta: ${new Date().toLocaleString('it-IT')}`,
          ].join('\n'), 'utf-8');
          console.log(`   💾 Nota ripianificazione salvata: ${notePath}`);
          newDateTime = null;
        }

        if (newDateTime && !isNaN(newDateTime.getTime())) {
          const result = await rescheduleAppointment({
            patientName: clinicalReport.paziente.nome,
            specialty: clinicalReport.appuntamento.specialita,
            hospitalName: clinicalReport.appuntamento.ospedale,
            hospitalAddress: callEntry?.metadata?.hospitalAddress || '',
            originalDate: clinicalReport.appuntamento.data,
            newDateTime: newDateTime.toISOString(),
            durationMinutes: 30,
            notes: `Motivo visita: ${clinicalReport.dati_clinici.motivo_principale}\nNote: ${clinicalReport.dati_clinici.note_aggiuntive || 'Nessuna'}`,
          });

          console.log(`   ✅ Visita ripianificata su Google Calendar!`);
          console.log(`   🔗 ${result.htmlLink}`);

          // Salva info ripianificazione nel report
          clinicalReport.ripianificazione = {
            nuova_data: result.start,
            calendar_event_id: result.eventId,
            calendar_link: result.htmlLink,
          };
          writeFileSync(reportPath, JSON.stringify(clinicalReport, null, 2), 'utf-8');
        }
      } catch (calErr) {
        console.error(`   ❌ Errore ripianificazione calendario: ${calErr.message}`);
      }
    } else if (conferma === 'confermato') {
      // Opzionale: crea un reminder sul calendario per la visita confermata
      console.log(`   📅 Visita confermata — nessuna ripianificazione necessaria`);
    }
  } else {
    console.log(`   ℹ️ Google Calendar non configurato — skip ripianificazione`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// REPORT GENERATOR
// ═══════════════════════════════════════════════════════════════════════════

function generateReadableReport(report) {
  const border = '═'.repeat(60);
  const line = '─'.repeat(60);

  return `
${border}
  REPORT SCREENING PRE-VISITA
  Generato il: ${new Date(report.generated_at).toLocaleString('it-IT')}
${border}

PAZIENTE
${line}
  Nome:      ${report.paziente.nome}
  Telefono:  ${report.paziente.numero_telefono}

APPUNTAMENTO
${line}
  Ospedale:    ${report.appuntamento.ospedale}
  Specialità:  ${report.appuntamento.specialita}
  Data:        ${report.appuntamento.data}
  Ora:         ${report.appuntamento.ora}

ESITO SCREENING
${line}
  Conferma presenza:   ${formatConferma(report.esito_screening.conferma_presenza)}
  Chiamata completata: ${report.esito_screening.chiamata_completata ? 'Sì' : 'No'}
  Sentimento paziente: ${report.esito_screening.sentimento_paziente || 'N/A'}

DATI CLINICI RACCOLTI
${line}

  Tipo visita:
    ${formatTipoVisita(report.dati_clinici.tipo_visita)}

  Motivo principale della visita:
    ${report.dati_clinici.motivo_principale}

  Storia clinica (patologie pregresse/attuali):
    ${report.dati_clinici.storia_clinica}

  Terapia farmacologica in corso:
    ${report.dati_clinici.terapia_farmacologica}

  Allergie a farmaci:
    ${report.dati_clinici.allergie}

  Familiarità patologica:
    ${report.dati_clinici.familiarita}

${report.dati_clinici.note_aggiuntive ? `  Note aggiuntive:\n    ${report.dati_clinici.note_aggiuntive}\n` : ''}
RIEPILOGO AI
${line}
  ${report.riepilogo_ai}

METRICHE CHIAMATA
${line}
  Durata:      ${report.metriche.durata_secondi ? `${report.metriche.durata_secondi} secondi` : 'N/A'}
  Registrazione: ${report.metriche.recording_url || 'Non disponibile'}

${border}
  Report ID: ${report.report_id}
  Call ID:   ${report.call_id}
${border}
`.trim();
}

function formatConferma(value) {
  const map = {
    confermato: '✅ CONFERMATO',
    disdetto: '❌ DISDETTO',
    richiamare: '🔄 DA RICHIAMARE',
    non_raggiunto: '📵 NON RAGGIUNTO',
    non_determinato: '❓ NON DETERMINATO',
  };
  return map[value] || value;
}

function formatTipoVisita(value) {
  const map = {
    prima_visita: 'Prima visita',
    controllo: 'Controllo / Follow-up',
    non_specificato: 'Non specificato',
  };
  return map[value] || value;
}

// ═══════════════════════════════════════════════════════════════════════════
// GOOGLE CALENDAR — Status & Manual Reschedule
// ═══════════════════════════════════════════════════════════════════════════

app.get('/api/calendar/status', (req, res) => {
  res.json({
    configured: isGoogleCalendarConfigured(),
    message: isGoogleCalendarConfigured()
      ? '✅ Google Calendar configurato e pronto'
      : '⚠️ Google Calendar non configurato. Esegui: npm run setup-calendar',
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SCHEDA MEDICA PRE-COMPILATA (powered by Gemini)
// POST /api/scheda-medica/:callId
// Prende il transcript, lo invia a Gemini e genera una visita pre-compilata
// ═══════════════════════════════════════════════════════════════════════════

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

app.post('/api/scheda-medica/:callId', async (req, res) => {
  try {
    const { callId } = req.params;
    console.log(`\n📋 [Scheda Medica] Generazione per chiamata: ${callId}`);

    if (!GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY non configurata nel .env' });
    }

    // 1. Recupera i dati della chiamata da Retell
    let callData;
    try {
      callData = await retellClient.call.retrieve(callId);
    } catch (err) {
      return res.status(404).json({ error: 'Chiamata non trovata su Retell', details: err.message });
    }

    const transcript = callData.transcript || '';
    if (!transcript || transcript.length < 20) {
      return res.status(400).json({ error: 'Transcript troppo breve o non disponibile. Riprova tra qualche secondo.' });
    }

    // Recupera i metadata dal registry se disponibili
    const registryEntry = callRegistry.get(callId) || {};
    const patientName = registryEntry.metadata?.patientName || 'Non specificato';
    const hospitalName = registryEntry.metadata?.hospitalName || 'Non specificato';
    const specialty = registryEntry.metadata?.specialty || 'Non specificata';
    const appointmentDate = registryEntry.metadata?.appointmentDate || 'Non specificata';
    const appointmentTime = registryEntry.metadata?.appointmentTime || 'Non specificato';

    // 2. Componi il prompt per Gemini
    const geminiPrompt = `Sei un sistema di supporto clinico per un ospedale italiano. Hai ricevuto il transcript di una telefonata di screening pre-visita con un paziente.

## Dati dell'appuntamento
- Paziente: ${patientName}
- Ospedale: ${hospitalName}
- Specialità: ${specialty}
- Data visita: ${appointmentDate}
- Ora visita: ${appointmentTime}

## Transcript della telefonata
${transcript}

## Il tuo compito
Genera una **SCHEDA MEDICA PRE-COMPILATA** strutturata che il medico utilizzerà come base per la visita. La scheda deve essere in formato HTML (solo il contenuto, NO tag <html>, <head>, <body>).

Usa questo formato esatto con le classi CSS indicate:

<div class="scheda-header">
  <h2>📋 SCHEDA MEDICA PRE-VISITA</h2>
  <div class="scheda-meta">
    <p><strong>Paziente:</strong> [nome del paziente]</p>
    <p><strong>Data visita:</strong> [data] alle [ora]</p>
    <p><strong>Specialità:</strong> [specialità]</p>
    <p><strong>Struttura:</strong> [ospedale]</p>
    <p><strong>Data compilazione:</strong> ${new Date().toLocaleDateString('it-IT')}</p>
  </div>
</div>

<div class="scheda-section">
  <h3>1. MOTIVO DELLA VISITA</h3>
  <p>[Descrizione clinica del motivo, basato su ciò che il paziente ha riferito]</p>
</div>

<div class="scheda-section">
  <h3>2. TIPO DI VISITA</h3>
  <p>[Prima visita / Controllo / Follow-up]</p>
</div>

<div class="scheda-section">
  <h3>3. ANAMNESI PATOLOGICA</h3>
  <p>[Elenco delle patologie riferite dal paziente, oppure "Nessuna patologia riferita"]</p>
</div>

<div class="scheda-section">
  <h3>4. TERAPIA FARMACOLOGICA IN CORSO</h3>
  <p>[Elenco dei farmaci assunti, con dosaggio se riferito, oppure "Nessun farmaco in corso"]</p>
</div>

<div class="scheda-section">
  <h3>5. ALLERGIE</h3>
  <p>[Allergie riferite oppure "Nessuna allergia nota"]</p>
</div>

<div class="scheda-section">
  <h3>6. ANAMNESI FAMILIARE</h3>
  <p>[Familiarità patologiche oppure "Nessuna familiarità rilevante"]</p>
</div>

<div class="scheda-section">
  <h3>7. NOTE CLINICHE AGGIUNTIVE</h3>
  <p>[Qualsiasi altra informazione rilevante emersa dalla conversazione]</p>
</div>

<div class="scheda-section scheda-warning">
  <h3>⚠️ ATTENZIONE PER IL MEDICO</h3>
  <p>[Segnala eventuali elementi che richiedono attenzione immediata: allergie gravi, interazioni farmacologiche, red flags cliniche. Se non ce ne sono, scrivi "Nessun elemento critico segnalato."]</p>
</div>

## Regole
- Scrivi SOLO in italiano
- Sii clinicamente preciso ma comprensibile
- NON inventare dati non presenti nel transcript
- Se un dato non è stato raccolto, indica "Non raccolto durante lo screening"
- Usa un tono professionale e oggettivo
- Restituisci SOLO il codice HTML, nessun testo prima o dopo`;

    // 3. Chiama Gemini API
    console.log('   🤖 Invio a Gemini...');
    
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;
    
    const geminiResponse = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [{ text: geminiPrompt }]
        }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 4096,
        }
      }),
    });

    if (!geminiResponse.ok) {
      const errBody = await geminiResponse.text();
      console.error('   ❌ Errore Gemini:', errBody);
      return res.status(500).json({ error: 'Errore Gemini API', details: errBody });
    }

    const geminiData = await geminiResponse.json();
    
    let schedaHtml = geminiData.candidates?.[0]?.content?.parts?.[0]?.text || '';
    
    // Rimuovi eventuali code fences markdown
    schedaHtml = schedaHtml.replace(/```html\n?/gi, '').replace(/```\n?/g, '').trim();

    console.log(`   ✅ Scheda medica generata (${schedaHtml.length} chars)`);

    // 4. Salva su disco
    const schedaPath = join(reportsDir, `${callId}_scheda_medica.html`);
    writeFileSync(schedaPath, schedaHtml, 'utf-8');
    console.log(`   💾 Scheda salvata: ${schedaPath}`);

    // 5. Rispondi al client
    res.json({
      success: true,
      call_id: callId,
      scheda_html: schedaHtml,
      saved_at: schedaPath,
    });

  } catch (error) {
    console.error('❌ Errore generazione scheda medica:', error.message);
    res.status(500).json({ error: 'Errore generazione scheda', details: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// START SERVER
// ═══════════════════════════════════════════════════════════════════════════

app.listen(PORT, () => {
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║  🏥 Retell Medical Screening — Voice AI Server           ║
╠═══════════════════════════════════════════════════════════╣
║                                                           ║
║  Server:    http://localhost:${PORT}                        ║
║  Health:    http://localhost:${PORT}/health                 ║
║                                                           ║
║  API Endpoints:                                           ║
║  ─────────────────────────────────────────────────────     ║
║  POST /api/call/outbound   → Avvia chiamata singola       ║
║  POST /api/call/batch      → Avvia chiamate batch         ║
║  GET  /api/call/:callId    → Dettagli chiamata            ║
║  GET  /api/calls           → Elenco chiamate              ║
║  GET  /api/report/:callId  → Report clinico               ║
║  GET  /api/poll/:callId    → Forza check stato            ║
║                                                           ║
║  ✅ Polling mode: attivo (ngrok NON necessario)            ║
║  📡 Webhook: POST /webhook/retell (opzionale)             ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
  `);
});

export default app;
