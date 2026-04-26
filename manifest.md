# Celia

**L'assistente vocale AI che chiama i pazienti prima della visita e prepara tutto per il medico.**

---

## Il problema

Ogni giorno, ambulatori e studi medici perdono tempo prezioso in attività ripetitive prima delle visite:

- Chiamare i pazienti per confermare l'appuntamento
- Scoprire all'ultimo che il paziente non può venire — lasciando buchi in agenda
- Raccogliere anamnesi, farmaci e allergie a voce durante i primi minuti della visita
- Rincorrere pazienti indecisi che "forse vengono, forse no"

Il risultato: il medico inizia ogni visita partendo da zero, il front desk è sommerso di telefonate, e gli slot cancellati all'ultimo non vengono recuperati.

---

## La soluzione

**Celia è un'assistente vocale AI che chiama ogni paziente 48 ore prima dell'appuntamento.**

In una telefonata di 5 minuti, Celia:

1. **Conferma la presenza** — "Mi conferma che verrà all'appuntamento di giovedì?"
2. **Ripianifica se necessario** — Se il paziente non può venire, propone una nuova data e aggiorna il calendario
3. **Gestisce gli indecisi** — Propone una richiamata a 24 ore. Se non risponde, annulla e libera lo slot
4. **Raccoglie l'anamnesi** — Motivo della visita, storia clinica, farmaci in corso, allergie, familiarità
5. **Genera un report strutturato** — Il transcript della chiamata viene elaborato da Gemini AI e trasformato in una scheda medica pre-compilata

Quando il paziente entra in ambulatorio, il medico ha già tutto davanti. La visita inizia dal problema, non dalle domande.

---

## Come funziona

```
Paziente prenotato
       │
       ▼
Celia chiama (48h prima)
       │
       ├── ✅ Conferma → Screening clinico → Report AI
       │
       ├── ❌ Non può venire → Ripianificazione calendario
       │
       └── 🤷 Indeciso → Richiamata 24h → Annullamento automatico
                                          + CUP per riprenotare
```

### La conversazione

Celia segue un percorso strutturato a **12 nodi**, non improvvisa:

| Fase | Cosa fa |
|------|---------|
| Saluto | Si presenta, verifica l'identità del paziente (Signor/Signora) |
| Conferma | Chiede se verrà all'appuntamento |
| Consenso | Chiede 5 minuti per lo screening pre-visita |
| Tipo visita | Prima visita o controllo? |
| Motivo | Perché viene? Sintomi principali |
| Storia clinica | Patologie pregresse, interventi, ricoveri |
| Farmaci | Terapie in corso, dosaggi |
| Allergie | A farmaci, alimenti, altro |
| Familiarità | Patologie in famiglia rilevanti |
| Istruzioni | Cosa portare, dove andare, digiuno se necessario |
| Chiusura | Ringrazia e saluta |

### Il report

A fine chiamata, il transcript viene inviato a **Gemini AI** che produce una scheda medica HTML strutturata con tutti i campi compilati — pronta da stampare o allegare alla cartella clinica.

---

## Stack tecnologico

| Componente | Tecnologia | Ruolo |
|------------|-----------|-------|
| Voce AI | [Retell AI](https://retellai.com) | Conversation Flow a 12 nodi, voce italiana (11labs-Paola) |
| Report | [Google Gemini](https://ai.google.dev) | Trasforma il transcript in scheda medica strutturata |
| Calendario | [Google Calendar API](https://developers.google.com/calendar) | Conferma, cancella e ripianifica appuntamenti |
| Backend | Node.js + Express | Orchestrazione chiamate, polling, generazione report |
| Frontend | HTML + JS + WebRTC | Demo interattiva nel browser, nessun telefono necessario |

---

## Caratteristiche della conversazione

Celia non è un chatbot. È progettata per sembrare una persona vera al telefono:

- **Non interrompe** — aspetta che il paziente finisca di parlare
- **Non fa monologhi** — una domanda alla volta, poi pausa
- **Riconosce l'indecisione** — distingue "sì", "no" e "forse"
- **Sa il nome del paziente** — usa Signor/Signora + cognome
- **Parla italiano** — voce naturale, ritmo calmo, tono professionale

---

## Stato del progetto

| Funzionalità | Stato |
|-------------|-------|
| Chiamata browser (WebRTC) | ✅ Funzionante |
| Conversation Flow 12 nodi | ✅ Funzionante |
| Genere M/F (Signor/Signora) | ✅ Funzionante |
| Report Gemini AI | ✅ Funzionante |
| Gestione indecisi (24h) | ✅ Funzionante |
| Google Calendar integration | ✅ Configurato |
| Chiamata telefonica (SIP) | 🔜 Richiede numero Retell |
| Webhook produzione | 🔜 Richiede URL pubblico |
| Autenticazione utenti | 🔜 Da implementare |
| Dashboard multi-paziente | 🔜 Da implementare |

---

## Visione

Celia è il primo punto di contatto tra paziente e struttura sanitaria. L'obiettivo non è sostituire il medico, ma liberarlo da 10 minuti di burocrazia per ogni visita — restituendogli il tempo per quello che sa fare meglio: curare.
