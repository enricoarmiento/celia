# 🏥 Screening Medico — Voice AI Agent

**Un assistente vocale AI che chiama i pazienti prima della visita medica, raccoglie informazioni cliniche e genera un report pre-compilato per il medico.**

Costruito con [Retell AI](https://retellai.com) + [Google Gemini](https://ai.google.dev) + [Google Calendar API](https://developers.google.com/calendar).

---

## 📋 Cosa fa questo progetto

Il sistema simula una **telefonata pre-visita** in cui un agente vocale AI:

1. **Chiama il paziente** (via browser o telefono) 48h prima dell'appuntamento
2. **Verifica l'identità** ("Buongiorno, parlo con il Signor Rossi?")
3. **Conferma la presenza** all'appuntamento
4. **Gestisce la ripianificazione** se il paziente non può venire (integrazione Google Calendar)
5. **Raccoglie informazioni cliniche**: motivo visita, storia clinica, farmaci, allergie, familiarità
6. **Fornisce istruzioni** per il giorno della visita
7. **Genera un report medico pre-compilato** (via Gemini AI) pronto per il medico

---

## 🏗 Architettura del sistema

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│   Browser    │────▶│  server.js   │────▶│  Retell AI   │
│  (Frontend)  │◀────│  (Express)   │◀────│  (Voice AI)  │
└──────────────┘     └──────┬───────┘     └──────────────┘
                            │
                    ┌───────┴───────┐
                    │               │
              ┌─────▼─────┐  ┌─────▼─────┐
              │  Gemini   │  │  Google   │
              │  (Report) │  │ Calendar  │
              └───────────┘  └───────────┘
```

### Flusso dati

1. L'utente compila il form nel browser (nome, ospedale, specialità, data, sesso M/F)
2. Il frontend chiama `POST /api/call/web` → il server crea una Web Call via Retell SDK
3. Retell restituisce un `access_token` → il browser lo usa per aprire la connessione audio WebRTC
4. L'agente vocale parla con il paziente seguendo il **Conversation Flow** (11 nodi)
5. Alla fine della chiamata, Retell analizza il transcript (post-call analysis)
6. Il server polling rileva che la chiamata è terminata e salva il report
7. Il frontend chiama `POST /api/scheda-medica/:callId` → il server manda il transcript a Gemini → HTML report

---

## 📁 Struttura dei file

```
retell_agent/
├── server.js                    # Server Express — cuore del sistema
├── setup_agent.js               # Crea l'agente "Single Prompt" via API
├── setup_agent_flow.js          # Crea l'agente "Conversation Flow" via API
├── setup_google_calendar.js     # Wizard interattivo per OAuth2 Google Calendar
├── google_calendar.js           # Modulo Google Calendar (CRUD eventi)
├── test_call.js                 # Script per testare una chiamata outbound
│
├── retell_config.json           # Config agente Single Prompt (prompt, voice)
├── retell_config_flow.json      # Config agente Conversation Flow (stati, transizioni)
│
├── public/
│   ├── index.html               # Frontend — UI completa con form e report
│   └── retell-bundle.js         # SDK Retell per browser (bundled)
│
├── call_reports/                # Report generati (JSON, TXT, trascrizioni)
├── deployment_info.json         # ID agenti deployati (generato)
├── deployment_info_flow.json    # ID flow agent deployato (generato)
│
├── .env                         # API keys (RETELL_API_KEY, GEMINI_API_KEY)
├── .gitignore                   # Esclude .env, credentials, report
└── package.json                 # Dipendenze e scripts npm
```

---

## 🔧 Come funziona ogni componente

### 1. `server.js` — Il cuore del sistema

**Cosa fa:** Server Express che gestisce tutto il backend.

**Endpoint principali:**

| Metodo | Endpoint | Cosa fa |
|--------|----------|---------|
| `POST` | `/api/call/web` | Crea una Web Call (browser → voce AI) |
| `POST` | `/api/call/outbound` | Crea una chiamata telefonica in uscita |
| `POST` | `/api/call/batch` | Chiamate batch a più pazienti |
| `GET` | `/api/call/:callId` | Stato e dettagli di una chiamata |
| `GET` | `/api/calls` | Elenco chiamate recenti |
| `GET` | `/api/poll/:callId` | Forza il check dello stato di una chiamata |
| `GET` | `/api/report/:callId` | Report clinico generato |
| `POST` | `/api/scheda-medica/:callId` | Genera scheda medica pre-compilata via Gemini |
| `GET` | `/api/calendar/status` | Stato configurazione Google Calendar |
| `POST` | `/webhook/retell` | Webhook per eventi Retell (opzionale) |

**Meccanismo di polling:** Il server controlla lo stato delle chiamate attive ogni 5 secondi. Quando una chiamata termina, scarica il transcript e l'analisi post-chiamata da Retell, estrae i dati clinici e salva tutto in `call_reports/`.

**Integrazione Google Calendar:** Dopo l'analisi post-chiamata, se il paziente ha detto che non può venire (`conferma_presenza === 'disdetto'`) e ha indicato una data preferita (`nuova_data_preferita`), il server automaticamente:
- Cancella l'evento originale dal calendario
- Crea un nuovo evento alla data preferita
- Salva il link al nuovo evento nel report

**Integrazione Gemini:** L'endpoint `/api/scheda-medica/:callId` prende il transcript della chiamata, lo invia a Gemini (`gemini-2.5-flash`) con un prompt strutturato, e ottiene un report HTML formattato con tutti i campi clinici compilati.

### 2. `setup_agent_flow.js` — Creazione del Conversation Flow

**Cosa fa:** Crea un vero **Conversation Flow** su Retell via API.

**La differenza tra i tipi di agente Retell:**

| Tipo | API | Comportamento |
|------|-----|---------------|
| **Single Prompt** | `client.llm.create()` → `general_prompt` | Un prompt unico, l'AI decide il flusso |
| **Multi Prompt** | `client.llm.create()` → `states[]` | Stati con transizioni, ma classificato "Multi Prompt" |
| **Conversation Flow** ✅ | `client.conversationFlow.create()` → `nodes[]` + `edges[]` | Vero flow a nodi con editor visuale |

**Struttura del flow (11 nodi):**

```
saluto_verifica
  │
  ▼
conferma_appuntamento
  ├── ✅ Sì → consenso_tempo → tipo_visita → motivo_principale
  │         → storia_clinica → terapia_farmacologica
  │         → allergie → familiarita → istruzioni_chiusura ⏹
  │
  └── ❌ No, ma ripianifica → ripianificazione ⏹
```

**Ogni nodo ha:**
- `id`: identificativo unico
- `type`: `'conversation'`
- `instruction`: il prompt che dice all'AI cosa fare in quello stato
- `edges[]`: le transizioni possibili, ognuna con:
  - `transition_condition.prompt`: la condizione in linguaggio naturale
  - `destination_node_id`: dove andare

**Parametri di timing dell'agente:**

| Parametro | Valore | Perché |
|-----------|--------|--------|
| `responsiveness` | `0.5` | Aspetta di più prima di rispondere — dà tempo al paziente |
| `interruption_sensitivity` | `0.6` | Non taglia il paziente a metà frase |
| `backchannel_frequency` | `0.4` | Pochi "capisco/certo" per non sembrare interruzioni |
| `reminder_trigger_ms` | `15000` | 15s di silenzio prima di ricordare al paziente |
| `end_call_after_silence_ms` | `45000` | 45s prima di chiudere la chiamata per silenzio |
| `voice_speed` | `1.0` | Velocità uniforme, né troppo lenta né troppo veloce |

**Variabili dinamiche:** Ogni chiamata passa variabili come `{{patient_name}}`, `{{patient_title}}` (Signor/Signora), `{{hospital_name}}`, `{{specialty}}`, `{{appointment_date}}`, `{{appointment_time}}` che vengono sostituite nei prompt dei nodi.

### 3. `google_calendar.js` — Modulo Google Calendar

**Cosa fa:** CRUD completo sugli eventi Google Calendar.

**Funzioni esportate:**

| Funzione | Cosa fa |
|----------|---------|
| `isGoogleCalendarConfigured()` | Verifica se le credenziali OAuth2 sono presenti |
| `getCalendarClient()` | Crea un client autenticato Google Calendar |
| `createAppointment({...})` | Crea un nuovo evento sul calendario |
| `cancelAppointment(eventId)` | Cancella un evento esistente |
| `findAppointment(patientName, date)` | Cerca l'appuntamento originale del paziente |
| `rescheduleAppointment({...})` | Cerca → cancella → ricrea (la combo completa) |
| `findAvailableSlots(date, duration)` | Trova slot liberi in una data (freebusy API) |

**Flusso OAuth2:** Il file `setup_google_calendar.js` guida l'utente passo passo:
1. Chiede di creare un progetto su Google Cloud Console
2. Abilitare la Google Calendar API
3. Creare credenziali OAuth2 (tipo "Desktop App")
4. Scaricare il JSON e salvarlo come `google_credentials.json`
5. Apre il browser per l'autorizzazione
6. Salva i token in `google_tokens.json`

### 4. `public/index.html` — Frontend

**Cosa fa:** Interfaccia web completa per avviare e gestire le chiamate.

**Componenti UI:**
- **Form dati paziente**: nome, sesso (M/F toggle), ospedale, specialità, data/ora, indirizzo
- **Selettore agente**: Standard (Single Prompt) vs Conversational Flow
- **Pulsante chiamata**: avvia/termina la conversazione
- **Transcript live**: mostra la conversazione in tempo reale
- **Scheda medica**: generata automaticamente 3s dopo la fine della chiamata via Gemini
- **Pulsante stampa**: stampa la scheda medica pre-compilata

**Come funziona la connessione vocale:**
1. Il frontend chiama il server per creare una Web Call
2. Riceve un `access_token` da Retell
3. Usa `RetellWebClient` (SDK browser) per aprire una connessione WebRTC
4. L'audio del microfono viene inviato a Retell, che risponde con la voce sintetizzata
5. Gli eventi `update` forniscono il transcript in tempo reale

---

## 🚀 Setup e avvio

### Prerequisiti
- Node.js ≥ 18
- Un account [Retell AI](https://retellai.com) con API key
- Una API key [Google Gemini](https://aistudio.google.com/apikey)

### Installazione

```bash
# 1. Installa le dipendenze
npm install

# 2. Configura le API keys
#    Crea un file .env con:
#    RETELL_API_KEY=key_xxxxxxxx
#    GEMINI_API_KEY=AIzaSyXXXXXX

# 3. Crea l'agente Single Prompt
npm run setup

# 4. Crea l'agente Conversation Flow
npm run setup-flow

# 5. (Opzionale) Configura Google Calendar
npm run setup-calendar

# 6. Avvia il server
npm start
# oppure in modalità watch:
npm run dev

# 7. Apri il browser
open http://localhost:3000
```

---

## 🔑 API Keys utilizzate

| Servizio | Variabile | A cosa serve |
|----------|-----------|--------------|
| **Retell AI** | `RETELL_API_KEY` | Creazione agenti, gestione chiamate, voice AI |
| **Google Gemini** | `GEMINI_API_KEY` | Generazione report medico dal transcript |
| **Google OAuth2** | `google_credentials.json` | Autenticazione per Google Calendar API |

---

## 📊 Flusso completo di una chiamata

```
1. Utente compila form → clicca "Avvia Conversazione"
                │
2. POST /api/call/web → server crea Web Call via Retell SDK
                │
3. Retell restituisce access_token → browser apre WebRTC
                │
4. Conversazione vocale AI ↔ Paziente (11 nodi del flow)
                │
5. Chiamata termina → Retell elabora post_call_analysis
                │
6. Server polling rileva termine → scarica transcript + analisi
                │
7. Server salva report JSON/TXT in call_reports/
                │
8. Se paziente ha disdetto + data preferita → Google Calendar reschedule
                │
9. Frontend auto-chiama POST /api/scheda-medica/:callId
                │
10. Server invia transcript a Gemini → riceve HTML report
                │
11. Scheda medica pre-compilata mostrata nel browser (stampabile)
```

---

## 📚 Concetti tecnici appresi

### Retell AI — Voice Agent Platform
- **Retell LLM** = il "cervello" dell'agente (single/multi prompt)
- **Conversation Flow** = un tipo diverso di engine con nodi e edges (tipo grafo diretto)
- **Voice Agent** = l'entità che combina LLM + voce + lingua + parametri
- **Web Call** = chiamata vocale dentro il browser via WebRTC (nessun telefono)
- **Dynamic Variables** = variabili `{{nome}}` iniettate nel prompt a runtime
- **Post-Call Analysis** = schema JSON che Retell compila automaticamente a fine chiamata

### Google Gemini API
- Chiamata REST diretta a `generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash`
- Prompt strutturato che chiede un output JSON con campi specifici
- Il server estrae il JSON dalla risposta e lo trasforma in HTML

### Google Calendar API
- OAuth2 flow completo (come funziona client_id → consent screen → authorization code → access/refresh token)
- CRUD eventi con `googleapis` SDK
- FreeBusy API per trovare slot disponibili

### WebRTC & Real-time Audio
- Il browser cattura l'audio del microfono
- L'SDK Retell gestisce la connessione WebRTC
- Il transcript arriva in streaming via eventi `update`

### Polling vs Webhook
- In locale usiamo il polling (ogni 5s il server chiede a Retell "la chiamata è finita?")
- In produzione si usa un webhook (`POST /webhook/retell`) con un URL pubblico (ngrok/cloud)

---

## ⚠️ Limitazioni attuali

1. **Nessun numero telefonico** — funziona solo via browser (Web Call)
2. **Polling locale** — in produzione serve un webhook con URL pubblico
3. **Google Calendar** — richiede setup OAuth2 manuale (una tantum)
4. **Report Gemini** — richiede che il transcript sia sufficientemente lungo per estrarre dati clinici
5. **Nessuna autenticazione** — chiunque con accesso a localhost:3000 può avviare chiamate
