// ═══════════════════════════════════════════════════════════════════════════
// SETUP AGENT — Provisioning automatico dell'agente Retell
// Crea LLM + Agent + configura post-call analysis via API
// ═══════════════════════════════════════════════════════════════════════════

import 'dotenv/config';
import Retell from 'retell-sdk';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const RETELL_API_KEY = process.env.RETELL_API_KEY;

if (!RETELL_API_KEY) {
  console.error('❌ RETELL_API_KEY mancante nel file .env');
  process.exit(1);
}

const retellClient = new Retell({ apiKey: RETELL_API_KEY });

// Carica la configurazione
const config = JSON.parse(
  readFileSync(join(__dirname, 'retell_config.json'), 'utf-8')
);

async function setup() {
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║  🔧 Setup Agente Retell — Screening Medico               ║
╚═══════════════════════════════════════════════════════════╝
  `);

  try {
    // ─── Step 1: Crea il Retell LLM ─────────────────────────────────────
    console.log('📝 Step 1: Creazione Retell LLM...');

    const llmConfig = config.llm_config;

    const llmResponse = await retellClient.llm.create({
      model: llmConfig.model,
      general_prompt: llmConfig.general_prompt,
      general_tools: llmConfig.general_tools,
      begin_message: llmConfig.begin_message,
    });

    const llmId = llmResponse.llm_id;
    console.log(`   ✅ LLM creato: ${llmId}`);

    // ─── Step 2: Crea l'Agent ───────────────────────────────────────────
    console.log('\n🤖 Step 2: Creazione Voice Agent...');

    const agentConfig = config.agent;

    const agentParams = {
      response_engine: {
        type: 'retell-llm',
        llm_id: llmId,
      },
      voice_id: agentConfig.voice_id,
      agent_name: agentConfig.agent_name,
      language: agentConfig.language,
    };

    // Aggiungi solo i parametri che hanno un valore definito
    if (agentConfig.voice_speed != null) agentParams.voice_speed = agentConfig.voice_speed;
    if (agentConfig.voice_temperature != null) agentParams.voice_temperature = agentConfig.voice_temperature;
    if (agentConfig.volume != null) agentParams.volume = agentConfig.volume;
    if (agentConfig.responsiveness != null) agentParams.responsiveness = agentConfig.responsiveness;
    if (agentConfig.interruption_sensitivity != null) agentParams.interruption_sensitivity = agentConfig.interruption_sensitivity;
    if (agentConfig.enable_backchannel != null) agentParams.enable_backchannel = agentConfig.enable_backchannel;
    if (agentConfig.backchannel_frequency != null) agentParams.backchannel_frequency = agentConfig.backchannel_frequency;
    if (agentConfig.backchannel_words) agentParams.backchannel_words = agentConfig.backchannel_words;
    if (agentConfig.reminder_trigger_ms != null) agentParams.reminder_trigger_ms = agentConfig.reminder_trigger_ms;
    if (agentConfig.reminder_max_count != null) agentParams.reminder_max_count = agentConfig.reminder_max_count;
    if (agentConfig.end_call_after_silence_ms != null) agentParams.end_call_after_silence_ms = agentConfig.end_call_after_silence_ms;
    if (agentConfig.max_call_duration_ms != null) agentParams.max_call_duration_ms = agentConfig.max_call_duration_ms;
    if (agentConfig.boosted_keywords) agentParams.boosted_keywords = agentConfig.boosted_keywords;
    if (agentConfig.post_call_analysis_data) agentParams.post_call_analysis_data = agentConfig.post_call_analysis_data;
    if (agentConfig.post_call_analysis_model) agentParams.post_call_analysis_model = agentConfig.post_call_analysis_model;
    if (agentConfig.analysis_successful_prompt) agentParams.analysis_successful_prompt = agentConfig.analysis_successful_prompt;
    if (agentConfig.analysis_summary_prompt) agentParams.analysis_summary_prompt = agentConfig.analysis_summary_prompt;
    if (agentConfig.analysis_user_sentiment_prompt) agentParams.analysis_user_sentiment_prompt = agentConfig.analysis_user_sentiment_prompt;
    if (agentConfig.timezone) agentParams.timezone = agentConfig.timezone;

    const agentResponse = await retellClient.agent.create(agentParams);

    const agentId = agentResponse.agent_id;
    console.log(`   ✅ Agent creato: ${agentId}`);

    // ─── Step 3: Salva gli ID ───────────────────────────────────────────
    console.log('\n💾 Step 3: Salvataggio ID...');

    const deploymentInfo = {
      llm_id: llmId,
      agent_id: agentId,
      agent_name: agentConfig.agent_name,
      created_at: new Date().toISOString(),
      voice_id: agentConfig.voice_id,
      language: agentConfig.language,
    };

    writeFileSync(
      join(__dirname, 'deployment_info.json'),
      JSON.stringify(deploymentInfo, null, 2),
      'utf-8'
    );

    console.log(`   ✅ Salvato in deployment_info.json`);

    // ─── Riepilogo ──────────────────────────────────────────────────────
    console.log(`
╔═══════════════════════════════════════════════════════════╗
║  ✅ SETUP COMPLETATO                                      ║
╠═══════════════════════════════════════════════════════════╣
║                                                           ║
║  LLM ID:    ${llmId.padEnd(42)}║
║  Agent ID:  ${agentId.padEnd(42)}║
║  Lingua:    it-IT                                         ║
║  Voce:      ${(agentConfig.voice_id || '').padEnd(42)}║
║                                                           ║
║  Prossimi passi:                                          ║
║  1. Avvia il server:  npm start                           ║
║  2. Apri il browser:  http://localhost:3000               ║
║  3. Parla con l'agente dal microfono! 🎤                  ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
    `);
  } catch (error) {
    console.error('\n❌ Errore durante il setup:');
    console.error(`   ${error.message}`);

    if (error.status === 401) {
      console.error('\n   🔑 API Key non valida. Verifica RETELL_API_KEY nel file .env');
    }

    if (error.body) {
      console.error('\n   Dettagli:', JSON.stringify(error.body, null, 2));
    }

    process.exit(1);
  }
}

setup();
