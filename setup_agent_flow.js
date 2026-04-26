// ═══════════════════════════════════════════════════════════════════════════
// Setup Agente — CONVERSATION FLOW (vero)
// Usa l'API Conversation Flow di Retell (non Multi Prompt)
// Esegui: npm run setup-flow
// ═══════════════════════════════════════════════════════════════════════════

import 'dotenv/config';
import Retell from 'retell-sdk';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const retellClient = new Retell({ apiKey: process.env.RETELL_API_KEY });
const config = JSON.parse(readFileSync(join(__dirname, 'retell_config_flow.json'), 'utf-8'));

console.log(`
╔═══════════════════════════════════════════════════════════╗
║  🔧 Setup Agente — TRUE CONVERSATION FLOW               ║
║  (Nodi, edges, transition_condition — tipo grafico)      ║
╚═══════════════════════════════════════════════════════════╝
`);

// ─── Step 1: Definisci i nodi del Conversation Flow ───────────────────────

const globalPrompt = `Sei un assistente medico virtuale di un ospedale italiano. Parli SOLO in italiano.

REGOLE DI PRONUNCIA OBBLIGATORIE:
- Dì sempre "Signor" e "Signora" per esteso (MAI "sig." o "sig.ra")
- Pronuncia ogni parola per esteso, mai abbreviata

REGOLE DI CONVERSAZIONE — RISPETTA I TURNI:
- Fai UNA sola domanda alla volta, poi FERMATI e ASPETTA la risposta
- NON parlare sopra al paziente
- NON continuare a parlare se il paziente sta rispondendo
- Dopo ogni tua frase, PAUSA OBBLIGATORIA: aspetta che il paziente finisca completamente di parlare
- Se il paziente fa una pausa breve mentre parla, NON interromperlo — potrebbe stare pensando
- Se il paziente ti interrompe, FERMATI SUBITO e ascolta
- Quando il paziente ha finito di parlare, fai un breve cenno ("Capisco", "Bene") e poi poni la domanda successiva
- NON fare riassunti lunghi: sii conciso e vai al punto

TONO: Caldo, rassicurante, rispettoso, con un ritmo calmo e naturale.`;

const nodes = [
  {
    id: 'saluto_verifica',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Saluta il paziente in modo caloroso e verifica la sua identità.

Dì: "Buongiorno, parlo con {{patient_title}} {{patient_name}}? Sono l'assistente digitale dell'ospedale {{hospital_name}}, la chiamo per il suo appuntamento di {{specialty}} previsto per il {{appointment_date}} alle {{appointment_time}}."

Attendi la risposta prima di continuare.`
    },
    edges: [
      {
        id: 'edge_saluto_to_conferma',
        destination_node_id: 'conferma_appuntamento',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha confermato la propria identità o ha risposto al saluto.'
        }
      }
    ]
  },
  {
    id: 'conferma_appuntamento',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi al paziente di confermare la sua presenza all'appuntamento.

Dì: "Mi conferma che verrà all'appuntamento?"

Ascolta la risposta con attenzione. Ci sono 4 scenari possibili:

1. Se CONFERMA chiaramente (sì, certo, ci sarò, confermo): transisci a consenso_tempo
2. Se NON PUÒ venire e vuole spostare: Dì: "Capisco, nessun problema. Se vuole, possiamo spostare l'appuntamento a un'altra data. Vuole ripianificare la visita?" → transisci a ripianificazione
3. Se è INDECISO (non sa, ci deve pensare, forse, vedremo, non sono sicuro, devo controllare, boh, magari): transisci a paziente_indeciso
4. Se chiede di essere RICHIAMATO: Dì: "Nessun problema, la richiamo tra trenta minuti. A dopo!" e termina.

IMPORTANTE: distingui bene tra chi dice chiaramente NO (scenario 2) e chi è titubante/indeciso (scenario 3).`
    },
    edges: [
      {
        id: 'edge_conferma_to_consenso',
        destination_node_id: 'consenso_tempo',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha confermato chiaramente che verrà all\'appuntamento (sì, certo, confermo, ci sarò).'
        }
      },
      {
        id: 'edge_conferma_to_ripianifica',
        destination_node_id: 'ripianificazione',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha detto esplicitamente che non può venire e vuole spostare o ripianificare l\'appuntamento.'
        }
      },
      {
        id: 'edge_conferma_to_indeciso',
        destination_node_id: 'paziente_indeciso',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente è indeciso, titubante, non sa se verrà, dice forse, ci deve pensare, deve controllare, non è sicuro, o non dà una risposta chiara.'
        }
      }
    ]
  },
  {
    id: 'paziente_indeciso',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Il paziente è indeciso. Gestisci la situazione con empatia e chiarezza.

1. Dì: "Capisco, non si preoccupi, può prendersi del tempo per decidere."

2. Poi dì: "Le propongo questo: se è d'accordo, la richiamo tra 24 ore per avere una conferma definitiva."

3. Poi aggiungi con tono gentile ma chiaro: "Tenga presente che se non dovesse rispondere alla prossima chiamata, oppure se sarà ancora indeciso, purtroppo saremo costretti ad annullare l'appuntamento. In quel caso, potrà sempre riprenotare la visita contattando il CUP, l'ufficio prenotazioni."

4. Chiedi: "Le va bene che la richiami domani?"

5. Qualunque sia la risposta:
   - Se accetta: "Perfetto, la richiamo domani. Buona giornata, arrivederci!"
   - Se dice che nel frattempo conferma o annulla da solo: "Benissimo, può chiamare il CUP quando vuole. Buona giornata!"
   - Se dice che non vuole essere richiamato: "Va bene. Se vuole confermare o annullare, può contattare il CUP. Le auguro una buona giornata, arrivederci!"

6. Termina la chiamata.`
    },
    edges: []
  },
  {
    id: 'ripianificazione',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Raccogli la data e ora preferita dal paziente per spostare la visita.

1. Dì: "Benissimo, vediamo di trovare una data che le vada bene. Ha una preferenza? Per esempio, la prossima settimana o più avanti?"
2. Ascolta la risposta.
3. Se indica una data precisa, conferma: "Quindi preferisce il [data]. Ha una preferenza di orario? Mattina o pomeriggio?"
4. Dopo la conferma, dì: "Perfetto, prendo nota. Riceverà una conferma con la data e l'ora esatte entro 24 ore."
5. Chiudi: "La ringrazio per la disponibilità. Le auguro una buona giornata, arrivederci!"
6. Termina la chiamata.

Se il paziente non sa la data: Dì "Nessun problema, può contattare l'ufficio prenotazioni quando vuole. Buona giornata!" e termina.

IMPORTANTE: NON confermare l'appuntamento come definitivo.`
    },
    edges: []
  },
  {
    id: 'consenso_tempo',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi al paziente se ha 5 minuti.

Dì: "Le spiego brevemente: questa telefonata serve a raccogliere alcune informazioni per il medico, così la visita sarà più precisa e veloce. Serviranno circa 5 minuti. Può parlare ora?"

- Se SÌ: "Benissimo, procediamo!" e transisci.
- Se NO: "Nessun problema, la richiamo tra trenta minuti. A dopo!" e termina.`
    },
    edges: [
      {
        id: 'edge_consenso_to_tipo',
        destination_node_id: 'tipo_visita',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha confermato che può parlare ora.'
        }
      }
    ]
  },
  {
    id: 'tipo_visita',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi se è la prima visita o un controllo.

Dì: "Questa è la sua prima visita di {{specialty}} oppure è un controllo di follow-up?"

Attendi la risposta.`
    },
    edges: [
      {
        id: 'edge_tipo_to_motivo',
        destination_node_id: 'motivo_principale',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha indicato se è una prima visita o un controllo.'
        }
      }
    ]
  },
  {
    id: 'motivo_principale',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi il motivo principale della visita.

Dì: "Qual è il motivo principale per cui ha prenotato questa visita? Mi descriva brevemente i sintomi o la situazione."

Ascolta con attenzione. Non interrompere. Se il paziente è generico, chiedi un dettaglio in più.`
    },
    edges: [
      {
        id: 'edge_motivo_to_storia',
        destination_node_id: 'storia_clinica',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha descritto il motivo della visita o i suoi sintomi.'
        }
      }
    ]
  },
  {
    id: 'storia_clinica',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi la storia clinica.

Dì: "Ha delle patologie note o diagnosi precedenti? Per esempio: diabete, ipertensione, problemi cardiaci, o altre condizioni?"

Se dice nessuna: "Perfetto, nessuna patologia nota." e procedi.`
    },
    edges: [
      {
        id: 'edge_storia_to_farmaci',
        destination_node_id: 'terapia_farmacologica',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha risposto riguardo alla sua storia clinica.'
        }
      }
    ]
  },
  {
    id: 'terapia_farmacologica',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi i farmaci in corso.

Dì: "Sta assumendo attualmente dei farmaci? Se sì, mi può dire quali e il dosaggio?"

Se non li ricorda tutti: "Non si preoccupi, porti la lista dei farmaci il giorno della visita." e procedi.`
    },
    edges: [
      {
        id: 'edge_farmaci_to_allergie',
        destination_node_id: 'allergie',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha risposto riguardo ai farmaci che assume.'
        }
      }
    ]
  },
  {
    id: 'allergie',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi le allergie.

Dì: "Ha delle allergie note? A farmaci, alimenti, o altre sostanze?"

Se dice nessuna: "Bene, nessuna allergia nota." e procedi.`
    },
    edges: [
      {
        id: 'edge_allergie_to_famiglia',
        destination_node_id: 'familiarita',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha risposto riguardo alle sue allergie.'
        }
      }
    ]
  },
  {
    id: 'familiarita',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Chiedi la familiarità.

Dì: "Nella sua famiglia ci sono stati casi di patologie importanti? Per esempio, diabete, tumori, malattie cardiache?"

Se dice nessuna: "Perfetto, nessuna familiarità rilevante." e procedi.`
    },
    edges: [
      {
        id: 'edge_famiglia_to_chiusura',
        destination_node_id: 'istruzioni_chiusura',
        transition_condition: {
          type: 'prompt',
          prompt: 'Il paziente ha risposto riguardo alla familiarità patologica.'
        }
      }
    ]
  },
  {
    id: 'istruzioni_chiusura',
    type: 'conversation',
    instruction: {
      type: 'prompt',
      text: `Dai le istruzioni finali e chiudi la chiamata.

Dì: "Abbiamo terminato le domande. Ecco cosa deve ricordare per il giorno della visita:

Primo: porti con sé un documento d'identità e la tessera sanitaria.
Secondo: porti la lista aggiornata dei farmaci che assume.
Terzo: se ha esami recenti, come analisi del sangue o radiografie, li porti con sé.

Le informazioni che mi ha fornito saranno trasmesse al medico, così la visita sarà mirata e veloce."

Poi dì: "La ringrazio molto per la sua disponibilità e pazienza. Le auguro una buona giornata e un buon proseguimento. Arrivederci!"

Termina la chiamata.`
    },
    edges: []
  }
];

// ─── Step 2: Crea il Conversation Flow ────────────────────────────────────

console.log('📝 Step 1: Creazione Conversation Flow (VERO)...\n');

// Mostra la mappa dei nodi
console.log('   📊 Mappa dei nodi:');
nodes.forEach((node, i) => {
  const prefix = i === 0 ? '🟢' : (node.edges.length === 0 ? '🔴' : '⚪');
  const targets = node.edges.length > 0
    ? `→ [${node.edges.map(e => e.destination_node_id).join(', ')}]`
    : '→ (fine chiamata)';
  console.log(`      ${prefix} ${node.id} ${targets}`);
});
console.log('');

const flowResponse = await retellClient.conversationFlow.create({
  model_choice: {
    type: 'cascading',
    model: 'gpt-4.1',
  },
  model_temperature: 0.4,
  start_speaker: 'agent',
  global_prompt: globalPrompt,
  start_node_id: 'saluto_verifica',
  nodes: nodes,
  default_dynamic_variables: {
    patient_name: config.default_dynamic_variables?.patient_name || 'Rossi',
    patient_title: config.default_dynamic_variables?.patient_title || 'Signor',
    hospital_name: config.default_dynamic_variables?.hospital_name || 'Ospedale San Raffaele',
    specialty: config.default_dynamic_variables?.specialty || 'Cardiologia',
    appointment_date: config.default_dynamic_variables?.appointment_date || 'lunedì 5 maggio',
    appointment_time: config.default_dynamic_variables?.appointment_time || 'ore 10:30',
  },
});

const conversationFlowId = flowResponse.conversation_flow_id;
console.log(`   ✅ Conversation Flow creato: ${conversationFlowId}`);
console.log(`   📈 ${nodes.length} nodi configurati\n`);

// ─── Step 3: Crea il Voice Agent con il Conversation Flow ─────────────────

console.log('🤖 Step 2: Creazione Voice Agent (Conversation Flow)...');

const agentConfig = config.agent || {};

const agentResponse = await retellClient.agent.create({
  response_engine: {
    type: 'conversation-flow',
    conversation_flow_id: conversationFlowId,
  },
  agent_name: agentConfig.agent_name || 'Screening Medico — Conversation Flow',
  voice_id: agentConfig.voice_id || '11labs-Paola',
  voice_speed: agentConfig.voice_speed || 1.0,
  voice_temperature: agentConfig.voice_temperature || 0.7,
  volume: agentConfig.volume || 1.1,
  enable_dynamic_voice_speed: false,
  language: agentConfig.language || 'it-IT',
  responsiveness: 0.7,              // MEDIO: risponde più rapidamente dopo che il paziente finisce
  interruption_sensitivity: 0.6,    // MEDIO-BASSO: non taglia il paziente
  enable_backchannel: true,
  backchannel_frequency: 0.4,       // BASSO: pochi "sì/capisco" per non interrompere
  backchannel_words: ['capisco', 'certo'],
  reminder_trigger_ms: 15000,       // 15s di silenzio prima del reminder
  reminder_max_count: 2,
  end_call_after_silence_ms: 45000, // 45s silenzio prima di chiudere
  max_call_duration_ms: 600000,
  post_call_analysis_data: config.post_call_analysis_data || [],
  post_call_analysis_model: config.post_call_analysis_model || 'gpt-4o',
  analysis_successful_prompt: config.analysis_successful_prompt || '',
  analysis_summary_prompt: config.analysis_summary_prompt || '',
  analysis_user_sentiment_prompt: config.analysis_user_sentiment_prompt || '',
  boosted_keywords: agentConfig.boosted_keywords || [],
});

const agentId = agentResponse.agent_id;
console.log(`   ✅ Agent creato: ${agentId}\n`);

// ─── Step 4: Salva gli ID ─────────────────────────────────────────────────

console.log('💾 Step 3: Salvataggio ID...');

// Salva deployment specifico del flow
const flowDeployment = {
  conversation_flow_id: conversationFlowId,
  flow_agent_id: agentId,
  agent_name: agentResponse.agent_name,
  voice_id: agentResponse.voice_id,
  agent_type: 'conversation-flow',
  created_at: new Date().toISOString(),
};
writeFileSync(
  join(__dirname, 'deployment_info_flow.json'),
  JSON.stringify(flowDeployment, null, 2)
);
console.log('   ✅ Salvato in deployment_info_flow.json');

// Aggiorna deployment_info.json principale
const mainDeployPath = join(__dirname, 'deployment_info.json');
const mainDeploy = existsSync(mainDeployPath)
  ? JSON.parse(readFileSync(mainDeployPath, 'utf-8'))
  : {};
mainDeploy.flow_agent_id = agentId;
mainDeploy.conversation_flow_id = conversationFlowId;
writeFileSync(mainDeployPath, JSON.stringify(mainDeploy, null, 2));
console.log('   ✅ Aggiunto flow_agent_id in deployment_info.json');

console.log(`
╔═══════════════════════════════════════════════════════════╗
║  ✅ TRUE CONVERSATION FLOW COMPLETATO!                   ║
╠═══════════════════════════════════════════════════════════╣
║                                                           ║
║  Flow ID:   ${conversationFlowId.padEnd(39)}║
║  Agent ID:  ${agentId.padEnd(39)}║
║  Lingua:    it-IT                                         ║
║  Voce:      ${(agentResponse.voice_id || '').padEnd(39)}║
║  Tipo:      Conversation Flow (${String(nodes.length)} nodi)${' '.repeat(Math.max(0, 17 - String(nodes.length).length))}║
║                                                           ║
║  📊 Flow:                                                 ║
║  saluto → conferma → consenso → tipo_visita →             ║
║  motivo → storia → farmaci → allergie →                   ║
║  familiarità → istruzioni + chiusura                      ║
║  ↳ ripianificazione (se paziente cancella)                ║
║                                                           ║
║  Prossimi passi:                                          ║
║  1. Avvia il server:  npm start                           ║
║  2. Apri il browser:  http://localhost:3000               ║
║  3. Scegli l'agente Flow dalla pagina! 🎤                 ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
`);
