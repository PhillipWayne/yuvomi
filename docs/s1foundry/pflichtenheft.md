# Pflichtenheft: Yuvomi – Sparkassen-Integration

## Technische Festlegungen in Kürze

- **Eingebaut in Ihr Yuvomi:** Die Bankverbindung wird ein Teil des bestehenden Budget-Bereichs, kein Zusatzprogramm daneben. Ihre Haushalte installieren und aktualisieren Yuvomi wie bisher, und ohne Einrichtung ändert sich für sie nichts. *Ihre Vorgabe (RB-001, RB-002).*
- **Vermittlungsdienst Enable Banking:** Die Umsätze kommen über den zugelassenen Dienst Enable Banking (Finnland, PSD2-lizenziert). Jeder Haushalt meldet sich dort einmal selbst an. Für die private Nutzung mit eigenen Konten ist das nach heutigem Stand kostenlos. Weitere deutsche Banken bietet der Dienst ebenfalls an. *Entscheidung der Factory (OP-03).*
- **Läuft auf dem Server des Haushalts:** Alles läuft auf dem Gerät, auf dem Yuvomi heute schon läuft (Home-Server, NAS, Raspberry Pi). Der Server muss den Dienst im Internet erreichen können. Von außen erreichbar muss er nicht sein: Nach der Freigabe kehrt nur der Browser der Person zu Yuvomi zurück. *Entscheidung der Factory.*
- **Keine Bank-Passwörter in Yuvomi:** Anmeldung, PIN und TAN gibt man nur bei der Sparkasse ein, meist in der Sparkassen-App. Yuvomi speichert nur den Zugang des Haushalts zum Dienst und die Kennung der Freigabe, beides verschlüsselt. *Ihre Vorgabe (NFA-009, NFA-010).*
- **Gleiche Technik wie bisher:** Yuvomi bleibt bei Node.js, seiner eigenen Datenbankdatei (SQLite), seinen Bausteinen für die Oberfläche und seinen Übersetzungen in 27 Sprachen. Es kommt keine neue Fremdbibliothek hinzu, und damit gibt es auch keinen zusätzlichen Pflegeaufwand. *Vorgabe aus dem Bestand.*
- **Abruf nur auf Knopfdruck:** Yuvomi fragt die Bank nur, wenn eine Person „Umsätze abrufen“ wählt. Es gibt keinen Hintergrunddienst und keine Zeitsteuerung. *Ihre Vorgabe.*
- **Datensicherung wie bisher:** Neue Daten liegen in der bestehenden Datenbank und sind damit in jeder Sicherung enthalten. Wer eine Sicherung auf einem anderen Gerät einspielt, behält alle Buchungen, Regeln und Grenzen. Er muss dort nur den Zugang zum Dienst neu eintragen und die Freigaben erneuern. *Entscheidung der Factory (NFA-022).*
- **Geprüft wird automatisch:** Jede Anforderung wird mit automatischen Tests gegen einen nachgebauten Vermittlungsdienst geprüft. Ein echter Bankzugang wird dafür nicht gebraucht. Die Prüfung mit einem echten Sparkassen-Konto machen Sie bei der Abnahme. *Entscheidung der Factory.*

### Unsere Vorschläge zu Ihren offenen Punkten

**Offene Punkte**

- **OP-01 Termin:** Wir liefern den vollen Umfang in einem Stück und schlagen den **29.01.2027** als neuen Liefertermin vor. Begründung: Der Umfang umfasst 25 Funktionen, Übersetzungen in 27 Sprachen und Tests, das braucht mehrere Wochen. Für Sie heißt das: Die Abnahme beginnt Anfang Februar 2027.
- **OP-02 Projektfestlegung „keine Bankverbindung im Kern“:** Wir heben die Festlegung in Ihrem Repository auf. Abschnitt 1 von `docs/SCOPE.md` beschreibt künftig die Bankverbindung als eingebaute, freiwillige Funktion, und `docs/DECISIONS.md` erhält einen Eintrag mit der Begründung. Begründung: Regeln, Abgleich, Händler-Auswertung und der Schutz privater Konten greifen tief in das Budget ein, ein Zusatzmodul neben Yuvomi kann das nicht leisten. Für Sie heißt das: Ihr Yuvomi weicht an dieser Stelle dauerhaft von der Vorlage ab, aus der es stammt. Spätere Übernahmen von dort können mehr Abstimmung brauchen.
- **OP-03 Vermittlungsdienst:** Wir nehmen Enable Banking. Begründung: Der Dienst erlaubt die Anmeldung einzelner Privatleute ohne Firma und Vertrag, deckt die Sparkassen und weitere deutsche Banken ab und bietet eine Testumgebung. Für Sie heißt das: Jeder Haushalt legt dort ein kostenloses Konto mit einer „Anwendung“ an. Die Anleitung führt Schritt für Schritt durch.
- **OP-04 Benachrichtigungen:** Hinweise erscheinen nur in Yuvomi (A-18), nicht per Push oder E-Mail. Begründung: Der Hinweis gehört dorthin, wo man das Budget ansieht, und jeder zusätzliche Kanal müsste die Privatsphäre-Regeln ein zweites Mal einhalten. Für Sie heißt das: weniger Umfang. Ein Kanal lässt sich später ergänzen.
- **OP-05 Zeitraum:** Woche, Monat und Jahr genügen (A-20). Begründung: Damit sind alle gewünschten Auswertungen abgedeckt, und die bestehende Statistik bleibt unverändert bedienbar. Für Sie heißt das: Einen freien Von-bis-Zeitraum gibt es nicht.
- **OP-06 Abgleich:** Es bleibt bei gleichem Betrag auf den Cent und höchstens fünf Tagen Abstand (A-13). Begründung: Bei abweichenden Beträgen würden falsche Buchungen verbunden, und das fällt niemandem auf. Für Sie heißt das: Ein Abo mit geändertem Preis wird als neue Buchung übernommen, und die erwartete Zahlung bleibt stehen, bis man sie bestätigt oder löscht.
- **OP-07 Regeln:** Regeln sind nur persönlich (A-09). Begründung: Jede Person ordnet die Umsätze ihrer eigenen Konten ein, gemeinsame Regeln bräuchten eigene Rechte. Für Sie heißt das: Bei geteilten Konten legt der Eigentümer die Regeln an.
- **OP-08 Persönliche Grenzen:** Sie gelten nur für die verbundenen privaten Konten (A-17). Für Sie heißt das: Von Hand gebuchte private Ausgaben auf anderen Konten zählen nicht mit. Begründung: Nur so ist eindeutig, welche Ausgaben eine Grenze betrifft.
- **OP-09 Warnung vor dem Umstellen des Budget-Modus:** Ja. Will der Administrator auf gemeinsames Budget umstellen, während private verbundene Konten bestehen, fragt Yuvomi einmal nach und nennt deren Anzahl. Begründung: Durch die Umstellung würden private Umsätze für alle sichtbar, und das lässt sich nicht rückgängig machen. Für Sie heißt das: ein zusätzlicher Bestätigungsdialog in den Haushaltseinstellungen.
- **OP-10 Weitere Kontoarten:** Nur Girokonten (A-04). Begründung: Kreditkarten- und Sparkonten liefern die Sparkassen über den Dienst unterschiedlich oder gar nicht. Für Sie heißt das: Andere Konten werden in der Auswahl gezeigt, sind aber nicht wählbar.
- **OP-11 Private Umsätze und Haushaltsgrenzen:** Es bleibt so, wie das Lastenheft es beschreibt (A-25): Stand und Hinweis gelten je Person. Begründung: Andernfalls würde ein Hinweis die verborgene Kategorie verraten. Für Sie heißt das: Zwei Personen können beim selben Monatsplan unterschiedliche Stände sehen.

**Annahmen des Lastenhefts**

- **A-01 bis A-03 (Zugang und Rechte):** Wir setzen sie wie beschrieben um. Der Administrator hinterlegt einen Zugang für den Haushalt, Mitglieder mit Schreibrecht verbinden ihre Konten, und nur der Eigentümer ruft ab, erneuert, ändert die Sichtbarkeit und trennt. Begründung: Die Freigabe der Sparkasse gilt nur für die Person, die sie erteilt hat. Für Sie heißt das: Bei einem geteilten Konto sehen andere die Umsätze, abrufen können sie aber nicht.
- **A-04, A-05 (nur Girokonten in Euro, nur gebuchte Umsätze):** Wir setzen sie wie beschrieben um. Begründung: Vorgemerkte Umsätze ändern sich noch und würden zu Doppeln führen. Für Sie heißt das: Ein Umsatz erscheint erst, wenn die Bank ihn gebucht hat.
- **A-06 bis A-08 (privat = „Nur Betrag“):** Wir setzen sie wie beschrieben um und nutzen dafür die vorhandene Stufe „Nur Betrag“. Begründung: Diese Stufe gibt es schon, und sie hält den Kontostand für alle richtig. Für Sie heißt das: Die anderen sehen bei privaten Umsätzen Betrag und Datum, aber nicht wofür.
- **A-09 bis A-12 (Regeln):** Wir setzen sie wie beschrieben um. Eine Regel passt, wenn ihr Suchbegriff (mindestens zwei Zeichen) im Text vorkommt, Groß- und Kleinschreibung spielen keine Rolle. Begründung: Das ist leicht verständlich und vorhersagbar. Für Sie heißt das: Umsätze ohne passende Regel stehen unter „Nicht zugeordnet“.
- **A-13 bis A-15 (Abgleich):** Wir setzen sie wie beschrieben um (siehe OP-06). Bei einem privaten Konto werden nur Buchungen des Eigentümers abgeglichen. Begründung: Sonst würden Händler und Verwendungszweck eines privaten Kontos an einer Buchung erscheinen, die alle sehen. Für Sie heißt das: Gibt es keine eigene passende Buchung, wird der Umsatz als neue Buchung übernommen.
- **A-16, A-17 (Grenzen):** Wir setzen sie wie beschrieben um (siehe OP-08). Für Sie heißt das: Der vorhandene Monatsplan ist die Grenze des Haushalts, persönliche Grenzen kommen neu dazu. Begründung: Der Monatsplan bleibt so, wie er heute funktioniert.
- **A-18 (Hinweise nur in der Oberfläche):** Wir setzen sie wie beschrieben um (siehe OP-04).
- **A-19 (Hinweis sieben Tage vor Ablauf der Freigabe):** Wir setzen sie wie beschrieben um. Begründung: Eine Woche reicht, um die Freigabe in der Sparkassen-App zu erneuern. Für Sie heißt das: Ab dann erscheint im Budget ein Hinweis mit der Schaltfläche „Freigabe erneuern“.
- **A-20 (Zeiträume):** Wir setzen sie wie beschrieben um (siehe OP-05).
- **A-21 (Kontostand angleichen):** Wir setzen sie wie beschrieben um. Begründung: Ohne Angleichen stimmt der Kontostand nicht, weil die Bank nur einen Teil der Vergangenheit liefert. Für Sie heißt das: Ein neu angelegtes Konto zeigt sofort den Saldo der Bank.
- **A-22 (keine Erkennung von Umbuchungen):** Wir setzen sie wie beschrieben um. Für Sie heißt das: Eine Umbuchung zwischen zwei eigenen verbundenen Konten erscheint als Ausgabe und als Eingang. Begründung: Eine sichere Erkennung ist ohne Raten nicht möglich.
- **A-23 (Kosten trägt der Haushalt):** Wir setzen sie wie beschrieben um. Für Sie heißt das: Bei Enable Banking ist die private Nutzung nach heutigem Stand kostenlos. Ändert der Dienst seine Bedingungen, betrifft das den Haushalt, nicht Sie.
- **A-24 (Übersetzungen):** Die Factory übersetzt alle neuen Texte in alle 26 weiteren Sprachen, Deutsch ist die Vorlage. Begründung: So ist es im Projekt üblich. Für Sie heißt das: Die Übersetzungen sind maschinell erstellt und werden nur auf Vollständigkeit geprüft (siehe R-11).
- **A-25 (Stand je Person):** Wir setzen sie wie beschrieben um (siehe OP-11).

**Was Sie nicht beurteilen konnten**

- **Rücksprungadresse und HTTPS:** Die Bank leitet den Browser nach der Freigabe zu einer Adresse von Yuvomi zurück, die der Haushalt bei Enable Banking einträgt. Yuvomi zeigt diese Adresse in den Einstellungen an. Begründung: Der Dienst nimmt nur eingetragene Adressen an. Für Sie heißt das: Verlangt der Dienst dafür HTTPS, braucht der Haushalt eine HTTPS-Adresse für Yuvomi, wie sie die meisten Installationen hinter einem Reverse-Proxy schon haben (R-03).
- **Freigaben von Mitbewohnern:** Im kostenlosen Modus nimmt Enable Banking nur Konten an, die im Konto des Haushalts beim Dienst freigeschaltet sind. Die Anleitung erklärt, wie jedes Mitglied sein Konto dort einmal freischaltet. Für Sie heißt das: ein zusätzlicher Schritt beim ersten Einrichten (R-02).
- **Mehrere Konten in einer Freigabe:** Gibt eine Person bei der Sparkasse zwei Konten auf einmal frei, ist das eine gemeinsame Freigabe. Trennt sie eines davon, ruft Yuvomi dieses Konto nie wieder ab; die Freigabe bei der Sparkasse endet erst, wenn sie auch das letzte Konto trennt. Begründung: Der Dienst kann eine Freigabe nur als Ganzes widerrufen. Für Sie heißt das: Die übrigen Konten laufen nach dem Trennen eines Kontos ungestört weiter, und der Dialog beim Trennen sagt das.
- **Erneuern der Freigabe:** Beim Erneuern erkennt Yuvomi die bisher verbundenen Konten an ihrer IBAN wieder. Gibt die Person ein Konto dabei nicht erneut frei, zeigt Yuvomi es als „nicht freigegeben“ und bietet „Freigabe erneuern“ oder „Verbindung trennen“ an. Begründung: Die Sparkasse vergibt bei jeder Freigabe neue interne Kennungen. Für Sie heißt das: Erneuern geht ohne neues Zuordnen, und kein Konto wird ohne Zutun der Person getrennt.
- **Sichtbarkeit nachträglich ändern:** Stellt eine Person ein geteiltes Konto auf privat, werden alle daraus übernommenen Buchungen für andere auf „Nur Betrag“ gestellt. Hat Yuvomi einen Umsatz mit einer Buchung einer anderen Person abgeglichen, bleibt deren Buchung ihr gehören, verliert aber Händler und Verwendungszweck der Bank; beim Zurückstellen auf geteilt kommen sie wieder. Begründung: So bleibt die Arbeit der anderen Person erhalten, und trotzdem verrät keine Buchung etwas aus dem privaten Konto. Für Sie heißt das: Privat bedeutet ohne Ausnahme privat.

## Zielumgebung

**Server (Betrieb beim Haushalt)**

| Merkmal | Festlegung |
|---|---|
| Betriebsform | Selbst gehostet, eine Installation je Haushalt, wie im Bestand |
| Auslieferung | Bestehendes Container-Image (`linux/amd64`, `linux/arm64`, Basis `node:24-slim`) und bestehendes `dist`-Archiv. Installations- und Aktualisierungsweg bleiben unverändert (NFA-019) |
| Laufzeit ohne Container | Node.js ab 24.12 oder ab 26 (`engines.node` in `package.json`) auf Linux, macOS oder Windows, wie im Bestand |
| Mindestausstattung | 256 MB Arbeitsspeicher (NFA-006, NFA-007), wie im Bestand |
| Netz | Ausgehend HTTPS (Port 443) zu `api.enablebanking.com`. Eingehende Verbindungen aus dem Internet sind nicht nötig |
| Adresse von Yuvomi | Die bestehende Variable `BASE_URL` bildet die Rücksprungadresse `<BASE_URL>/api/v1/budget/bank/callback`. Ohne `BASE_URL` wird die Adresse aus dem Aufruf gebildet, mit dem der Administrator die Einstellungen öffnet, und dort angezeigt |
| Neue Umgebungsvariablen | `BANK_SECRETS_KEY` oder `BANK_SECRETS_KEY_FILE` (optional; fehlen beide, erzeugt Yuvomi den Schlüssel beim Start unter `.secrets/BANK_SECRETS_KEY` neben der Datenbank). `ENABLEBANKING_API_URL` (Vorgabe `https://api.enablebanking.com`; andere Werte nur mit `https://` oder auf Loopback-Adressen, für Tests) |

**Clients**

| Merkmal | Festlegung |
|---|---|
| Browser (Mindestversionen) | Chrome/Edge und andere Chromium-Browser ab 105, Firefox ab 115, Safari (macOS) ab 15.4, alle Browser auf iOS/iPadOS ab 15.4. Das ist die Untergrenze des Bestands (`build.target`, `docs/installation.md`) |
| Betriebssysteme der Clients | Beliebig, soweit dort einer der genannten Browser läuft: Windows, macOS, Linux, Android, iOS/iPadOS |
| Geräte | Smartphone, Tablet und Desktop, Bildschirmbreite ab 320 px (NFA-003). Hell- und Dunkelmodus (NFA-001, NFA-002) |
| Automatisch geprüft | Chromium über Puppeteer (siehe „Qualität und Prüfung“) |

**Nicht unterstützt:** Browser unter der genannten Untergrenze (dort erscheint wie bisher die Hinweisseite), native Apps, ein zentral gehosteter Betrieb für mehrere Haushalte, Abruf ohne Internetzugang des Servers, Banken außerhalb Deutschlands und Konten in anderen Währungen als Euro.

**Vorschau durch die Factory:** Das vorhandene `Dockerfile` im Wurzelordner baut und startet die Anwendung unverändert. Der Server liest den Port aus `PORT` (`server/index.js`) und beantwortet `/` mit `index.html`; auf einer leeren Datenbank startet dort die Einrichtung des ersten Administrators. Die Datenhaltung ist SQLite in der Anwendung (`DB_PATH=/data/yuvomi.db`), deshalb gibt es kein `preview.json`. Ohne hinterlegten Zugang zum Vermittlungsdienst zeigt die Vorschau das Budget wie bisher und in den Haushaltseinstellungen den Bereich „Bankverbindung“.

**Build-Ergebnis:** `npm run build` erzeugt `dist/` (statische Dateien der Oberfläche). Das Container-Image enthält `dist/`, `server/`, `public/` und die Laufzeitabhängigkeiten. Beides ist wie im Bestand.

## Technologien

| Kennung | Teil | Festlegung | Begründung | Herkunft |
|---|---|---|---|---|
| TE-001 | Grundlage | Bestandssoftware Yuvomi 2.x im Repository `PhillipWayne/yuvomi`, Basis `main`. Die Integration wird in den Kern eingebaut, nicht als Modul unter `modules/` | Regeln, Abgleich, Auswertung und Sichtbarkeit greifen in den Budget-Kern ein, ein Modul erreicht ihn nur über die öffentliche Schnittstelle | Vorgabe des Kunden (RB-001, RB-002); Einbau in den Kern: Entscheidung der Factory |
| TE-002 | Server | Node.js 24 LTS, JavaScript und TypeScript, ausschließlich mit löschbarer Syntax (Type Stripping), Express 5 | Das ist der Bestand. Neue Dateien unter `server/` werden `.ts` mit `erasableSyntaxOnly` | Vorgabe des Kunden (Bestand) |
| TE-003 | Oberfläche | TypeScript, DOM-API und lit-html 3, eigenes CSS nach `DESIGN.md`. Kein Komponenten-Framework, keine CSS-Bibliothek | Garantien 1 bis 5 in `CONTRIBUTING.md`, NFA-001 | Vorgabe des Kunden (Bestand) |
| TE-004 | Build | Vite 8 (`npm run build`), reproduzierbar | Bestand | Vorgabe des Kunden (Bestand) |
| TE-005 | Datenhaltung | SQLite über `better-sqlite3-multiple-ciphers` 13 (synchroner Treiber, Verschlüsselung der ganzen Datei mit `DB_ENCRYPTION_KEY`). Schemaänderungen als fortlaufende Migrationen in `server/migrations/`, Transaktionen ausschließlich mit `withTx()` | Bestand. Neue Daten sind damit automatisch in der Datensicherung (NFA-022) | Vorgabe des Kunden (Bestand) |
| TE-006 | Vermittlungsdienst | Enable Banking API (PSD2-Kontoinformationsdienst), REST/JSON | Private Selbstanmeldung möglich, deckt Sparkassen und weitere deutsche Banken ab, hat eine Testumgebung (OP-03) | Entscheidung der Factory |
| TE-007 | HTTP-Client | Das in Node eingebaute `fetch` (undici) mit `AbortSignal.timeout` | Ohne neue Abhängigkeit; HTTPS mit Zertifikatsprüfung ist dort Standard (NFA-014) | Entscheidung der Factory |
| TE-008 | Anmeldung am Dienst | JWT mit RS256, signiert mit `node:crypto`, ohne JWT-Bibliothek | Der Dienst verlangt genau dieses eine Format. Dafür lohnt keine Abhängigkeit | Entscheidung der Factory |
| TE-009 | Geheimnisse | AES-256-GCM mit `node:crypto`, Schlüssel `BANK_SECRETS_KEY` (32 Byte), erzeugt über den bestehenden Mechanismus `server/utils/auto-secrets.js` | Die Datenbank ist im Bestand nicht immer verschlüsselt, NFA-009 verlangt aber Verschlüsselung in jedem Fall | Entscheidung der Factory |
| TE-010 | Prüfung der Anfragen | Bestehende OpenAPI-Beschreibung (`server/openapi/`) mit ajv 8 über `validateRequest()` | Bestand. Jede neue Route wird dort beschrieben | Vorgabe des Kunden (Bestand) |
| TE-011 | Übersetzungen | Bestehendes System `public/locales/*.json` (27 Sprachen), `de` als Referenz. Server-Fehler tragen einen `reason`-Code, die Oberfläche übersetzt ihn | NFA-004; die Lint-Regel `GERMAN-TEXT` verbietet deutsche Texte in API-Antworten | Vorgabe des Kunden (NFA-004) |
| TE-012 | Tests | `node:test` gegen echtes SQLite (im Speicher oder Temp-Datei), Oberflächenmodule mit `test/test-browser-loader.mjs`, Browser-Tests mit Puppeteer 25 (Chromium), Barrierefreiheit mit axe-core 4, ein nachgebauter Vermittlungsdienst als `node:http`-Server im Test | Bestand plus eine Testattrappe, damit kein Dienst außerhalb des Arbeitsordners nötig ist | Bestand; Attrappe: Entscheidung der Factory |
| TE-013 | Statische Prüfungen | `tsc` 7 mit Baseline, oxlint 1 mit Projektregeln, dependency-cruiser 18, knip 6 | Bestand (`npm run typecheck`, `npm run lint`) | Vorgabe des Kunden (Bestand) |
| TE-014 | Abhängigkeiten | Keine neue npm-Abhängigkeit, weder für Server noch Oberfläche | Garantie 3 in `CONTRIBUTING.md`; alles Nötige liefern Node und der Bestand | Entscheidung der Factory |

## Architektur

### Bausteine

| Baustein | Ort | Zuständigkeit |
|---|---|---|
| B1 Dienst-Adapter | `server/services/bank/providers/enablebanking.ts` | Der einzige Code, der die API des Dienstes kennt: JWT, Endpunkte, Seitenweise Abfrage, Abbildung der Antworten auf das neutrale Format, Abbildung der Fehler auf `BankProviderError` |
| B2 Institutsliste | `server/services/bank/institutions.ts` | Filtert die Institute des Dienstes auf die angebotenen Banken. Hier und nur hier kommt eine weitere Bank hinzu (NFA-025) |
| B3 Tresor | `server/services/bank/secret-box.ts` | Ver- und Entschlüsseln von Zugangsdaten und Kennungen (Format siehe Datenmodell) |
| B4 Haushaltszugang | `server/services/bank/access.ts` | Hinterlegen, Prüfen, Ersetzen und Entfernen des Zugangs (FA-001) |
| B5 Freigabe-Ablauf | `server/services/bank/link-flow.ts` | Verbinden und Erneuern: Vorgang anlegen, Weiterleitung, Rücksprung prüfen, Kontenauswahl, Zuordnung der Konten der neuen Freigabe beim Erneuern, Abbruch (FA-002, FA-003, FA-006, FA-023, NFA-013) |
| B6 Verbindungen | `server/services/bank/connections.ts` | Übersicht, Zustand der Freigabe und der Konten, Sichtbarkeitswechsel, Kontostand angleichen, Trennen mit Widerruf beim letzten Konto (FA-004, FA-005, FA-022, FA-024, NFA-016) |
| B7 Übernahme | `server/services/bank/import.ts` mit `normalize.ts`, `matcher.ts`, `rules-engine.ts` | Umsätze eines Kontos in **einer** Transaktion übernehmen: Kennung bilden, Doppel ausschließen, abgleichen, Regeln anwenden, Buchungen schreiben, Abruf-Stand setzen (FA-008, FA-010, FA-011, FA-013, FA-015, FA-016, FA-017, NFA-023) |
| B8 Abruf-Aufträge | `server/services/bank/sync-jobs.ts` | Startet einen Abruf auf Anstoß, holt die Umsätze je Konto, ruft B7 auf, führt Fortschritt und Ergebnis im Speicher (FA-009, FA-025, NFA-008) |
| B9 Regeln | `server/services/bank/rules.ts` | Anlegen, Ändern, Sortieren, Löschen, Anwenden auf „Nicht zugeordnet“ (FA-012, FA-014) |
| B10 Grenzen und Hinweise | `server/services/budget-limits.ts` | Persönliche Grenzen, Berechnung der Hinweise je Person, Ausblenden (FA-019, FA-020, FA-021) |
| B11 Abo-Verlängerung | `server/services/subscription-renewal.js` | `renewBooking()` und das Zurücknehmen einer Verlängerung werden unverändert aus `server/routes/subscriptions.js` hierher verschoben, damit B7 sie aufrufen kann (Routen dürfen von Diensten nicht importiert werden) |
| B12 Routen | `server/routes/budget/bank.js`, `bank-rules.js`, `limits.js`, eingehängt in `server/routes/budget.js`; OpenAPI in `server/openapi/paths/budget-bank.js` | HTTP-Schicht: Rechte prüfen, Eingaben prüfen, Dienste aufrufen, Fehler mit `reason` beantworten |
| B13 Budget-Bestand | `server/authorize/rows/budget.ts`, `server/routes/budget/{entries,stats,accounts,helpers}.js`, `server/services/budget-slices.ts` | Maskierung um die neuen Felder erweitern; Statistik nach Händler; Filter `merchant`, `from`/`to`, `origin`; Export und Suche mit den neuen Feldern; Kennzeichen am Konto |
| B14 Oberfläche | `public/settings/pages/admin-bank.ts`; `public/pages/budget/views/bank-*.ts`, `public/pages/budget/dialogs/bank-*.ts`, Ergänzungen in `accounts.ts`, `plans.ts`, `stats.ts`, `entry-rows.ts`, `dialogs/entry-read.ts`, `filters.ts` | Alle Ansichten nach `DESIGN.md`, Texte über `t()` |
| B15 Dokumentation | `docs/` | Anleitung, Installation, Datenschutz, Spezifikation, Entscheidung, Änderungsprotokoll |

### Zusammenspiel

**Verbinden (AF-2):** Die Oberfläche ruft `POST /bank/flows` auf. B5 legt einen Vorgang mit zufälliger Kennung (`state`) an, gebunden an Person und Sitzung, gültig 15 Minuten. B1 holt beim Dienst die Weiterleitungsadresse, und der Browser geht zur Sparkasse. Der Rücksprung trifft `GET /bank/callback`. B5 prüft `state`, Person, Sitzung und Ablauf, tauscht `code` gegen die Freigabe (Session) des Dienstes, speichert Kennung und Kontenliste verschlüsselt am Vorgang und leitet auf `/budget?tab=accounts&bank_flow=<id>` weiter. Dort wählt die Person Konten, Ziel und Sichtbarkeit. Konten ohne IBAN, in anderer Währung als Euro, keine Girokonten oder schon verbunden (gleicher `account_key` in `budget_bank_accounts`) sind sichtbar, aber nicht wählbar. `POST /bank/flows/:id/complete` legt in einer Transaktion Verbindung, verbundene Konten und gegebenenfalls Budget-Konten an, löscht den Vorgang und startet über B8 die Erstübernahme.

**Abruf (AF-3):** `POST /bank/sync` (alle eigenen Konten oder eines) startet über `runDbJob()` einen Auftrag und antwortet sofort mit `202` und Auftragskennung. Die Oberfläche fragt `GET /bank/sync/:jobId` jede Sekunde ab. Je Konto holt B8 asynchron Saldo und alle Seiten der gebuchten Umsätze und ruft danach B7 synchron in **einem** `withTx()` auf. Zwischen Lesen und Schreiben liegt kein `await`. Ein Fehler bei einem Konto wird als Ergebnis dieses Kontos geführt, die anderen Konten laufen weiter (FA-025). Höchstens ein Auftrag je Person läuft gleichzeitig, ein zweiter Start liefert den laufenden. Aufträge leben im Speicher; nach einem Neustart ist ein laufender Auftrag weg, ohne halben Zustand (NFA-023).

**Übernahme eines Kontos (B7), in dieser Reihenfolge:**
1. Für jeden Umsatz die Kennung `txn_key` bilden (siehe Datenmodell) und alle Umsätze verwerfen, deren Kennung schon in `budget_bank_transactions` steht. Das gilt auch für gelöschte Buchungen (FA-010, FA-011, FA-024).
2. Für die Monate des Abrufzeitraums ±5 Tage die Vorkommen wiederkehrender Reihen erzeugen (`generateRecurringInstances`, Bestand), damit erwartete Buchungen als Kandidaten vorhanden sind.
3. Abgleich (FA-016), Umsätze nach Buchungsdatum aufsteigend. Kandidaten sind Buchungen auf demselben Budget-Konto mit `origin = 'manual'`, ohne `bank_match_prev`, nicht als Umbuchung geführt, mit gleichem Betrag in Cent (`ROUND(amount*100)`) und höchstens 5 Kalendertagen Abstand. Dazu zählen von Hand eingetragene, erwartete (`is_pending = 1`) und die mit einem aktiven Abo verknüpfte Buchung (`budget_subscriptions.budget_entry_id`). Bei privatem verbundenem Konto zählen nur Buchungen des Eigentümers. Gewählt wird der eindeutig kleinste Datumsabstand, bei Gleichstand gar keiner. Eine im selben Lauf verbundene Buchung ist kein Kandidat mehr. Wird verbunden, erhält die Buchung `date`, `bank_booking_date`, `merchant`, `remittance`, `is_pending = 0` und `bank_match_prev` (vorheriger Zustand und Rohdaten des Umsatzes). Gehört sie dem Eigentümer des verbundenen Kontos, erhält sie die Sichtbarkeit des Kontos (geteilt → `shared`, privat → `shared_amount`); Buchungen anderer Personen (nur bei geteiltem Konto möglich) behalten ihre Sichtbarkeit. Ist der Kandidat eine Abo-Buchung, verlängert B11 das Abo im selben Schritt.
4. Nicht verbundene Umsätze werden zu neuen Buchungen: Betrag mit Vorzeichen, `date = bank_booking_date`, Titel = Händler, sonst die ersten 100 Zeichen des Verwendungszwecks, sonst der übersetzte Text „Bankumsatz“ in der Sprache des Eigentümers. `owner_id = created_by = Eigentümer`, `visibility` aus dem verbundenen Konto (geteilt → `shared`, privat → `shared_amount`), Kategorie über B9-Regeln, sonst `__unassigned__`.
5. Eintrag in `budget_bank_transactions` für jeden verarbeiteten Umsatz; `last_sync_at`, Saldo laut Bank und gegebenenfalls `oldest_booking_date` am verbundenen Konto setzen; Suchindex wie bei jeder Buchung aktualisieren.
6. Ergebnis (neu, abgeglichen, nicht zugeordnet, Zeitraum) zurückgeben. Danach berechnet B10 die Hinweise der abrufenden Person für die Zusammenfassung.

**Sichtbarkeit ändern (FA-005):** `PATCH /bank/accounts/:id` setzt in **einem** `withTx()` die Sichtbarkeit des verbundenen Kontos und schreibt alle Buchungen um, die das Register `budget_bank_transactions` diesem Budget-Konto zuordnet (`kind = 'created'` und `kind = 'matched'`):
- Buchungen des Eigentümers des verbundenen Kontos (alle `created` und die eigenen `matched`): `visibility` wird `shared_amount` (privat) beziehungsweise `shared` (geteilt).
- Abgeglichene Buchungen anderer Personen: Bei „privat“ werden `merchant` und `remittance` geleert; die Werte bleiben nur in `bank_match_prev.txn`, das nie ausgegeben wird. Bei „geteilt“ werden sie aus `bank_match_prev.txn` wiederhergestellt. `visibility`, Titel, Kategorie, Notiz und Belege dieser Buchungen bleiben unverändert, denn sie gehören der anderen Person.

Damit trägt nach dem Wechsel auf „privat“ keine für andere lesbare Buchung mehr Händler oder Verwendungszweck des Kontos (Z6, FA-007, NFA-011), und nach dem Wechsel auf „geteilt“ sehen alle jede daraus übernommene Buchung vollständig. Der Suchindex der geänderten Buchungen wird im selben Schritt aktualisiert. Die gespeicherte vorherige Sichtbarkeit in `bank_match_prev` bleibt unberührt, sodass FA-017 weiterhin den Zustand vor dem Abgleich herstellt.

**Erneuern (FA-023):** Der Eigentümer startet `POST /bank/flows` mit `kind = 'renew'` und `connection_id`; das Institut kommt aus der Verbindung. Nach dem Rücksprung liefert der Dienst eine neue Session mit neuen Kontokennungen (`uid` gilt nur innerhalb einer Session). B5 ordnet die Konten der neuen Session den vorhandenen verbundenen Konten dieser Verbindung über `account_key` (SHA-256 der normalisierten IBAN) zu. `GET /bank/flows/:id` zeigt je bisher verbundenem Konto, ob es wieder freigegeben ist. `POST /bank/flows/:id/complete` schreibt dann in einem `withTx()`: neue `session_ref_enc`, `consent_granted_at`, `consent_valid_until`, `revoked_at = NULL`; je wiedergefundenem Konto die neue `account_ref_enc`; je nicht wieder freigegebenem Konto `account_ref_enc = NULL`. Neu freigegebene, bisher nicht verbundene Konten werden nicht gespeichert (NFA-015); sie werden über „Bankkonto verbinden“ hinzugefügt. Nach dem Schreiben widerruft B1 die alte Session (best effort). Findet B5 keines der bisherigen Konten wieder, bleibt die Verbindung unverändert, die neue Session wird widerrufen und die Antwort lautet `409 bank_renew_no_accounts`. Ein Konto mit `account_ref_enc = NULL` hat den Zustand „nicht freigegeben“: kein Abruf (`409 bank_account_not_granted`), angeboten werden „Freigabe erneuern“ und „Verbindung trennen“. `last_sync_at`, Zuordnung, Sichtbarkeit und Buchungen bleiben in jedem Fall stehen.

**Trennen (FA-024, NFA-016):** Eine Freigabe (Session) kann mehrere verbundene Konten tragen, und der Dienst widerruft Sessions nur als Ganzes. `DELETE /bank/accounts/:id` verfährt deshalb so:
- Hat die Verbindung noch weitere verbundene Konten, löscht B6 nur die Zeile in `budget_bank_accounts` mit Kontokennung, IBAN und Saldo. Die Session wird nicht widerrufen; Yuvomi fragt dieses Konto nie wieder ab, weil seine Kennung gelöscht ist. Die übrigen Konten bleiben abrufbar und erneuerbar.
- Ist es das letzte Konto der Verbindung, ruft B1 zuerst `revokeSession()` (best effort), danach löscht B6 Konto und Verbindung im selben Vorgang.

Der Bestätigungsdialog nennt im ersten Fall die übrigen Konten derselben Freigabe und dass die Freigabe bei der Sparkasse erst mit dem Trennen des letzten Kontos widerrufen wird. Das erfüllt NFA-016, denn einen Widerruf für einzelne Konten bietet der Dienst nicht an („soweit der Dienst das anbietet“); die Verbindungsdaten des getrennten Kontos werden in jedem Fall sofort gelöscht.

**Sichtbarkeit:** Alle Lesewege laufen weiter über `budgetFilter()`, `budgetCategoryExpr()` und `maskBudgetEntry()` aus `server/authorize/`. `maskBudgetEntry()` leert zusätzlich `merchant`, `remittance` und `rule_id`. `bank_match_prev` wird von keiner Route, keinem Export und keiner Suche ausgegeben; nach außen gibt es nur `bank_matched` (ja/nein). Die neue Händler-Auswertung nutzt denselben Sammelposten `__private__` wie die Kategorie-Auswertung. Damit gilt die Regel des Bestands ohne Admin-Vorrecht unverändert für alle neuen Felder (NFA-011).

**Abbildung privat/geteilt:** Ein privates verbundenes Konto entspricht der Bestandsstufe `shared_amount` („Nur Betrag“), ein geteiltes der Stufe `shared`. Im gemeinsamen Budget-Modus sehen alle alles; das erledigt der Bestand (FA-006). Die Stufe `private` des Bestands, bei der ein Betrag für andere gar nicht zählt, nutzt die Integration nicht.

### Ordnerstruktur (neu oder geändert)

```text
server/
  migrations/0298.ts … 0301.ts      neue Tabellen und Spalten (siehe Datenmodell)
  migrations/baseline.sql|json      nach scripts/build-schema-baseline.ts neu erzeugt
  table-owners.ts                   neue Tabellen -> Eigentümer "budget"
  services/bank/
    providers/types.ts              Schnittstelle BankProvider, BankProviderError
    providers/enablebanking.ts      B1
    institutions.ts                 B2 (Liste der angebotenen Banken)
    secret-box.ts                   B3
    access.ts  link-flow.ts  connections.ts                 B4–B6
    import.ts  normalize.ts  matcher.ts  rules-engine.ts    B7
    sync-jobs.ts  rules.ts                                  B8, B9
  services/budget-limits.ts         B10
  services/subscription-renewal.js  B11 (verschoben aus routes/subscriptions.js)
  services/user-removal.js          ergänzt: Verbindungen widerrufen (best effort)
  utils/auto-secrets.js             ergänzt: BANK_SECRETS_KEY
  routes/budget/bank.js  bank-rules.js  limits.js            B12
  routes/budget/{entries,stats,accounts,helpers}.js          B13
  authorize/rows/budget.ts          Maskierung der neuen Felder
  openapi/paths/budget-bank.js      Beschreibung aller neuen Routen
public/
  settings/pages/admin-bank.ts      Haushaltseinstellungen -> Bankverbindung
  settings/pages/modules-options.ts Bestätigung vor Umstellung des Budget-Modus (OP-09)
  pages/budget/views/bank-accounts.ts   Verbindungen im Tab "Konten"
  pages/budget/views/bank-notices.ts    Hinweise: Ablauf, Grenzen
  pages/budget/views/personal-limits.ts persönliche Grenzen im Tab "Plan"
  pages/budget/dialogs/bank-connect.ts  Bank wählen, Konten auswählen
  pages/budget/dialogs/bank-sync.ts     Fortschritt und Zusammenfassung
  pages/budget/dialogs/bank-rules.ts    Regelverwaltung
  locales/*.json                    neue Schlüssel unter budget.bank.*, settings.bank.*
test/
  fake-enablebanking.js             nachgebauter Dienst (node:http, freier Port)
  test-bank-*.js                    neue Suiten (siehe Qualität und Prüfung)
docs/
  bankverbindung.md                 Anleitung für Haushalte (Deutsch)
  installation.md, PRIVACY-FOR-SELFHOSTERS.md, SPEC.md, SCOPE.md, DECISIONS.md, test-suites.md
CHANGELOG.md
```

## Datenmodell und Datenhaltung

Alles liegt in der bestehenden SQLite-Datenbank (`DB_PATH`). Datumswerte sind `TEXT` im Format `YYYY-MM-DD`, Zeitpunkte `TEXT` im Format ISO-8601 UTC, wie im Bestand. Beträge sind `REAL` in Euro, gerundet mit `cents()` aus dem Bestand; verglichen wird über `ROUND(amount*100)`. Der „laufende Monat“ und „heute“ richten sich nach der Zeitzone des Haushalts (`server/utils/timezone.js`).

**Verschlüsselte Werte** (Spalten mit `_enc`): Format `v1:<iv base64>:<tag base64>:<ciphertext base64>`, AES-256-GCM mit 12 Byte IV und `BANK_SECRETS_KEY`. Lässt sich ein Wert nicht entschlüsseln (zum Beispiel nach Wiederherstellung auf einem anderen Gerät), gilt der Haushaltszugang als „neu eintragen“ und jede Verbindung als „Freigabe erneuern“ (NFA-022).

### Neue Tabellen

```sql
-- Zugang des Haushalts zum Vermittlungsdienst (höchstens eine Zeile)
CREATE TABLE budget_bank_access (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  provider         TEXT NOT NULL CHECK (provider IN ('enablebanking')),
  credentials_enc  TEXT NOT NULL,          -- {application_id, private_key_pem}
  environment      TEXT,                   -- 'PRODUCTION' | 'SANDBOX' laut Dienst
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL,
  last_verified_at TEXT
);

-- Bankverbindung (Freigabe)
CREATE TABLE budget_bank_connections (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider           TEXT NOT NULL,
  institution_name   TEXT NOT NULL,
  institution_country TEXT NOT NULL DEFAULT 'DE',
  session_ref_enc    TEXT,                 -- Kennung der Freigabe beim Dienst
  consent_granted_at TEXT NOT NULL,
  consent_valid_until TEXT NOT NULL,
  revoked_at         TEXT,                 -- vom Dienst als widerrufen gemeldet
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
-- Zustand wird beim Lesen berechnet: revoked_at gesetzt -> 'revoked';
-- consent_valid_until < heute -> 'expired'; <= heute + 7 Tage -> 'expiring'; sonst 'active'.
-- Je verbundenem Konto gilt zusätzlich: account_ref_enc IS NULL -> 'not_granted' (vor allen anderen Zuständen).

-- Verbundenes Konto
CREATE TABLE budget_bank_accounts (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  connection_id         INTEGER NOT NULL REFERENCES budget_bank_connections(id) ON DELETE CASCADE,
  budget_account_id     INTEGER NOT NULL UNIQUE REFERENCES budget_accounts(id) ON DELETE CASCADE,
  account_ref_enc       TEXT,              -- Kennung des Kontos in der aktuellen Session;
                                           -- NULL = bei der letzten Erneuerung nicht freigegeben
  iban                  TEXT NOT NULL,     -- normalisiert (Großbuchstaben, ohne Leerzeichen); nur gekürzt ausgegeben
  account_key           TEXT NOT NULL UNIQUE, -- SHA-256(IBAN); Zuordnung beim Erneuern, Grundlage von txn_key
  bank_name             TEXT,              -- Kontoname laut Bank
  currency              TEXT NOT NULL CHECK (currency = 'EUR'),
  visibility            TEXT NOT NULL CHECK (visibility IN ('shared', 'private')),
  oldest_booking_date   TEXT,
  imported_count        INTEGER NOT NULL DEFAULT 0,
  last_sync_at          TEXT,
  bank_balance          REAL,
  bank_balance_at       TEXT
);

-- Register aller je verarbeiteten Umsätze (Dublettenschutz, überdauert Trennen und Löschen)
CREATE TABLE budget_bank_transactions (
  txn_key           TEXT PRIMARY KEY,      -- SHA-256, siehe unten
  budget_account_id INTEGER REFERENCES budget_accounts(id) ON DELETE CASCADE,
  entry_id          INTEGER REFERENCES budget_entries(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('created', 'matched')),
  booking_date      TEXT NOT NULL,
  created_at        TEXT NOT NULL
);
CREATE INDEX idx_bank_txn_entry ON budget_bank_transactions(entry_id);

-- Kategorisierungsregel
CREATE TABLE budget_bank_rules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term        TEXT NOT NULL CHECK (length(term) BETWEEN 2 AND 100),
  field       TEXT NOT NULL CHECK (field IN ('merchant', 'remittance', 'both')),
  category    TEXT NOT NULL,              -- budget_categories.key
  subcategory TEXT NOT NULL DEFAULT '',   -- budget_subcategories.key oder ''
  sort_order  INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_bank_rules_owner ON budget_bank_rules(owner_id, sort_order);

-- Persönliche Ausgabengrenze
CREATE TABLE budget_personal_limits (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,                 -- Ausgabenkategorie
  amount   REAL NOT NULL CHECK (amount > 0),
  PRIMARY KEY (user_id, category)
);

-- Ausgeblendete Hinweise (nur laufender Monat; ältere werden beim Schreiben gelöscht)
CREATE TABLE budget_limit_dismissals (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL CHECK (kind IN ('household', 'personal')),
  category TEXT NOT NULL,
  month    TEXT NOT NULL,                 -- YYYY-MM
  PRIMARY KEY (user_id, kind, category, month)
);

-- Laufende Verbinde- und Erneuerungsvorgänge (höchstens 15 Minuten)
CREATE TABLE budget_bank_link_flows (
  id               TEXT PRIMARY KEY,       -- 32 Byte Zufall, hex; zugleich 'state'
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash     TEXT NOT NULL,          -- SHA-256 der Sitzungskennung
  kind             TEXT NOT NULL CHECK (kind IN ('connect', 'renew')),
  connection_id    INTEGER REFERENCES budget_bank_connections(id) ON DELETE CASCADE,
  institution_name TEXT NOT NULL,
  result_enc       TEXT,                   -- Session-Kennung, Gültigkeit, Kontenliste
  created_at       TEXT NOT NULL,
  expires_at       TEXT NOT NULL
);
```

**Ergänzung bestehender Tabellen:**

| Tabelle | Neue Spalte | Typ und Regel |
|---|---|---|
| `budget_entries` | `origin` | `TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','bank'))` |
| | `merchant` | `TEXT`, Händler oder Gegenpartei laut Bank (Lastschrift: Empfänger, Gutschrift: Auftraggeber) |
| | `remittance` | `TEXT`, Verwendungszweck (Zeilen mit Leerzeichen verbunden, höchstens 500 Zeichen) |
| | `bank_booking_date` | `TEXT` |
| | `category_manual` | `INTEGER NOT NULL DEFAULT 0`; wird 1, sobald eine Person die Kategorie einer Buchung mit `origin = 'bank'` von Hand setzt |
| | `rule_id` | `INTEGER REFERENCES budget_bank_rules(id) ON DELETE SET NULL` |
| | `bank_match_prev` | `TEXT` (JSON), nur bei abgeglichenen Buchungen, wird nie ausgegeben: `{date, is_pending, visibility, subscription?: {id, next_payment_date, occurrences_done, budget_entry_id, enabled, completed_at}, txn: {amount, booking_date, merchant, remittance}}`. `txn` ist zugleich die Quelle, aus der B6 Händler und Verwendungszweck beim Wechsel auf „geteilt“ wiederherstellt |
| `budget_accounts` | `bank_account_key` | `TEXT`, SHA-256 der IBAN; bleibt nach dem Trennen erhalten (Anzeige „Verbindung getrennt“, erneutes Verbinden ohne Doppel) |

Neue Indizes: `budget_entries(origin, category)` und `budget_entries(merchant)` für die Auswertung (NFA-007).

**Reservierter Kategorieschlüssel:** `__unassigned__` („Nicht zugeordnet“), neben den vorhandenen `__private__` und `__savings__`. Er ist keine Zeile in `budget_categories` und deshalb weder planbar noch als Ziel einer Regel wählbar. Die Oberfläche übersetzt ihn. Händler ohne Wert laufen in der Auswertung unter dem Schlüssel `__none__` („Ohne Händler“).

**Umsatzkennung `txn_key`:** `SHA-256(account_key + "|" + entry_reference)`, wenn der Dienst eine `entry_reference` liefert. Sonst `SHA-256(account_key + "|" + booking_date + "|" + Betrag in Cent + "|" + value_date + "|" + Gegenpartei + "|" + Verwendungszweck + "|" + n)`, wobei `n` die laufende Nummer gleicher Umsätze innerhalb der Antwort ist. Abrufzeiträume beginnen immer an einem ganzen Tag, deshalb bleibt `n` stabil (FA-011: zwei echte gleiche Umsätze ergeben zwei Kennungen). Weil die Kennung an der IBAN hängt, entstehen auch nach dem Trennen und erneuten Verbinden keine Doppel (FA-024).

**Abrufzeitraum:** Bei der Erstübernahme fragt Yuvomi den längsten Zeitraum ab, den der Dienst liefert (Parameter `strategy=longest`, FA-008). Danach fragt es ab dem Datum von `last_sync_at` minus 7 Tage ab. Die Überlappung fängt nachträglich gebuchte Umsätze, und das Register schließt Doppel aus.

**Löschregeln:** Das Trennen löscht die Zeile in `budget_bank_accounts`. Erst wenn danach keine Konten der Verbindung mehr übrig sind, wird die Session beim Dienst widerrufen und die Verbindung gelöscht (siehe „Trennen“ unter Architektur). Buchungen, Register und `bank_account_key` bleiben. Das Entfernen des Haushaltszugangs löscht alle Verbindungen. Wird eine Person gelöscht, löschen die Kaskaden ihre Verbindungen, Regeln, Grenzen und Ausblendungen; ihre Buchungen behandelt der Bestand wie bisher. Wird ein Budget-Konto gelöscht, entfällt dessen verbundenes Konto.

**Formatänderungen:** Jede Änderung ist eine neue, nur angehängte Migration in `server/migrations/` (`test:migrations-append-only`). `baseline.sql` und `baseline.json` werden mit `scripts/build-schema-baseline.ts` neu erzeugt, neue Tabellen werden in `server/table-owners.ts` mit Eigentümer `budget` eingetragen. Neue Spalten haben Vorgabewerte, mit denen bestehende Daten unverändert gelten (NFA-024). Der Inhalt von `_enc`-Werten trägt das Präfix `v1:`, damit ein künftiges Format daneben gelesen werden kann.

## Schnittstellen

### Innere Schnittstellen

**Oberfläche ↔ Server:** REST/JSON unter `/api/v1/budget/bank`, `/api/v1/budget/limits` sowie Erweiterungen bestehender Budget-Routen, beschrieben in der OpenAPI-Datei. Erfolgreiche Antworten haben die Form `{ data }`, Fehler die Form `{ error, code, reason, params? }` mit englischem `error` und maschinenlesbarem `reason`, wie im Bestand. Rechte: Budget-Modulrecht über die bestehende Prüfung (`read` oder `write`); Eigentümer- und Administratorprüfung in den Routen.

| Methode und Pfad | Recht | Zweck |
|---|---|---|
| `GET /bank/access` | Admin | Ob ein Zugang hinterlegt ist, von wem, seit wann, zuletzt geprüft, Rücksprungadresse; nie die Zugangsdaten |
| `PUT /bank/access` `{application_id, private_key}` | Admin, Sitzung | Prüfen beim Dienst und speichern; `400 bank_access_rejected` mit `params.field` |
| `DELETE /bank/access` | Admin, Sitzung | Freigaben beim Dienst widerrufen (best effort) und alle Verbindungen löschen |
| `GET /bank/status` | read | `{available, budget_mode, can_connect, private_allowed}` |
| `GET /bank/institutions?q=` | write | Gefilterte Institute (B2), ohne Logos von fremden Servern |
| `POST /bank/flows` `{institution, kind, connection_id?}` | write, Sitzung | Vorgang anlegen; `{flow_id, redirect_to}` |
| `GET /bank/callback?state&code` oder `&error` | Sitzung | Rücksprung; `303` auf `/budget?tab=accounts&bank_flow=<id>` oder `&bank_flow_error=<reason>` |
| `GET /bank/flows/:id` | Inhaber des Vorgangs | Verbinden: freigegebene Konten `{ref, name, iban_last4, currency, selectable, reason?}` und wählbare Budget-Konten. Erneuern: je bisher verbundenem Konto `{account_id, name, iban_last4, granted}` |
| `POST /bank/flows/:id/complete` `{accounts: [{ref, target: {new_name} \| {budget_account_id}, visibility}]}` | Inhaber | Verbinden: `{connection_id, job_id}`; `400 bank_private_requires_personal_mode`, `409 bank_account_already_linked`. Erneuern (ohne `accounts`): `{connection_id, renewed: [id], not_granted: [id]}`; `409 bank_renew_no_accounts` |
| `DELETE /bank/flows/:id` | Inhaber | Abbrechen, Freigabe beim Dienst löschen |
| `GET /bank/connections` | write | Eigene Verbindungen mit allen Angaben aus FA-022, je Verbindung ihre Konten mit eigenem Zustand; daraus nennt der Trennen-Dialog die übrigen Konten derselben Freigabe |
| `PATCH /bank/accounts/:id` `{visibility}` | Eigentümer | Sichtbarkeit ändern für alle Buchungen des Registers, auch abgeglichene (FA-005); `{updated_entries}` |
| `POST /bank/accounts/:id/align-balance` | Eigentümer | Anfangsbestand an den Saldo der Bank angleichen (FA-004) |
| `DELETE /bank/accounts/:id` | Eigentümer | Trennen (FA-024); `{revoked_consent: true \| false}` |
| `POST /bank/sync` `{account_id?}` | Eigentümer | Abruf starten; `202 {job_id}`; `409 bank_consent_expired`, `409 bank_account_not_granted` (bei „alle Konten“ als Ergebnis des betroffenen Kontos) |
| `GET /bank/sync/:jobId` | Starter des Auftrags | Fortschritt je Konto und Zusammenfassung mit Hinweisen |
| `POST /bank/entries/:id/unmatch` | Schreibrecht an der Buchung | Abgleich aufheben (FA-017) |
| `GET/POST /bank/rules`, `PUT/DELETE /bank/rules/:id`, `PUT /bank/rules/order` | write, nur eigene | Regeln (FA-012); `POST`/`PUT` liefern `unassigned_matches` |
| `POST /bank/rules/:id/apply` | write, nur eigene | Regel auf eigene „Nicht zugeordnet“-Buchungen anwenden (FA-014) |
| `GET/PUT/DELETE /limits/personal[/:category]` | write, nur eigene, nur getrennte Budgets | Persönliche Grenzen (FA-020) |
| `GET /limits/notices` | read | Hinweise der Person: Grenzen (FA-019 bis FA-021) und Ablauf der Freigaben (FA-022) |
| `POST /limits/notices/dismiss` `{kind, category}` | read | Für den laufenden Monat ausblenden |

Erweiterungen des Bestands: `GET /api/v1/budget` erhält die Filter `merchant` (auch `__none__`, `__private__`), `from`/`to` und `origin`, `category=__unassigned__` wirkt über den vorhandenen Filter. Buchungen tragen zusätzlich `origin`, `merchant`, `remittance`, `bank_booking_date`, `category_manual`, `bank_matched`, alle maskiert nach `maskBudgetEntry()`. `GET /api/v1/budget/stats` liefert zusätzlich `byMerchant: [{merchant, expenses, count}]` und bei `byCategory` die Anzahl `count`. `GET /api/v1/budget/accounts` liefert je Konto `bank: {linked, last_sync_at, is_owner, disconnected}` für alle Betrachter. Der CSV-Export erhält am Ende die Spalten `Merchant` und `Reference`; vorhandene Spalten bleiben, wie sie sind (NFA-024).

„Sitzung“ heißt: nur mit angemeldeter Browsersitzung, nicht mit API-Token (`403 bank_session_required`). Das betrifft Zugang, Verbinden und Erneuern, weil der Rücksprung an die Sitzung gebunden ist (NFA-013). Alle übrigen neuen Funktionen stehen auch API-Tokens mit dem Bereich `budget` offen, mit denselben Rechten und Sichtbarkeitsregeln.

**Dienst-Adapter (B1) ↔ übrige Bausteine** (`server/services/bank/providers/types.ts`):

```ts
interface BankProvider {
  verifyAccess(creds): Promise<{ environment: string; redirectUrls: string[] }>;
  listInstitutions(creds, country: 'DE'): Promise<Institution[]>;      // {name, country, maxConsentDays, sandbox}
  startAuthorization(creds, a: { institution: string; redirectUrl: string;
                                 state: string; validUntil: string }): Promise<{ url: string }>;
  createSession(creds, code: string): Promise<{ sessionRef: string; validUntil: string;
                                                accounts: ProviderAccount[] }>; // {accountRef, iban, name, currency, cashAccountType}
  getBookedBalance(creds, accountRef: string): Promise<{ amount: number; date: string } | null>;
  listBookedTransactions(creds, accountRef: string,
                         q: { dateFrom?: string; longest?: boolean }): Promise<ProviderTxn[]>;
                         // {entryReference|null, bookingDate, valueDate|null, amountCents (mit Vorzeichen),
                         //  currency, counterparty|null, remittance|null}
  revokeSession(creds, sessionRef: string): Promise<void>;
}
// Fehler: BankProviderError { code: 'unreachable' | 'access_invalid' | 'consent_expired'
//   | 'rate_limited' | 'institution_unavailable' | 'rejected', retryAfter?: string }
```

B7 bekommt nur `ProviderTxn[]` und kennt den Dienst nicht. Regeln, Abgleich, Grenzen, Auswertung, Sichtbarkeit und Datenhaltung hängen damit nicht von Bank oder Dienst ab (NFA-025).

### Äußere Schnittstelle: Enable Banking

- **Adresse und Format:** `ENABLEBANKING_API_URL` (Vorgabe `https://api.enablebanking.com`), JSON über HTTPS mit Zertifikatsprüfung (NFA-014). Zeitlimit 30 Sekunden je Anfrage, keine automatische Wiederholung.
- **Anmeldung:** Jede Anfrage trägt `Authorization: Bearer <JWT>`. Der JWT ist RS256-signiert mit dem privaten Schlüssel des Haushalts, Kopf `kid = application_id`, Inhalt `iss = "enablebanking.com"`, `aud = "api.enablebanking.com"`, `iat`, `exp = iat + 3600`.
- **Genutzte Endpunkte:** `GET /application` (Prüfen des Zugangs, Abgleich der eingetragenen Rücksprungadressen), `GET /aspsps?country=DE&psu_type=personal`, `POST /auth`, `POST /sessions`, `GET /sessions/{id}`, `DELETE /sessions/{id}`, `GET /accounts/{uid}/balances` (Vorrang `CLBD`, dann `ITBD`, dann `XPCD`), `GET /accounts/{uid}/transactions` mit `date_from`, `strategy=longest` und `continuation_key` bis zur letzten Seite. Übernommen werden nur `status = "BOOK"`. Das Vorzeichen kommt aus `credit_debit_indicator` (`DBIT` negativ).
- **Übertragene Daten:** Nur die im Lastenheft genannten (Zugang, Institut, Rücksprungadresse, `state`, Kennungen, Zeitraum). Keine Angaben zur Person, keine IP-Adresse und kein User-Agent des Browsers.
- **Fehlerabbildung:**

| Antwort des Dienstes | `BankProviderError.code` | Verhalten in Yuvomi |
|---|---|---|
| Netzfehler, Zeitüberschreitung, HTTP 5xx ohne Institutsbezug | `unreachable` | „Dienst nicht erreichbar, später erneut versuchen“; keine Änderung |
| HTTP 401/403 auf den JWT, unbekannte Anwendung | `access_invalid` | „Zugang des Haushalts ungültig, Administrator muss ihn erneuern“ |
| Session abgelaufen, widerrufen oder ungültig | `consent_expired` | Abruf unterbleibt; `revoked_at` beziehungsweise Ablauf wird gesetzt; Erneuerung wird angeboten |
| HTTP 429 | `rate_limited` | Begrenzung nennen, mit `Retry-After`, falls geliefert |
| Fehler des Instituts (ASPSP) | `institution_unavailable` | „Sparkasse gerade nicht verfügbar“ |
| Sonstige 4xx | `rejected` | Allgemeine Meldung mit Bitte um erneuten Versuch; Protokoll ohne Inhaltsdaten |

### Weitere Schnittstellen

Sparkasse: keine direkte Verbindung. Importe: keine.

## Umsetzung der Anforderungen

| Anforderung | Baustein | Lösungsidee |
|---|---|---|
| FA-001 | B3, B4, B12, B14 (`admin-bank.ts`) | Der Administrator fügt Application-ID und privaten Schlüssel ein. `verifyAccess()` prüft, erst danach wird verschlüsselt gespeichert, und die Antworten enthalten nur Metadaten. Ohne Zugang meldet `GET /bank/status` `available: false`, und die Oberfläche blendet alles aus |
| FA-002 | B1, B2, B5, B14 (`bank-connect.ts`) | Durchsuchbare Institutsliste, Weiterleitung über `POST /auth`, Kontenauswahl mit `iban_last4`. Abbruch oder Ablehnung löscht Vorgang und Session; nicht wählbar ist alles außer Euro-Girokonten |
| FA-003 | B5 | Ziel ist ein neues Girokonto (Name vorbelegt) oder ein eigenes, nicht archiviertes Budget-Konto ohne Verbindung. `UNIQUE(budget_account_id)` sichert „höchstens eines“ |
| FA-004 | B6, B7 | Bei einem neuen Konto: `starting_balance = Saldo − Summe der gebuchten Buchungen bis heute`. Bei einem vorhandenen Konto zeigt die Zusammenfassung die Abweichung, und `align-balance` gleicht auf Bestätigung an |
| FA-005 | B5, B6 | Sichtbarkeit beim Verbinden; `PATCH` schreibt im selben `withTx()` alle Buchungen des Registers um: eigene (`created` und `matched`) auf `shared`/`shared_amount`, abgeglichene fremde Buchungen verlieren bei „privat“ Händler und Verwendungszweck und erhalten sie bei „geteilt“ aus `bank_match_prev.txn` zurück (Architektur, „Sichtbarkeit ändern“) |
| FA-006 | B5, B6, B14 | Server lehnt `private` im gemeinsamen Modus ab, Oberfläche zeigt die Option deaktiviert mit Begründung; Moduswechsel wirkt über die bestehende Regel; Bestätigung vor dem Umstellen (OP-09) |
| FA-007 | B13 | `private` wird zu `shared_amount`. Maskierung, Sammelposten `__private__` und `budgetDetailsVisibleWhere()` greifen in Liste, Statistik, Export, Suche, Dashboard, REST und MCP, die Maske ist um die neuen Felder erweitert |
| FA-008 | B1, B7, B8 | Erstabruf mit `strategy=longest`; `oldest_booking_date` und `imported_count` am Konto, in der Übersicht angezeigt |
| FA-009 | B8, B14 (`bank-sync.ts`) | Abruf nur über `POST /bank/sync` des Eigentümers. Es gibt keinen Zeitplan und keinen Takt, Fortschritt kommt über Abfrage, `last_sync_at` ist für alle Betrachter sichtbar |
| FA-010 | B7, B13 | Normale Zeile in `budget_entries` mit `origin = 'bank'`, die Anzeige „von der Bank übernommen“ folgt aus `origin`. Spätere Abrufe überschreiben nichts, weil bekannte Kennungen übersprungen werden; vorgemerkte Umsätze werden nicht übernommen |
| FA-011 | B7 | Register `budget_bank_transactions` mit `txn_key` als Primärschlüssel; ein Konto wird in einer Transaktion übernommen |
| FA-012 | B9, B14 (`bank-rules.ts`) | CRUD und Reihenfolge eigener Regeln; „Regel aus dieser Buchung“ belegt Händler und Kategorie vor; Prüfung am Feld |
| FA-013 | B7 (`rules-engine.ts`) | Erste passende gültige Regel nach `sort_order`, Vergleich mit NFC und `toLowerCase()` als „enthält“, sonst `__unassigned__`, filterbar über `category` |
| FA-014 | B9 | Antwort nennt `unassigned_matches`; `apply` setzt nur eigene Buchungen mit `__unassigned__` und `category_manual = 0` |
| FA-015 | B13, B7, B9 | Jede Kategorieänderung von Hand an einer Bank-Buchung setzt `category_manual = 1`; Regeln und `apply` überspringen solche Buchungen |
| FA-016 | B7 (`matcher.ts`), B11 | Kandidatensuche und Entscheidung wie unter „Zusammenspiel“, Schritt 3; Abo-Kandidaten werden über die verschobene Verlängerung gebucht |
| FA-017 | B7, B11, B12 | `unmatch` stellt den Zustand aus `bank_match_prev` wieder her, leert Händler und Verwendungszweck und nimmt bei Abos die Verlängerung zurück; wurde das Abo inzwischen geändert, antwortet es mit `409 bank_unmatch_stale`. Aus `txn` entsteht die eigene Buchung mit Eigentümer und aktueller Sichtbarkeit des verbundenen Kontos, das Register zeigt auf sie (`kind = 'created'`); die Antwort ist nach `maskBudgetEntry()` maskiert |
| FA-018 | B13 (`stats.js`), B14 (`stats.ts`) | `byMerchant` über Ausgaben (`amount < 0`) mit Maske `__private__` und `__none__`, absteigend nach Summe. Klick filtert die Liste mit `from`/`to` und `merchant` beziehungsweise `category` |
| FA-019 | B10 | `computePlanProgress()` mit Filter der Person und Bereich „Haushalt“ (unabhängig von der Ansicht „Mein Budget“). Ein Hinweis entsteht, wenn `over === true` ist (nur laufender Monat), je Kategorie einer |
| FA-020 | B10, B14 (`personal-limits.ts`) | Summe der Ausgaben des laufenden Monats auf eigenen privaten verbundenen Budget-Konten mit `owner_id` der Person. Nur bei getrennten Budgets angeboten und berechnet |
| FA-021 | B10, B8, B14 (`bank-notices.ts`, `plans.ts`) | Hinweise werden beim Lesen je Person berechnet und nicht gespeichert; Ausblenden je Person, Art, Kategorie und Monat. Die Zusammenfassung des Abrufs enthält nur die Hinweise des Starters |
| FA-022 | B6, B10, B14 (`bank-accounts.ts`) | Übersicht aus `GET /bank/connections`, Zustand berechnet aus `consent_valid_until` und je Konto aus `account_ref_enc` („nicht freigegeben“), Ablaufhinweis über `GET /limits/notices` |
| FA-023 | B5, B1 | Vorgang `kind = 'renew'` am selben Weg; die Konten der neuen Session werden über `account_key` den vorhandenen Konten zugeordnet und erhalten die neue Kennung, nicht wieder freigegebene Konten werden „nicht freigegeben“; Zuordnung, Sichtbarkeit, Buchungen und `last_sync_at` bleiben, die alte Session wird widerrufen |
| FA-024 | B6, B1, B4 | Konto-Zeile in einem `withTx()` löschen; nur beim letzten Konto der Verbindung vorher `revokeSession()` (best effort) und die Verbindung mitlöschen; der Dialog nennt die übrigen Konten derselben Freigabe; Budget-Konto zeigt über `bank_account_key` „Verbindung getrennt“ |
| FA-025 | B1, B8, B14 | `BankProviderError` je Konto, übersetzt über `reason` mit nächstem Schritt; Übernahme nur nach vollständigem Abruf des Kontos |
| NFA-001 | B14 | Nur vorhandene Bausteine und Tokens aus `DESIGN.md`. Golden-Master- und Frontend-Audit-Suiten werden ergänzt, nicht mit Ausnahmen versehen |
| NFA-002 | B14 | Fokusführung über `dialog-focus.ts`, Beschriftungen, Live-Region für den Fortschritt; axe-core-Browsertest der neuen Ansichten im hellen und dunklen Modus |
| NFA-003 | B14 | Bestehende Layout-Muster; der Browsertest prüft 320 px ohne waagerechtes Scrollen |
| NFA-004 | B14 | Alle Texte als Schlüssel in allen 27 `locales/*.json`; `test:i18n`, `test:i18n-translated` |
| NFA-005 | B14 | Drei Schritte (Bank, Freigabe, Konten) mit Vorbelegung (neues Konto, geteilt); Nachweis bei der Abnahme |
| NFA-006 | B7 | Ein `withTx()` je Konto, vorbereitete Statements, Regeln einmal vorab geladen, Kandidaten je Konto einmal geladen und im Speicher indiziert; Leistungstest mit 2.000 Umsätzen |
| NFA-007 | B13 | Indizes auf `merchant` und `(origin, category)`, eine Abfrage je Aufschlüsselung; Leistungstest mit 20.000 Buchungen |
| NFA-008 | B8 | Netzwarten asynchron, Schreiben in einem kurzen synchronen Schritt je Konto; Test misst die Antwortzeit einer anderen Route während eines Abrufs |
| NFA-009 | B3, B4, B5 | AES-256-GCM für Zugang und Kennungen, keine Ausgabe in Antworten, Export und Protokoll; Test durchsucht Datei, Backup, Export, Protokoll und Antworten |
| NFA-010 | B5, B14 | Es gibt kein Eingabefeld für Bankdaten; Anmeldung nur über die Weiterleitung |
| NFA-011 | B13 | Durchsetzung auf dem Server in den Rechte-Hilfen; ein Test je Leseweg aus NFA-011 mit privatem Konto und zweiter Person (auch Admin) |
| NFA-012 | B12 | Eigentümerprüfung (`owner_id`) in jeder Verbindungsroute, `require-admin` für den Zugang; Negativtests |
| NFA-013 | B5 | `state` = Vorgangskennung, geprüft gegen Person, Sitzungs-Hash und `expires_at`, einmal verwendbar |
| NFA-014 | B1 | Nur `https://` (außer Loopback im Test), Zertifikatsprüfung von Node nicht abschaltbar |
| NFA-015 | B5, B7 | Nur gewählte Konten, nur die Felder des Datenmodells, keine weiteren Ziele außer dem Dienst |
| NFA-016 | B6, B1 | Verbindungsdaten des getrennten Kontos werden im selben Vorgang gelöscht; die Freigabe wird widerrufen, sobald der Dienst das kann, also mit dem letzten Konto der Session, weil er nur ganze Sessions widerruft; Buchungen bleiben |
| NFA-017 | alle | Protokolle nur mit IDs, Anzahlen, `reason` und HTTP-Status; Test prüft das Protokoll eines vollständigen Durchlaufs auf Testhändler, IBAN und Geheimnisse |
| NFA-018 | B15 | Abschnitt „Bankverbindung“ in `docs/PRIVACY-FOR-SELFHOSTERS.md` |
| NFA-019 | B15, `auto-secrets.js` | Auslieferung im bestehenden Image; Schlüssel entsteht von selbst; `docs/installation.md` nennt ausgehendes HTTPS, `BASE_URL` und Rücksprungadresse |
| NFA-020 | alle | Neue Spalten mit Vorgabewerten, Funktionen hinter `available`; die volle bestehende Testausführung läuft unverändert |
| NFA-021 | B8 | Der Dienst wird nur in B1 und nur beim Verbinden, Abrufen und Trennen gerufen; Budget und Auswertung lesen nur die Datenbank |
| NFA-022 | TE-005, B3 | Neue Tabellen liegen in der Datenbank und damit im Backup; nicht entschlüsselbare Werte führen zu „neu eintragen“ oder „erneuern“ |
| NFA-023 | B7, B8 | Erst vollständig abrufen, dann in einer Transaktion schreiben; das Register macht Wiederholungen wirkungslos |
| NFA-024 | Migrationen, B13 | Nur angehängte Migrationen und zusätzliche Felder; OpenAPI-Fingerabdruck und Vertragstests bleiben grün |
| NFA-025 | B1, B2 | Banken kommen über die Liste in `institutions.ts` hinzu; Test mit einer Nicht-Sparkasse der Attrappe |

## Qualität und Prüfung

### Testarten und Werkzeuge

- **Server und Logik:** `node:test` gegen echtes SQLite (Temp-Datei oder `:memory:`). Routen werden über HTTP auf freiem Port getestet (`listen(0, '127.0.0.1')`), wie im Bestand.
- **Nachgebauter Vermittlungsdienst:** `test/fake-enablebanking.js` startet im Test einen `node:http`-Server auf freiem Port und wird über `ENABLEBANKING_API_URL` angebunden. Er prüft den JWT gegen einen Testschlüssel, liefert Institute (Sparkassen, eine Nicht-Sparkasse „Testbank“, eine Mock-Bank der Testumgebung), Sessions, Salden, seitenweise Umsätze (auch ohne `entry_reference`) und simuliert jede Fehlerart aus der Fehlertabelle, einen Verbindungsabbruch mitten im Abruf sowie 429 mit `Retry-After`. Jede Session vergibt neue Kontokennungen; eine Erneuerung lässt sich mit allen, einem Teil oder keinem der bisherigen Konten simulieren, und die Attrappe führt Buch über widerrufene Sessions, damit die Tests prüfen, dass beim Trennen eines von zwei Konten nicht widerrufen wird und beim letzten Konto schon. `test:bank-visibility` prüft den Wechsel geteilt → privat → geteilt mit einer abgeglichenen Buchung des Eigentümers und einer abgeglichenen Buchung einer zweiten Person über alle Lesewege aus NFA-011.
- **Oberflächenmodule:** `node --loader ./test/test-browser-loader.mjs --test`.
- **Browser:** Puppeteer mit Chromium für AF-1 bis AF-9 gegen Server und Attrappe, einschließlich der Weiterleitung, die die Attrappe sofort mit `code` zurückleitet. Dazu kommen axe-core (WCAG 2.2 AA, hell und dunkel) und die Breite 320 px. Andere Browser-Engines werden nicht automatisch geprüft.
- **Leistung:** In `test:bank-import` 2.000 Umsätze unter 30 s (NFA-006) und die Antwortzeit einer anderen Route während des Abrufs (NFA-008); in `test:bank-stats` die Jahresstatistik mit 20.000 Buchungen unter 2 s (NFA-007).
- **Statische Prüfungen:** Typprüfung, Lint mit Projektregeln, Abhängigkeitsregeln, knip, Übersetzungs- und OpenAPI-Prüfungen des Bestands, alle ohne neue Ausnahmen in den Baselines.

**Neue Suiten** (je ein Eintrag in `package.json`, eingetragen in die Kette `test` und in `docs/test-suites.md`): `test:bank-provider`, `test:bank-secrets`, `test:bank-access`, `test:bank-link-flow`, `test:bank-import`, `test:bank-matching`, `test:bank-rules`, `test:bank-visibility`, `test:bank-limits`, `test:bank-connections`, `test:bank-stats`, `test:bank-other-bank`, `test:bank-ui`, `test:bank-browser`. Sie decken alle Akzeptanzkriterien von FA-001 bis FA-025 ab, dazu NFA-009, NFA-011, NFA-012, NFA-013 und NFA-023.

### Befehle

Nach jedem Task (wenige Minuten):

```bash
npm ci
npm run build
npm run typecheck
npm run lint
npm run check:bank
```

`check:bank` ist ein neues npm-Skript, das nacheinander ausführt: alle `test:bank-*`, `test:budget-structure`, `test:budget-visibility`, `test:budget-stats`, `test:budget-plans`, `test:budget-routes-scope`, `test:budget-entries-routes`, `test:budget-accounts`, `test:ncb`, `test:i18n`, `test:i18n-translated`, `test:openapi-coverage`, `test:openapi-structure`, `test:table-ownership`, `test:schema-baseline`, `test:migrations-append-only`.

Vor der Lieferung zusätzlich die volle Testausführung des Projekts (NFA-020, Voraussetzung der Abnahme): `npm run test-parallel`.

### Konventionen

- Code nach `CONTRIBUTING.md`: löschbare TypeScript-Syntax, `withTx()` ohne `async`, Verbindung als erster Parameter in Diensten, keine `innerHTML`-Zuweisung, Rechte nur über `server/authorize/index.ts`, Dateien unter 1.500 und Funktionen unter 200 Zeilen.
- Neue Schlüssel unter `budget.bank.*`, `budget.limits.*` und `settings.bank.*`; Deutsch ist die Vorlage, alle 27 Sprachen werden gleichzeitig gepflegt.
- Server-Fehler: englischer `error`-Text und `reason`-Code mit Präfix `bank_` oder `limits_`. Die Oberfläche zeigt die übersetzte Meldung in Alltagssprache mit dem nächsten Schritt (FA-025), nach dem Muster von `public/pages/budget/refusals.ts`.
- Kennzeichen in der Oberfläche: „von der Bank übernommen“, „mit Bankumsatz abgeglichen“, „mit Bank verbunden“, „Verbindung getrennt“, „Nicht zugeordnet“, „Ohne Händler“, „Privat“ (Sammelposten).
- Dokumentation: `docs/SPEC.md` (Budget), `CHANGELOG.md`, `docs/DECISIONS.md` und `docs/SCOPE.md` (OP-02) werden im selben Änderungsantrag fortgeschrieben.

### Empfohlene Prüfung bei der Abnahme durch den Kunden

1. Akzeptanzkriterien FA-001 bis FA-025 mit einer Anwendung in der Testumgebung von Enable Banking (Mock-Bank) durchlaufen und protokollieren.
2. Mindestens ein echtes Sparkassen-Konto in einer Testinstallation verbinden und AF-1 bis AF-9 durchgehen. Dabei vergleichen: Umsätze mit dem Online-Banking, Kontostand mit dem Saldo, mehrfacher Abruf ohne Doppel.
3. Privatsphäre mit zwei Personen und getrennten Budgets prüfen, die zweite Person auch als Administrator (FA-007, FA-019, FA-021).
4. NFA-005 mit drei Testpersonen, je höchstens fünf Minuten ohne die Zeit bei der Sparkasse.
5. NFA-002 von Hand: Tastatur und Bildschirmleser (VoiceOver oder NVDA) durch AF-2 bis AF-8; Sichtprüfung hell und dunkel (NFA-001).
6. Die Abläufe in Firefox, Safari (macOS) und Safari auf iPhone oder iPad jeweils einmal durchgehen (Zielumgebung).
7. Eine Sicherung auf einem anderen Gerät einspielen: Buchungen, Regeln und Grenzen müssen vollständig sein, und Yuvomi muss „Zugang neu eintragen“ und „Freigabe erneuern“ anzeigen (NFA-022).
8. Die Protokolle nach dem Durchlauf mit echtem Konto durchsehen (NFA-017).

## Sicherheit und Datenschutz

- **Geheimnisse (NFA-009):** Zugangsdaten des Haushalts sowie Session- und Kontokennungen des Dienstes liegen nur verschlüsselt in `_enc`-Spalten, mit eigenem Schlüssel `BANK_SECRETS_KEY` (Dateirechte wie `.secrets/DB_ENCRYPTION_KEY`). Der Schlüssel ist nicht Teil der Sicherung, deshalb enthält eine Sicherung allein keine nutzbaren Geheimnisse. Antworten, Export, Backup-Übersicht und Protokoll geben die Werte nie aus; das Eingabefeld für den privaten Schlüssel wird nach dem Speichern geleert.
- **Keine Bankdaten (NFA-010):** Die Anmeldung findet nur bei Sparkasse und Dienst statt. Yuvomi bekommt nur einen einmal verwendbaren `code`.
- **Rücksprung (NFA-013):** `state` aus 32 Byte Zufall, gebunden an Person und Hash der Sitzung, 15 Minuten gültig, einmal verwendbar. Fremde, abgelaufene oder schon verwendete Vorgänge legen nichts an. Die bestehende CSRF-Prüfung gilt für alle schreibenden Routen; der Rücksprung ist ein `GET` ohne Schreibwirkung außer am eigenen Vorgang.
- **Sichtbarkeit (NFA-011, Z6):** Die Durchsetzung geschieht auf dem Server über die bestehenden Hilfen in `server/authorize/`, ohne Admin-Vorrecht. Die Maske umfasst die neuen Felder, die Händler-Auswertung nutzt den Sammelposten. Grenzen und Hinweise rechnen mit dem Filter der betrachtenden Person. Beim Abgleich auf einem privaten Konto kommen nur Buchungen des Eigentümers in Frage, und sie erhalten dabei „Nur Betrag“. Beim Wechsel eines Kontos auf „privat“ werden alle eigenen übernommenen und abgeglichenen Buchungen auf „Nur Betrag“ gestellt, und abgeglichene Buchungen anderer Personen verlieren Händler und Verwendungszweck der Bank. `bank_match_prev` verlässt den Server nie.
- **Rechte (NFA-012):** Eigentümerprüfung in jeder Verbindungs-, Abruf- und Regelroute; Zugang nur für Administratoren; Verbinden und Erneuern nur mit Browsersitzung.
- **Transport (NFA-014):** Nur HTTPS mit Zertifikatsprüfung; die Adresse des Dienstes ist nicht über die Oberfläche einstellbar.
- **Datensparsamkeit (NFA-015):** Gespeichert werden nur die gewählten Konten und die Felder des Datenmodells. Daten gehen nur an Enable Banking, ohne Angaben zur Person, ohne IP-Adresse und User-Agent des Browsers. Es gibt keine Telemetrie, und Logos der Institute werden nicht von fremden Servern geladen (Garantie 1, `CONTRIBUTING.md`).
- **Widerruf und Löschen (NFA-016):** Beim Trennen löscht Yuvomi Kontokennung, IBAN und Saldo des Kontos im selben Vorgang. Die Freigabe beim Dienst widerruft es mit dem letzten Konto der Session, weil der Dienst nur ganze Sessions widerruft. Beim Erneuern widerruft es die abgelöste Session, beim Löschen einer Person oder des Haushaltszugangs alle betroffenen Sessions.
- **Protokolle (NFA-017):** Nur IDs, Anzahlen, Dauer, `reason` und HTTP-Status. Keine Beträge, Händler, Verwendungszwecke, vollständige IBAN oder Geheimnisse.
- **Hinweise für Selbsthoster (NFA-018):** Ein neuer Abschnitt nennt die übertragenen Daten, die gespeicherten Daten mit Aufbewahrung, das Trennen und Löschen sowie den Anbieter Enable Banking als eigenständig Verantwortlichen gegenüber dem Haushalt.

## Annahmen und Risiken

| Nr. | Annahme oder Risiko | Folge, wenn sie nicht zutrifft | Umgang |
|---|---|---|---|
| R-01 | Enable Banking erlaubt Privatleuten weiterhin die kostenlose Selbstanmeldung mit eigenen Konten und deckt die Sparkassen ab | Haushalte bräuchten einen kostenpflichtigen Vertrag oder einen anderen Dienst | Der Dienst steckt nur in B1. Ein anderer Dienst ist ein neuer Adapter, Regeln, Abgleich und Daten bleiben |
| R-02 | Im kostenlosen Modus nimmt der Dienst nur Konten an, die zuvor im Konto des Haushalts beim Dienst freigeschaltet wurden | Mitglieder müssen ihr Konto zusätzlich dort freischalten | Die Anleitung beschreibt den Schritt; Yuvomi meldet eine Ablehnung verständlich |
| R-03 | Der Dienst nimmt die Yuvomi-Adresse des Haushalts als Rücksprungadresse an; sie muss nur vom Browser erreichbar sein. Verlangt er HTTPS, braucht der Haushalt eine HTTPS-Adresse | Verbinden ohne HTTPS nicht möglich | Yuvomi zeigt die einzutragende Adresse und warnt, wenn sie beim Dienst fehlt; Installationsanleitung nennt die Voraussetzung |
| R-04 | Die Sparkassen liefern für gebuchte Umsätze eine stabile `entry_reference` oder ändern gebuchte Umsätze nicht mehr | Ein geänderter Umsatz könnte doppelt erscheinen | Ersatzkennung aus den Umsatzdaten; Doppel lassen sich wie jede Buchung löschen und kommen nicht wieder |
| R-05 | Die Tiefe der Historie bestimmt die Bank (oft 90 Tage bis einige Jahre); `strategy=longest` liefert das Maximum | Weniger Vergangenheit als erhofft | Yuvomi nennt das Datum des ältesten Umsatzes (FA-008) |
| R-06 | Die Gültigkeit einer Freigabe meldet der Dienst (bis etwa 180 Tage) | Häufigeres Erneuern | Ablaufhinweis sieben Tage vorher (FA-022) |
| R-07 | Banken können Abrufe ohne Angaben zur anwesenden Person auf etwa vier am Tag und Konto begrenzen; Yuvomi schickt diese Angaben aus Datenschutzgründen nicht | Weitere Abrufe am selben Tag werden abgelehnt | Meldung mit Zeitpunkt, ab dem es wieder geht (FA-025) |
| R-08 | Der Dienst liefert einen gebuchten Saldo (`CLBD`, `ITBD` oder `XPCD`) | FA-004 ist bei diesem Konto nicht möglich | Yuvomi zeigt an, dass kein Saldo geliefert wurde, und lässt den Anfangsbestand unverändert |
| R-09 | Die API von Enable Banking bleibt in den genutzten Endpunkten stabil | Abruf schlägt nach einer Änderung fehl | Änderungen betreffen nur B1; der Vertrag ist in der Attrappe festgehalten |
| R-10 | Der Server darf ausgehend HTTPS zu `api.enablebanking.com` aufbauen | Kein Verbinden und kein Abruf | Fehlermeldung „Dienst nicht erreichbar“; Installationsanleitung nennt die Voraussetzung |
| R-11 | Die Factory übersetzt die neuen Texte in 26 Sprachen maschinell; geprüft wird nur auf Vollständigkeit | Einzelne Übersetzungen klingen holprig | Nachbesserung über das übliche Übersetzungsverfahren des Projekts |
| R-12 | Geht `BANK_SECRETS_KEY` verloren (Wiederherstellung auf anderem Gerät ohne `.secrets`), sind die verschlüsselten Werte nicht mehr lesbar | Zugang neu eintragen, Freigaben erneuern | So in NFA-022 zugelassen; Yuvomi zeigt es an. Buchungen sind nicht betroffen |
| R-13 | Das Sitzungscookie (`SameSite=Lax`) wird beim Rücksprung vom Dienst mitgesendet, wie heute schon bei der Anmeldung über OIDC | Rücksprung würde abgelehnt | Durch den Browsertest abgedeckt |
| R-14 | Händlernamen schreibt die Bank unterschiedlich (etwa „REWE Markt GmbH“ und „REWE SAGT DANKE“) | Ein Händler erscheint in der Auswertung mehrfach | So gewollt, weil Yuvomi keine Händlerliste mitliefert. Regeln ordnen beide derselben Kategorie zu |
| R-15 | Die Aufhebung von OP-02 im Repository des Kunden entfernt sich vom Ursprungsprojekt | Spätere Übernahmen von dort verursachen Konflikte in Budget-Dateien | Änderungen bleiben in eigenen Dateien gebündelt (`services/bank/`, neue Routen und Ansichten), Eingriffe in Bestandsdateien bleiben klein |
| R-16 | 2.000 Umsätze lassen sich auf einem System mit 256 MB in einer Transaktion unter 30 Sekunden verarbeiten | NFA-006 verfehlt | Der Leistungstest misst es bei jedem Lauf; Seiten des Dienstes werden ohne Zwischenkopien verarbeitet |
| R-17 | Enable Banking widerruft Freigaben nur als ganze Session (`DELETE /sessions/{id}`), nicht je Konto | Trennen eines Kontos widerruft bei der Sparkasse nichts, solange weitere Konten derselben Freigabe verbunden sind | So festgelegt (Architektur, „Trennen“); Yuvomi löscht die Kontokennung sofort und fragt das Konto nie wieder ab; der Dialog nennt es |
| R-18 | Der Dienst liefert bei jeder Session für Girokonten der Sparkasse die IBAN; Kontokennungen (`uid`) gelten nur innerhalb einer Session | Ohne IBAN ließe sich ein Konto beim Erneuern nicht wiederfinden | Konten ohne IBAN sind beim Verbinden nicht wählbar; beim Erneuern wird ein nicht wiedergefundenes Konto „nicht freigegeben“ und lässt sich trennen und neu verbinden, ohne Doppel (Register über `account_key`) |
| R-19 | Ein Gemeinschaftskonto kann nur von einer Person des Haushalts verbunden werden (`account_key` eindeutig) | Die zweite kontoinhabende Person kann das Konto nicht zusätzlich verbinden | So gewollt, weil sonst jeder Umsatz zweimal zählen würde; geteilt verbunden sehen es alle |

## Änderungshistorie

| Revision | Anlass | Änderung |
|---|---|---|
| 1 | Erstellung aus dem freigegebenen Lastenheft (Revision 2) und den Angaben des Kunden | Erste Fassung des Pflichtenhefts |
| 2 | Review: Sichtbarkeitswechsel, Trennen einzelner Konten, Erneuern der Freigabe | Sichtbarkeitswechsel (FA-005) gilt auch für abgeglichene Buchungen; fremde abgeglichene Buchungen verlieren bei „privat“ Händler und Verwendungszweck und erhalten sie bei „geteilt“ zurück; `bank_match_prev` wird nie ausgegeben. Trennen (FA-024, NFA-016) widerruft die Freigabe erst mit dem letzten Konto der Session. Erneuern (FA-023) ordnet die Konten der neuen Session über `account_key` zu; nicht wieder freigegebene Konten erhalten den Zustand „nicht freigegeben“. `account_key` eindeutig, `account_ref_enc` nullbar. Vorschläge in Kapitel 1, Routen, Umsetzungstabelle, Tests und R-17 bis R-19 ergänzt |
