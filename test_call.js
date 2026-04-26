// ═══════════════════════════════════════════════════════════════════════════
// TEST CALL — Avvia una chiamata di test
// Legge deployment_info.json per l'agent_id e invia la chiamata
// ═══════════════════════════════════════════════════════════════════════════

import 'dotenv/config';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = process.env.PORT || 3000;
const BASE_URL = `http://localhost:${PORT}`;

async function testCall() {
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║  🧪 Test Chiamata — Screening Medico                     ║
╚═══════════════════════════════════════════════════════════╝
  `);

  // Leggi deployment info se disponibile
  const deployPath = join(__dirname, 'deployment_info.json');
  let agentId = null;

  if (existsSync(deployPath)) {
    const deployInfo = JSON.parse(readFileSync(deployPath, 'utf-8'));
    agentId = deployInfo.agent_id;
    console.log(`   📋 Agent ID: ${agentId}`);
  } else {
    console.log('   ⚠️  deployment_info.json non trovato.');
    console.log('   Esegui prima: npm run setup');
    console.log('   La chiamata userà l\'agente associato al numero.');
  }

  // Dati di test
  const testPatient = {
    patientName: 'Sig. Mario Rossi',
    hospitalName: 'Ospedale San Raffaele',
    specialty: 'Ortopedia',
    appointmentDate: '28 aprile 2026',
    appointmentTime: '10:30',
    hospitalAddress: 'Via Olgettina 60, Milano',
    toNumber: process.argv[2] || '+39XXXXXXXXXX', // Passa il numero come argomento
    agentId,
  };

  if (testPatient.toNumber === '+39XXXXXXXXXX') {
    console.log(`
   ⚠️  Nessun numero di test specificato.
   
   Uso: npm run test-call -- +39XXXXXXXXXX
   
   Esempio:
   npm run test-call -- +393331234567
    `);
    process.exit(1);
  }

  console.log(`\n   📞 Chiamata di test a: ${testPatient.toNumber}`);
  console.log(`   👤 Paziente: ${testPatient.patientName}`);
  console.log(`   🏥 Ospedale: ${testPatient.hospitalName}`);
  console.log(`   📅 Data visita: ${testPatient.appointmentDate} ${testPatient.appointmentTime}\n`);

  try {
    const response = await fetch(`${BASE_URL}/api/call/outbound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testPatient),
    });

    const data = await response.json();

    if (response.ok) {
      console.log(`   ✅ Chiamata avviata con successo!`);
      console.log(`   📞 Call ID: ${data.data.callId}`);
      console.log(`   🔗 Tracking ID: ${data.data.trackingId}`);
      console.log(`\n   Monitora la chiamata:`);
      console.log(`   GET ${BASE_URL}/api/call/${data.data.callId}`);
      console.log(`\n   Report (dopo la chiamata):`);
      console.log(`   GET ${BASE_URL}/api/report/${data.data.callId}`);
    } else {
      console.error(`   ❌ Errore: ${data.error}`);
      console.error(`   Dettagli: ${data.details || 'N/A'}`);
    }
  } catch (error) {
    console.error(`   ❌ Errore di connessione: ${error.message}`);
    console.error(`   Assicurati che il server sia in esecuzione su ${BASE_URL}`);
  }
}

testCall();
