# Lastenheft: Yuvomi - Sparkassen-Integration

## Ausgangslage und Zielsetzung

### Ist-Zustand

Yuvomi ist ein selbst gehosteter Familienplaner für einen Haushalt (in der Praxis zwei bis sechs Personen) mit Modulen für Aufgaben, Kalender, Mahlzeiten, Einkauf, Budget und weitere Bereiche. Die Software liegt als Bestandssoftware im Repository des Kunden und läuft beim jeweiligen Haushalt auf dessen eigenem Server, ohne zentralen Dienst des Herstellers.

Der Budget-Bereich ist bereits umfangreich: Er kennt Konten mit Anfangsbestand, aktuellem Kontostand und Vermögen, Einnahmen- und Ausgabenkategorien mit Unterkategorien, einzelne und wiederkehrende Buchungen, erwartete Buchungen, die erst nach Bestätigung zählen, Abonnements mit vorausberechneten Zahlungen, Umbuchungen zwischen Konten, einen Monatsplan mit einem Betrag je Ausgabenkategorie sowie eine Statistik nach Woche, Monat und Jahr. Über die Haushaltseinstellung „Budget-Modus“ legt der Administrator fest, ob alle Mitglieder alle Buchungen sehen (gemeinsames Budget) oder ob jedes Mitglied eigene private Buchungen hat und nur teilt, was den Haushalt betrifft („Persönliche Budgets“, im Folgenden „getrennte Budgets“). Für einzelne Buchungen gibt es zudem die Stufe „Nur Betrag“: Der Betrag zählt für alle, Titel, Kategorie und Belege sieht nur die Person, der die Buchung gehört.

Alle Buchungen werden heute von Hand eingetragen oder aus wiederkehrenden Buchungen und Abonnements erzeugt. Eine Verbindung zur Bank gibt es nicht. Wer wissen will, wofür, wo und wie viel ausgegeben wurde, muss jede Zahlung selbst erfassen.

### Anlass

Der Kunde möchte den Haushalten diese Handarbeit abnehmen. Wer ein Konto bei einer Sparkasse führt, soll es mit Yuvomi verbinden können; die Umsätze sollen auf Anstoß des Nutzers übernommen, automatisch eingeordnet und im bestehenden Budget ausgewertet werden. Die Integration soll sich in Aufbau und Gestaltung des bestehenden Yuvomi einfügen und nicht als eigenständige Finanz-App daneben stehen.

### Ziele

- **Z1 - Umsätze ohne Abtippen:** Nutzer verbinden ihr Sparkassen-Konto über einen zugelassenen Vermittlungsdienst und übernehmen die Umsätze mit einem Klick in das Yuvomi-Budget.
- **Z2 - Überblick „was, wo, wie viel“:** Nutzer sehen ihre Ausgaben nach Kategorie, nach Händler und nach Zeitraum, und zwar in den bestehenden Auswertungen des Budgets.
- **Z3 - Automatische Einordnung nach eigenen Regeln:** Nutzer legen einmal fest, welcher Händler oder Begriff zu welcher Kategorie gehört; danach werden neue Umsätze ohne Handarbeit eingeordnet.
- **Z4 - Kein doppeltes Buchen:** Bereits von Hand eingetragene oder als wiederkehrend erwartete Buchungen werden mit dem passenden Bankumsatz verbunden, statt ein zweites Mal zu zählen.
- **Z5 - Ausgaben im Rahmen halten:** Haushalt und einzelne Personen setzen Ausgabengrenzen je Kategorie und erhalten einen Hinweis, sobald eine Grenze überschritten ist.
- **Z6 - Privatsphäre im Haushalt:** Jede Person entscheidet je Konto, ob es privat ist oder mit dem Haushalt geteilt wird, im Rahmen des Budget-Modus des Haushalts.
- **Z7 - Offen für weitere Banken:** Weitere deutsche Banken können später ohne großen Umbau angebunden werden.

### Erfolgsmessung

Der Erfolg wird an folgenden prüfbaren Größen gemessen:

| Ziel | Messgröße | Zielwert |
|---|---|---|
| Z1 | Anteil der vom Vermittlungsdienst gelieferten gebuchten Umsätze eines Abrufs, die als Buchung in Yuvomi ankommen oder mit einer vorhandenen Buchung verbunden werden | 100 % |
| Z1 | Doppelte Buchungen nach mehrfachem Abruf desselben Zeitraums | 0 |
| Z1 | Abweichung zwischen dem in Yuvomi angezeigten Kontostand eines verbundenen Kontos und dem Saldo, den die Bank beim letzten Abruf meldet (sofern danach keine Buchung von Hand auf dem Konto ergänzt wurde) | 0,00 € |
| Z2 | Summe der Ausgaben je Kategorie, je Händler und je Zeitraum stimmt mit der Summe der zugrunde liegenden Buchungen überein | Abweichung 0,00 € |
| Z3 | Anteil der Umsätze, auf die eine Regel passt und die nach dem Abruf in der Kategorie dieser Regel stehen | 100 % |
| Z4 | Anteil der Bankumsätze mit genau einer passenden vorhandenen Buchung (Kriterien siehe FA-016), die automatisch verbunden werden | 100 % |
| Z5 | Hinweis bei Überschreitung einer Grenze spätestens beim nächsten Aufruf des Budgets nach dem Abruf oder der Buchung, die die Grenze überschreitet | in 100 % der Prüffälle |
| Z6 | Händler, Verwendungszweck oder Kategorie eines privaten Kontos werden einer anderen Person an keiner Stelle angezeigt oder über Stand und Hinweis einer Ausgabengrenze erkennbar (Oberfläche, Export, Schnittstelle, Übersicht, Monatsplan) | 0 Fundstellen |

## Geltungsbereich und Abgrenzung

### Im Umfang

- Hinterlegen des Zugangs des Haushalts zu einem zugelassenen Vermittlungsdienst (Kontoinformationsdienst nach PSD2) in Yuvomi durch den Administrator.
- Verbinden eines oder mehrerer Sparkassen-Konten durch das einzelne Haushaltsmitglied, einschließlich der Freigabe bei der Sparkasse und der Zuordnung zu einem Konto im Yuvomi-Budget.
- Festlegen je verbundenem Konto, ob es privat ist oder mit dem Haushalt geteilt wird, unter Vorrang des Budget-Modus des Haushalts.
- Übernahme der Umsätze beim ersten Verbinden so weit zurück, wie Bank und Vermittlungsdienst es erlauben.
- Abruf neuer Umsätze ausschließlich auf Anstoß des Nutzers.
- Übernahme der Umsätze als normale Buchungen im bestehenden Budget, die in Liste, Monatsübersicht, Kontostand, Vermögen, Monatsplan, Statistik und Export wie jede andere Buchung erscheinen.
- Erkennung und Vermeidung doppelt übernommener Umsätze.
- Eigene Regeln der Nutzer zur automatischen Zuordnung von Umsätzen zu Kategorien.
- Automatischer Abgleich übernommener Umsätze mit vorhandenen, von Hand eingetragenen oder erwarteten (wiederkehrenden) Buchungen.
- Auswertung der Ausgaben nach Kategorie, Händler und Zeitraum innerhalb der bestehenden Budget-Auswertungen.
- Ausgabengrenzen je Kategorie: der bestehende Monatsplan des Haushalts sowie zusätzlich persönliche Grenzen jeder Person für ihre privaten Konten, jeweils mit Hinweis bei Überschreitung.
- Anzeige des Ablaufs der Freigabe und Erneuerung der Freigabe.
- Trennen einer Verbindung, wobei die übernommenen Buchungen erhalten bleiben.
- Anleitung für Haushalte (Anmeldung beim Vermittlungsdienst, Verbinden, Erneuern, Trennen) und Ergänzung der Datenschutzhinweise für Selbsthoster.

### Nicht im Umfang

- Konten anderer Banken als der Sparkassen. Die Lösung wird so angelegt, dass sie später hinzukommen können (NFA-025), ihre Anbindung und Prüfung ist aber nicht Teil dieses Vorhabens.
- Konten außerhalb Deutschlands und Konten in anderen Währungen als Euro.
- Automatischer oder zeitgesteuerter Abruf im Hintergrund; abgerufen wird nur auf Anstoß des Nutzers.
- Zahlungen auslösen, Überweisungen oder Daueraufträge anlegen oder ändern (Zahlungsauslösedienst); die Integration liest nur.
- Kreditkarten-, Depot- und Wertpapierkonten sowie Darlehenskonten der Sparkasse.
- Ein eigener Zugang des Kunden oder des Yuvomi-Projekts beim Vermittlungsdienst, über den alle Haushalte laufen; jeder Haushalt meldet sich selbst an.
- Eingabe oder Speicherung von Bank-Zugangsdaten (Anmeldename, PIN, TAN) in Yuvomi.
- Von Yuvomi mitgelieferte Händlerlisten, vorgefertigte Regeln oder automatische Einordnung ohne Regel des Nutzers (etwa durch Lernverfahren oder Händlerdatenbanken).
- Vorgemerkte, noch nicht gebuchte Umsätze der Bank.
- Import von Kontoauszugs-Dateien (CSV, CAMT, MT940, PDF); dieser Weg ist im Bestand als eigenes Vorhaben vorgesehen und nicht Teil dieses Auftrags.
- Benachrichtigung über Ausgabengrenzen per Push, E-Mail oder anderem Kanal außerhalb der Yuvomi-Oberfläche (siehe offene Punkte).
- Ein frei wählbarer Von-bis-Zeitraum in der Auswertung über die bestehenden Zeiträume Woche, Monat und Jahr hinaus (siehe offene Punkte).
- Neue Berichte, Diagramme oder Exporte über die Erweiterung der bestehenden Auswertungen hinaus, etwa PDF-Berichte, Prognosen oder Sparempfehlungen.
- Ein Verlauf der Ausgabengrenzen für vergangene Monate; wie im bestehenden Monatsplan gilt das Urteil „überschritten“ nur für den laufenden Monat.
- Eine eigene native App oder weitere Plattformen; die Integration ist Teil der bestehenden Web-App.
- Änderungen an Anmeldung, Benutzerverwaltung und Rechtemodell von Yuvomi über das hinaus, was für die Integration nötig ist.
- Kosten und Vertragsbeziehung zwischen Haushalt und Vermittlungsdienst.

## Nutzer und Rollen

Yuvomi läuft je Haushalt auf einem eigenen Server. Die Rollen bauen auf dem bestehenden Rechtemodell von Yuvomi auf (Administrator, Mitglieder, Modulrechte je Mitglied); neue Rollen entstehen nicht.

| Rolle | Wer | Ziele | Rechte in Bezug auf die Integration |
|---|---|---|---|
| Betreiber (Selbsthoster) | Die Person, die Yuvomi installiert und aktualisiert, oft zugleich Administrator | Die Integration mit der gewohnten Installation und Aktualisierung in Betrieb nehmen | Keine fachlichen Rechte über die eines Haushaltsmitglieds hinaus; sorgt dafür, dass der Server den Vermittlungsdienst erreichen kann |
| Administrator des Haushalts | Ein Haushaltsmitglied mit Administratorrecht in Yuvomi | Den Haushalt beim Vermittlungsdienst anmelden und den Zugang in Yuvomi hinterlegen; den Budget-Modus festlegen | Hinterlegt, ändert und entfernt den Zugang zum Vermittlungsdienst; stellt wie bisher den Budget-Modus ein. Sieht private Konten und deren Details anderer Personen **nicht** (kein Administrator-Vorrecht, wie im Bestand) |
| Haushaltsmitglied mit Budget-Zugriff | Jede Person mit Schreibrecht im Budget-Modul | Eigene Sparkassen-Konten verbinden, Umsätze abrufen, Ausgaben verstehen und begrenzen | Verbindet eigene Konten, legt deren Sichtbarkeit fest, ruft Umsätze der eigenen Verbindungen ab, erneuert und trennt eigene Verbindungen, pflegt eigene Regeln und eigene Ausgabengrenzen, sieht Auswertungen im Rahmen der Sichtbarkeit |
| Haushaltsmitglied mit Lesezugriff auf das Budget | Person mit Leserecht im Budget-Modul | Ausgaben des Haushalts einsehen | Sieht geteilte Buchungen vollständig und private Buchungen anderer nur als Betrag; verbindet keine Konten |
| Haushaltsmitglied ohne Budget-Zugriff | Person ohne Recht im Budget-Modul (z. B. Kinder, Gäste) | - | Kein Zugang zur Integration, wie heute zum Budget |
| Vermittlungsdienst (Fremdsystem) | Zugelassener Kontoinformationsdienst, bei dem sich der Haushalt anmeldet | - | Stellt Freigabe und Umsätze bereit; erhält nur die für den Abruf nötigen Angaben |
| Sparkasse (Fremdsystem) | Kontoführendes Institut der Person | - | Authentifiziert die Person und erteilt die Freigabe in der Sparkassen-App oder im Online-Banking |

Die Person, die ein Konto verbindet, ist dessen **Eigentümer**. Nur der Eigentümer kann für dieses Konto Umsätze abrufen, die Freigabe erneuern, die Sichtbarkeit ändern und die Verbindung trennen, weil die Freigabe bei der Sparkasse an seine Person gebunden ist.

## Abläufe und Anwendungsfälle

### AF-1: Haushalt für die Bankverbindung einrichten (Administrator)

1. Der Administrator meldet den Haushalt außerhalb von Yuvomi beim Vermittlungsdienst an und erhält dort die Zugangsdaten für den Haushalt. Die Anleitung in Yuvomi beschreibt diesen Schritt.
2. Er öffnet in Yuvomi die Haushaltseinstellungen und wählt den Bereich für die Bankverbindung.
3. Er trägt die Zugangsdaten des Vermittlungsdienstes ein und speichert.
4. Yuvomi prüft die Zugangsdaten beim Vermittlungsdienst und meldet Erfolg oder einen verständlichen Fehler.
5. Ab jetzt steht allen Mitgliedern mit Schreibrecht im Budget die Funktion „Bankkonto verbinden“ zur Verfügung. Die Zugangsdaten werden danach nicht mehr angezeigt, nur noch der Hinweis, dass sie hinterlegt sind.

### AF-2: Sparkassen-Konto verbinden (Haushaltsmitglied)

1. Die Person öffnet im Budget den Bereich „Konten“ und wählt „Bankkonto verbinden“.
2. Sie wählt ihre Sparkasse aus der Liste der Institute, die der Vermittlungsdienst anbietet.
3. Yuvomi leitet sie zum Vermittlungsdienst und zur Sparkasse weiter. Dort meldet sie sich an und bestätigt die Freigabe, typischerweise in der Sparkassen-App. Yuvomi sieht dabei keine Bank-Zugangsdaten.
4. Nach der Rückkehr zeigt Yuvomi die freigegebenen Konten mit Name und gekürzter IBAN.
5. Die Person wählt, welche Konten übernommen werden, und legt je Konto fest:
   - ob ein neues Konto im Budget angelegt oder ein vorhandenes Budget-Konto verwendet wird,
   - ob das Konto privat ist oder mit dem Haushalt geteilt wird (privat nur bei getrennten Budgets).
6. Yuvomi übernimmt die Umsätze so weit zurück, wie verfügbar, ordnet sie über die Regeln der Person zu, gleicht sie mit vorhandenen Buchungen ab und zeigt eine Zusammenfassung: Zeitraum, Anzahl neuer Buchungen, Anzahl verbundener vorhandener Buchungen, Anzahl nicht zugeordneter Buchungen.

### AF-3: Neue Umsätze abrufen

1. Die Person öffnet das Budget und wählt „Umsätze abrufen“ (für alle eigenen Verbindungen) oder den Abruf bei einem einzelnen verbundenen Konto.
2. Yuvomi ruft beim Vermittlungsdienst die Umsätze seit dem letzten Abruf ab.
3. Neue Umsätze werden als Buchungen übernommen, über die Regeln zugeordnet und mit vorhandenen Buchungen abgeglichen; bereits übernommene Umsätze werden übersprungen.
4. Yuvomi zeigt das Ergebnis und den Zeitpunkt des Abrufs. Überschreitet eine Ausgabengrenze dadurch ihren Betrag, erscheint der Hinweis.
5. Ist die Freigabe abgelaufen, bietet Yuvomi statt des Abrufs die Erneuerung an (AF-7).

### AF-4: Regeln für Kategorien pflegen

1. Die Person öffnet die Regelverwaltung im Budget, oder sie wählt bei einer übernommenen Buchung „Regel aus dieser Buchung anlegen“.
2. Sie gibt einen Suchbegriff ein (z. B. „REWE“), wählt, ob er im Händler, im Verwendungszweck oder in beiden gesucht wird, und wählt Kategorie und optional Unterkategorie.
3. Yuvomi zeigt, wie viele bisher nicht zugeordnete übernommene Buchungen auf die Regel passen, und bietet an, sie sofort zuzuordnen.
4. Die Person speichert. Künftige Abrufe wenden die Regel automatisch an.
5. Passen mehrere Regeln, entscheidet die Reihenfolge, die die Person in der Regelverwaltung festlegt.

### AF-5: Überblick ansehen

1. Die Person öffnet die Statistik des Budgets und wählt Woche, Monat oder Jahr sowie den gewünschten Zeitraum.
2. Sie sieht die Ausgaben nach Kategorie (wie bisher) und neu nach Händler, jeweils mit Summe und Anzahl der Buchungen.
3. Sie wählt eine Kategorie oder einen Händler und sieht die Buchungen dahinter.
4. Private Buchungen anderer Personen zählen in den Summen mit, erscheinen aber unter einem neutralen Sammelposten ohne Händler und Kategorie.

### AF-6: Ausgabengrenzen setzen und Hinweis erhalten

1. Für den ganzen Haushalt werden Grenzen wie bisher im Monatsplan je Kategorie gesetzt.
2. Bei getrennten Budgets setzt jede Person zusätzlich eigene Monatsgrenzen je Kategorie für ihre privaten Konten.
3. Nach einem Abruf oder einer Buchung, durch die die Ausgaben einer Kategorie im laufenden Monat eine Grenze überschreiten, zeigt Yuvomi einen Hinweis: welche Grenze, um wie viel überschritten.
4. Den Hinweis zu einer Haushaltsgrenze sieht jede Person mit Budget-Zugriff, für die nach ihrem eigenen Stand des Monatsplans eine Überschreitung besteht. Bei gemeinsamem Budget ist dieser Stand für alle gleich. Bei getrennten Budgets zählen für eine Person die geteilten Buchungen aller und ihre eigenen privaten Buchungen, nicht aber private Buchungen anderer (FA-019). Ein privater Umsatz von Person A kann deshalb bei A einen Hinweis auslösen, bei Person B aber nicht.
5. Den Hinweis zu einer persönlichen Grenze sieht nur die Person selbst.

### AF-7: Freigabe erneuern

1. Yuvomi zeigt bei jedem verbundenen Konto, bis wann die Freigabe gilt, und weist ab sieben Tagen vor Ablauf im Budget darauf hin.
2. Die Person wählt „Freigabe erneuern“, wird wie beim Verbinden zur Sparkasse weitergeleitet und bestätigt dort erneut.
3. Die Verbindung, die Zuordnung zum Budget-Konto, die Sichtbarkeit und alle bisherigen Buchungen bleiben erhalten; der nächste Abruf setzt beim letzten Abruf an.

### AF-8: Verbindung trennen

1. Die Person wählt beim verbundenen Konto „Verbindung trennen“.
2. Yuvomi erklärt, dass die übernommenen Buchungen erhalten bleiben und keine neuen mehr abgerufen werden, und fragt nach Bestätigung.
3. Yuvomi widerruft die Freigabe beim Vermittlungsdienst und entfernt die Verbindungsdaten. Das Budget-Konto bleibt als normales Konto mit allen Buchungen bestehen.

### AF-9: Automatischen Abgleich prüfen und korrigieren

1. Eine übernommene Buchung, die mit einer vorhandenen verbunden wurde, ist in der Buchungsliste als „mit Bankumsatz abgeglichen“ gekennzeichnet.
2. Hält die Person den Abgleich für falsch, wählt sie „Abgleich aufheben“.
3. Die vorhandene Buchung erhält ihren vorherigen Zustand zurück, der Bankumsatz wird als eigene Buchung geführt.

## Funktionale Anforderungen

Kategorie- und Händlernamen in den Akzeptanzkriterien sind Beispiele. Maßgeblich sind die Kategorien, die im jeweiligen Haushalt angelegt sind.

### FA-001: Zugang zum Vermittlungsdienst hinterlegen

**Beschreibung:** Der Administrator hinterlegt in den Haushaltseinstellungen die Zugangsdaten, die der Haushalt bei seiner Anmeldung beim Vermittlungsdienst erhalten hat. Yuvomi prüft sie beim Speichern. Nach dem Speichern werden die Zugangsdaten nie wieder vollständig angezeigt; angezeigt wird nur, dass ein Zugang hinterlegt ist und wann er zuletzt erfolgreich geprüft wurde. Der Administrator kann den Zugang ersetzen oder entfernen. Ohne hinterlegten Zugang ist die Funktion „Bankkonto verbinden“ nicht verfügbar und das Budget arbeitet wie bisher.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein Administrator und gültige Zugangsdaten des Vermittlungsdienstes, wenn er sie einträgt und speichert, dann meldet Yuvomi den erfolgreichen Test und zeigt den Zugang als „hinterlegt“ ohne die Zugangsdaten selbst.
- Gegeben ungültige Zugangsdaten, wenn der Administrator sie speichert, dann meldet Yuvomi am Feld, dass der Vermittlungsdienst sie ablehnt, und speichert sie nicht.
- Gegeben ein Mitglied ohne Administratorrecht, wenn es die Einstellungen öffnet, dann kann es den Zugang weder sehen noch ändern.
- Gegeben kein hinterlegter Zugang, wenn ein Mitglied das Budget öffnet, dann wird „Bankkonto verbinden“ nicht angeboten und alle bisherigen Budget-Funktionen arbeiten unverändert.
- Gegeben ein hinterlegter Zugang, wenn die Zugangsdaten über Oberfläche, Schnittstelle, Export, Backup-Übersicht oder Protokoll abgefragt werden, dann erscheinen sie dort an keiner Stelle im Klartext.

### FA-002: Sparkassen-Konto verbinden

**Beschreibung:** Ein Mitglied mit Schreibrecht im Budget startet aus dem Budget heraus die Verbindung, wählt seine Sparkasse und wird zur Freigabe an Vermittlungsdienst und Sparkasse weitergeleitet. Nach der Rückkehr zeigt Yuvomi die freigegebenen Konten (Kontoname, gekürzte IBAN, Währung). Die Person wählt die zu übernehmenden Konten aus. Sie kann einen Vorgang jederzeit abbrechen, ohne dass Daten zurückbleiben.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein hinterlegter Zugang zum Vermittlungsdienst und ein Mitglied mit Schreibrecht im Budget, wenn es „Bankkonto verbinden“ wählt, dann zeigt Yuvomi eine durchsuchbare Liste der Sparkassen, die der Vermittlungsdienst anbietet.
- Gegeben die Person hat ihre Sparkasse gewählt, wenn sie die Freigabe bei der Sparkasse bestätigt und zurückkehrt, dann zeigt Yuvomi alle freigegebenen Girokonten mit Name und gekürzter IBAN (nur die letzten vier Stellen sichtbar).
- Gegeben die Person bricht die Freigabe bei der Sparkasse ab oder lehnt sie ab, wenn sie zu Yuvomi zurückkehrt, dann meldet Yuvomi den Abbruch verständlich und legt weder Verbindung noch Konto noch Buchungen an.
- Gegeben mehrere freigegebene Konten, wenn die Person nur eines auswählt, dann wird nur dieses übernommen.
- Gegeben ein Mitglied mit nur Leserecht oder ohne Recht im Budget, wenn es das Budget öffnet, dann wird „Bankkonto verbinden“ nicht angeboten.
- Gegeben die Person hat zu keinem Zeitpunkt Anmeldename, PIN oder TAN in Yuvomi eingegeben, wenn die Verbindung abgeschlossen ist, dann enthält Yuvomi keine dieser Angaben.

### FA-003: Verbundenes Konto einem Budget-Konto zuordnen

**Beschreibung:** Für jedes übernommene Bankkonto wählt die Person, ob Yuvomi ein neues Konto im Budget anlegt (Typ Girokonto, Name vom Bankkonto vorbelegt, änderbar) oder ob ein vorhandenes, nicht archiviertes Budget-Konto der Person verwendet wird. Ein Budget-Konto kann höchstens mit einem Bankkonto verbunden sein.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben die Person übernimmt ein Bankkonto mit „neues Konto anlegen“, wenn sie bestätigt, dann erscheint im Budget unter „Konten“ ein neues Girokonto mit dem gewählten Namen und dem Kennzeichen „mit Bank verbunden“.
- Gegeben ein vorhandenes Budget-Konto „Girokonto“ mit von Hand eingetragenen Buchungen, wenn die Person es als Ziel wählt, dann werden die übernommenen Umsätze diesem Konto zugeordnet und die vorhandenen Buchungen bleiben erhalten.
- Gegeben ein Budget-Konto ist bereits mit einem Bankkonto verbunden, wenn die Person ein weiteres Bankkonto verbindet, dann wird dieses Budget-Konto nicht als Ziel angeboten.

### FA-004: Kontostand an den Saldo der Bank angleichen

**Beschreibung:** Weil die Bank nur einen Teil der Vergangenheit liefert, setzt Yuvomi beim Verbinden den Anfangsbestand eines neu angelegten Budget-Kontos so, dass der in Yuvomi angezeigte aktuelle Kontostand dem Saldo entspricht, den die Bank beim Verbinden meldet. Bei einem vorhandenen Budget-Konto zeigt Yuvomi die Abweichung zwischen Kontostand in Yuvomi und Saldo der Bank an und bietet an, den Anfangsbestand anzugleichen; die Person entscheidet.

**Priorität:** Soll

**Akzeptanzkriterien:**
- Gegeben die Bank meldet beim Verbinden einen Saldo von 1.234,56 €, wenn ein neues Budget-Konto angelegt und die Umsätze übernommen sind, dann zeigt Yuvomi als aktuellen Kontostand 1.234,56 €.
- Gegeben ein vorhandenes Budget-Konto mit Kontostand 1.000,00 € und ein gemeldeter Saldo von 1.050,00 € nach Übernahme, wenn die Person das Angleichen bestätigt, dann zeigt Yuvomi 1.050,00 €; lehnt sie ab, bleibt der Anfangsbestand unverändert.

### FA-005: Sichtbarkeit je Konto festlegen

**Beschreibung:** Beim Verbinden legt die Person je Konto fest, ob es **geteilt** (alle mit Zugriff auf das Budget sehen die Buchungen vollständig) oder **privat** ist. Die Sichtbarkeit gilt für alle Buchungen, die aus diesem Konto übernommen werden. Die Person kann sie später ändern; die Änderung gilt dann für alle aus diesem Konto übernommenen Buchungen.

**Priorität:** Muss (Festlegen beim Verbinden), Soll (nachträgliches Ändern)

**Akzeptanzkriterien:**
- Gegeben ein Haushalt mit getrennten Budgets, wenn die Person ein Konto als „geteilt“ verbindet, dann sehen alle Mitglieder mit Budget-Zugriff dessen Buchungen mit Händler, Verwendungszweck und Kategorie.
- Gegeben ein Haushalt mit getrennten Budgets, wenn die Person ein Konto als „privat“ verbindet, dann gelten für dessen Buchungen die Regeln aus FA-007.
- Gegeben ein privat verbundenes Konto, wenn der Eigentümer es auf „geteilt“ umstellt, dann sehen alle Mitglieder mit Budget-Zugriff ab sofort alle daraus übernommenen Buchungen vollständig, und umgekehrt.
- Gegeben ein anderes Mitglied als der Eigentümer, wenn es das verbundene Konto öffnet, dann kann es die Sichtbarkeit nicht ändern.

### FA-006: Vorrang des Budget-Modus

**Beschreibung:** Die Haushaltseinstellung hat Vorrang. Ein Konto kann nur dann privat verbunden werden, wenn der Haushalt getrennte Budgets eingestellt hat. Bei gemeinsamem Budget ist jedes verbundene Konto geteilt; die Auswahl „privat“ wird nicht angeboten, sondern mit einem Satz erklärt, dass sie getrennte Budgets voraussetzt. Stellt der Administrator später auf gemeinsames Budget um, gilt wie im Bestand für alle Buchungen die Sichtbarkeit des gemeinsamen Budgets.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein Haushalt mit gemeinsamem Budget, wenn eine Person ein Konto verbindet, dann ist „privat“ nicht auswählbar, ein Hinweis nennt den Grund, und das Konto wird als geteilt verbunden.
- Gegeben ein Haushalt mit gemeinsamem Budget, wenn eine Anfrage über die Schnittstelle ein Konto als privat verbinden will, dann lehnt Yuvomi sie ab.
- Gegeben ein privat verbundenes Konto in einem Haushalt mit getrennten Budgets, wenn der Administrator auf gemeinsames Budget umstellt, dann sehen alle Mitglieder mit Budget-Zugriff dessen Buchungen so, wie es das gemeinsame Budget für alle Buchungen vorsieht.

### FA-007: Darstellung privater Konten für andere Personen

**Beschreibung:** Die Buchungen eines privaten Kontos zählen in allen Summen des Haushalts mit (Ausgaben und Einnahmen des Monats, Kontostände, Vermögen, Statistik). Händler, Verwendungszweck, Titel, Kategorie, Unterkategorie und Belege bleiben für alle außer dem Eigentümer verborgen; andere sehen Datum, Betrag und Konto mit dem bestehenden Kennzeichen „Nur Betrag“. In Auswertungen nach Kategorie oder Händler erscheinen diese Beträge für andere unter einem neutralen Sammelposten. Es gibt keinen Vorrang für Administratoren.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein privates Konto von Person A mit einer Ausgabe von 50,00 € bei „REWE“ in der Kategorie Lebensmittel, wenn Person B die Monatsübersicht öffnet, dann sind die 50,00 € in den Ausgaben des Monats enthalten.
- Gegeben derselbe Fall, wenn Person B die Buchungsliste öffnet, dann sieht sie Datum, Betrag und Konto mit „Nur Betrag“, aber weder „REWE“ noch den Verwendungszweck noch die Kategorie.
- Gegeben derselbe Fall, wenn Person B die Statistik nach Kategorie oder nach Händler öffnet, dann sind die 50,00 € unter dem neutralen Sammelposten enthalten und weder unter Lebensmittel noch unter „REWE“.
- Gegeben derselbe Fall, wenn Person B den CSV-Export, die Suche, das Dashboard-Widget oder die Schnittstelle nutzt, dann erhält sie keine der verborgenen Angaben.
- Gegeben Person B ist Administrator, wenn sie die Buchung ansieht, dann gelten für sie dieselben Einschränkungen.
- Gegeben Person A, wenn sie die Buchung ansieht, dann sieht sie alle Angaben vollständig.

### FA-008: Erstübernahme mit größtmöglicher Historie

**Beschreibung:** Beim ersten Verbinden eines Kontos ruft Yuvomi die gebuchten Umsätze so weit zurück ab, wie Sparkasse und Vermittlungsdienst sie bereitstellen. Yuvomi zeigt an, ab welchem Datum Umsätze übernommen wurden.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben der Vermittlungsdienst stellt für ein Konto Umsätze der letzten N Tage bereit, wenn die Person das Konto verbindet, dann werden alle gebuchten Umsätze dieser N Tage übernommen.
- Gegeben die Erstübernahme ist abgeschlossen, wenn die Person das verbundene Konto ansieht, dann nennt Yuvomi das Datum des ältesten übernommenen Umsatzes und die Anzahl übernommener Umsätze.

### FA-009: Abruf auf Anstoß des Nutzers

**Beschreibung:** Neue Umsätze werden ausschließlich abgerufen, wenn der Eigentümer den Abruf anstößt, entweder für alle eigenen verbundenen Konten oder für ein einzelnes. Yuvomi ruft nicht selbstständig im Hintergrund ab. Während des Abrufs zeigt Yuvomi den Fortschritt; danach eine Zusammenfassung (neue Buchungen, abgeglichene Buchungen, nicht zugeordnete Buchungen) und den Zeitpunkt des Abrufs. Bei jedem Konto ist der Zeitpunkt des letzten erfolgreichen Abrufs sichtbar.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein verbundenes Konto mit drei neuen Umsätzen bei der Bank, wenn der Eigentümer „Umsätze abrufen“ wählt, dann erscheinen die drei Umsätze als Buchungen und die Zusammenfassung nennt „3 neu“.
- Gegeben ein verbundenes Konto, wenn 24 Stunden lang niemand einen Abruf anstößt, dann hat Yuvomi in dieser Zeit keine Anfrage an den Vermittlungsdienst gestellt.
- Gegeben ein geteiltes Konto von Person A, wenn Person B das Konto ansieht, dann wird ihr kein Abruf für dieses Konto angeboten, wohl aber der Zeitpunkt des letzten Abrufs angezeigt.
- Gegeben ein erfolgreicher Abruf, wenn die Person das Konto ansieht, dann zeigt Yuvomi Datum und Uhrzeit dieses Abrufs.

### FA-010: Übernahme als normale Buchungen

**Beschreibung:** Jeder gebuchte Umsatz wird zu einer normalen Buchung im bestehenden Budget: Ausgaben mit negativem, Eingänge mit positivem Betrag, mit Buchungsdatum, Händler beziehungsweise Gegenpartei, Verwendungszweck, Konto und Kategorie. Der Titel der Buchung wird aus dem Händler vorbelegt. Die Buchung ist als „von der Bank übernommen“ gekennzeichnet, erscheint in Buchungsliste, Monatsübersicht, Kontostand, Vermögen, Monatsplan, Statistik, Suche und Export wie jede andere Buchung und kann wie jede andere bearbeitet, mit Belegen versehen oder gelöscht werden. Umbuchungen zwischen zwei eigenen verbundenen Konten werden nicht gesondert erkannt.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein Umsatz „-23,40 €, 03.11.2026, REWE Markt GmbH, Verwendungszweck ‚Kartenzahlung‘“, wenn er übernommen wird, dann zeigt die Buchungsliste eine Ausgabe von 23,40 € am 03.11.2026 mit Titel „REWE Markt GmbH“, dem Verwendungszweck und dem Kennzeichen „von der Bank übernommen“.
- Gegeben übernommene Buchungen im November 2026, wenn die Person die Monatsübersicht, den Monatsplan und die Statistik für November öffnet, dann sind deren Beträge dort enthalten.
- Gegeben eine übernommene Buchung, wenn die Person Titel, Kategorie oder Notiz ändert und speichert, dann bleibt die Änderung erhalten, auch nach weiteren Abrufen.
- Gegeben eine übernommene Buchung, die die Person gelöscht hat, wenn sie erneut abruft, dann wird der Umsatz nicht wieder angelegt.
- Gegeben ein vorgemerkter, noch nicht gebuchter Umsatz bei der Bank, wenn abgerufen wird, dann wird er nicht übernommen; nach seiner Buchung bei der Bank wird er beim nächsten Abruf übernommen.

### FA-011: Keine doppelten Buchungen

**Beschreibung:** Yuvomi erkennt Umsätze, die bereits übernommen wurden, und legt sie bei keinem weiteren Abruf erneut an, auch wenn sich Abrufzeiträume überschneiden, ein Abruf abgebrochen wurde oder die Freigabe erneuert wurde. Zwei echte, gleich aussehende Umsätze (gleicher Tag, gleicher Betrag, gleicher Händler) werden beide übernommen.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben 40 bereits übernommene Umsätze, wenn derselbe Zeitraum erneut abgerufen wird, dann bleibt die Zahl der Buchungen bei 40.
- Gegeben ein Abruf wurde während der Verarbeitung unterbrochen, wenn er wiederholt wird, dann ist jeder Umsatz genau einmal als Buchung vorhanden.
- Gegeben zwei Umsätze, die die Bank als verschiedene Umsätze führt, mit gleichem Tag, Betrag und Händler, wenn sie abgerufen werden, dann entstehen zwei Buchungen.
- Gegeben eine erneuerte Freigabe, wenn danach abgerufen wird, dann entstehen keine Doppel der vor der Erneuerung übernommenen Umsätze.

### FA-012: Regeln für Kategorien verwalten

**Beschreibung:** Jede Person legt eigene Regeln an, bearbeitet, sortiert und löscht sie. Eine Regel besteht aus einem Suchbegriff, dem Suchfeld (Händler, Verwendungszweck oder beides) und einer Ausgaben- oder Einnahmenkategorie mit optionaler Unterkategorie. Der Suchbegriff passt, wenn er im Suchfeld enthalten ist, ohne Beachtung von Groß- und Kleinschreibung. Eine Regel kann direkt aus einer übernommenen Buchung angelegt werden; Suchbegriff und Kategorie sind dann vorbelegt.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben die Person legt die Regel „REWE“ im Händler → Lebensmittel an, wenn sie speichert, dann erscheint die Regel in ihrer Regelliste.
- Gegeben eine übernommene Buchung „REWE Markt GmbH“, wenn die Person „Regel aus dieser Buchung anlegen“ wählt, dann ist der Händler als Suchbegriff vorbelegt und sie kann ihn kürzen.
- Gegeben eine Regel, wenn die Person sie löscht, dann bleiben die bereits damit zugeordneten Buchungen in ihrer Kategorie.
- Gegeben eine Regel ohne Suchbegriff oder ohne Kategorie, wenn die Person speichert, dann meldet Yuvomi den Fehler am Feld und speichert nicht.
- Gegeben die Regeln von Person A, wenn Person B ihre Regelliste öffnet, dann sieht sie die Regeln von Person A nicht.

### FA-013: Automatische Zuordnung beim Abruf

**Beschreibung:** Bei jeder Übernahme wendet Yuvomi die Regeln des Eigentümers des verbundenen Kontos an. Passen mehrere Regeln, gilt die erste in der Reihenfolge der Regelliste. Passt keine Regel, erhält die Buchung die Kategorie „Nicht zugeordnet“, die in Liste und Auswertung als solche erkennbar ist und nach der gefiltert werden kann.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben die Regel „REWE“ → Lebensmittel, wenn ein Umsatz mit dem Händler „REWE Markt GmbH“ übernommen wird, dann steht die Buchung in der Kategorie Lebensmittel.
- Gegeben die Regeln „AMAZON“ → Einkauf (Position 1) und „AMAZON PRIME“ → Abonnements (Position 2), wenn ein Umsatz „AMAZON PRIME“ übernommen wird, dann steht er unter Einkauf; nach Tausch der Reihenfolge steht ein neuer solcher Umsatz unter Abonnements.
- Gegeben kein passender Suchbegriff, wenn ein Umsatz übernommen wird, dann steht die Buchung unter „Nicht zugeordnet“.
- Gegeben die Person filtert die Buchungsliste nach „Nicht zugeordnet“, dann sieht sie genau die übernommenen Buchungen ohne passende Regel und ohne von Hand gewählte Kategorie.

### FA-014: Neue Regel auf nicht zugeordnete Buchungen anwenden

**Beschreibung:** Beim Speichern einer Regel zeigt Yuvomi, wie viele übernommene Buchungen der Person unter „Nicht zugeordnet“ auf die Regel passen, und bietet an, sie sofort zuzuordnen. Bereits zugeordnete Buchungen werden nicht verändert.

**Priorität:** Soll

**Akzeptanzkriterien:**
- Gegeben zwölf übernommene Buchungen mit Händler „Aral“ unter „Nicht zugeordnet“, wenn die Person die Regel „Aral“ → Mobilität anlegt und das Zuordnen bestätigt, dann stehen alle zwölf unter Mobilität.
- Gegeben eine übernommene Buchung „Aral“, die bereits unter Lebensmittel steht, wenn die Regel „Aral“ → Mobilität angewendet wird, dann bleibt sie unter Lebensmittel.

### FA-015: Von Hand gewählte Kategorie hat Vorrang

**Beschreibung:** Ändert eine Person die Kategorie einer übernommenen Buchung von Hand, wird diese Wahl von keiner Regel und keinem späteren Abruf überschrieben.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben eine übernommene Buchung „REWE“, die von Hand auf Wohnen umgestellt wurde, wenn danach eine Regel „REWE“ → Lebensmittel angelegt und angewendet oder erneut abgerufen wird, dann bleibt die Buchung unter Wohnen.

### FA-016: Automatischer Abgleich mit vorhandenen Buchungen

**Beschreibung:** Vor dem Anlegen einer neuen Buchung prüft Yuvomi, ob auf demselben Budget-Konto bereits eine passende Buchung existiert, die noch mit keinem Bankumsatz verbunden ist: eine von Hand eingetragene Buchung, eine erwartete, noch zu bestätigende Buchung einer wiederkehrenden Reihe oder die erwartete Zahlung eines Abonnements. Passend heißt: gleicher Betrag auf den Cent und ein Datum, das höchstens fünf Kalendertage vom Buchungsdatum der Bank abweicht. Gibt es genau eine passende Buchung, oder unter mehreren genau eine mit dem geringsten Datumsabstand, verbindet Yuvomi den Umsatz automatisch mit ihr: Es entsteht keine zweite Buchung, die vorhandene Buchung gilt als gebucht, erhält Buchungsdatum, Händler und Verwendungszweck der Bank und das Kennzeichen „mit Bankumsatz abgeglichen“. Kategorie, Titel, Notiz, Verantwortliche und Belege der vorhandenen Buchung bleiben erhalten. Passen mehrere gleich gut, wird nicht automatisch verbunden; der Umsatz wird als neue Buchung übernommen.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben eine erwartete Mietzahlung „Miete, -950,00 €, 01.12.2026“ aus einer wiederkehrenden Reihe auf dem verbundenen Konto, wenn ein Umsatz über -950,00 € vom 02.12.2026 übernommen wird, dann gibt es für Dezember genau eine Buchung „Miete“, sie gilt als gebucht und trägt das Datum 02.12.2026 und das Kennzeichen „mit Bankumsatz abgeglichen“.
- Gegeben eine von Hand eingetragene Buchung „Tanken, -60,00 €, 10.11.2026“ in der Kategorie Mobilität, wenn ein Umsatz über -60,00 € vom 12.11.2026 übernommen wird, dann bleibt es bei einer Buchung in der Kategorie Mobilität, und die Summe der Ausgaben im November steigt nicht.
- Gegeben eine von Hand eingetragene Buchung über -60,00 € vom 01.11.2026, wenn ein Umsatz über -60,00 € vom 10.11.2026 übernommen wird, dann wird nicht verbunden und der Umsatz wird als neue Buchung angelegt.
- Gegeben zwei von Hand eingetragene Buchungen über je -20,00 € am 05.11.2026, wenn ein Umsatz über -20,00 € vom 05.11.2026 übernommen wird, dann wird nicht verbunden und der Umsatz wird als neue Buchung angelegt.
- Gegeben die erwartete Zahlung eines Abonnements über -12,99 € am 15.11.2026, wenn ein Umsatz über -12,99 € vom 16.11.2026 übernommen wird, dann wird er mit dieser Zahlung verbunden und das Abonnement zeigt die Zahlung als erfolgt.
- Gegeben eine Buchung, die bereits mit einem Bankumsatz verbunden ist, wenn ein weiterer Umsatz mit gleichem Betrag übernommen wird, dann wird er nicht mit ihr verbunden.

### FA-017: Abgleich aufheben

**Beschreibung:** Bei einer automatisch abgeglichenen Buchung kann die Person mit Schreibrecht an dieser Buchung den Abgleich aufheben. Die vorhandene Buchung erhält ihren Zustand vor dem Abgleich zurück (Datum, gebucht oder erwartet), der Bankumsatz wird als eigene Buchung angelegt und künftig nicht erneut automatisch mit derselben Buchung verbunden.

**Priorität:** Soll

**Akzeptanzkriterien:**
- Gegeben die abgeglichene Buchung „Tanken“ aus FA-016, wenn die Person „Abgleich aufheben“ wählt, dann gibt es zwei Buchungen: „Tanken, -60,00 €, 10.11.2026“ ohne Kennzeichen und die übernommene Buchung vom 12.11.2026.
- Gegeben ein aufgehobener Abgleich, wenn erneut abgerufen wird, dann wird der Umsatz nicht wieder mit derselben Buchung verbunden.

### FA-018: Auswertung nach Kategorie, Händler und Zeitraum

**Beschreibung:** Die bestehende Statistik des Budgets zeigt die Ausgaben für den gewählten Zeitraum (Woche, Monat oder Jahr, mit Wechsel zu früheren Zeiträumen) wie bisher nach Kategorie und zusätzlich nach Händler, jeweils mit Summe und Anzahl der Buchungen, absteigend nach Summe. Als Händler gilt bei übernommenen Buchungen der von der Bank gemeldete Händler oder die Gegenpartei; von Hand eingetragene Buchungen ohne Händler erscheinen unter „Ohne Händler“. Ein Klick auf eine Kategorie oder einen Händler zeigt die zugehörigen Buchungen des Zeitraums. Die Sichtbarkeitsregeln aus FA-007 gelten.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben im November 2026 drei Buchungen bei „REWE Markt GmbH“ über 20,00 €, 30,00 € und 50,00 €, wenn die Person die Statistik für November nach Händler öffnet, dann zeigt Yuvomi „REWE Markt GmbH: 100,00 €, 3 Buchungen“.
- Gegeben derselbe Fall, wenn die Person „REWE Markt GmbH“ wählt, dann sieht sie genau diese drei Buchungen.
- Gegeben die Person wechselt von Monat auf Jahr 2026, wenn die Statistik lädt, dann beziehen sich Kategorie- und Händlersummen auf das ganze Jahr 2026.
- Gegeben die Summe aller Kategorien eines Zeitraums, wenn sie mit der Summe aller Händler desselben Zeitraums verglichen wird, dann sind beide gleich der Summe der Ausgaben des Zeitraums.

### FA-019: Ausgabengrenzen des Haushalts mit Hinweis

**Beschreibung:** Der bestehende Monatsplan mit einem Betrag je Ausgabenkategorie dient als Ausgabengrenze des Haushalts. Neu ist der Hinweis: Überschreiten die Ausgaben einer Kategorie im laufenden Monat den geplanten Betrag, zeigt Yuvomi einen Hinweis mit Kategorie, Grenze, aktuellem Stand und Betrag der Überschreitung. Übernommene Buchungen zählen dabei genau wie von Hand eingetragene Buchungen derselben Sichtbarkeit.

Stand und Hinweis richten sich wie im bestehenden Monatsplan nach dem, was die betrachtende Person sehen darf:

- **Gemeinsames Budget:** Alle Buchungen zählen in ihrer Kategorie. Private Konten gibt es in diesem Modus nicht (FA-006). Der Stand ist deshalb für alle gleich, und alle Mitglieder mit Budget-Zugriff sehen denselben Hinweis.
- **Getrennte Budgets:** Der Stand wird für jede Person einzeln berechnet. Es zählen die Buchungen, deren Kategorie sie sehen darf: die geteilten Buchungen aller Mitglieder und ihre eigenen privaten Buchungen. Private Buchungen anderer Personen zählen in keiner Kategorie des Monatsplans mit, denn sonst würde Stand oder Hinweis die verborgene Kategorie verraten (FA-007, NFA-011). Ihre Beträge zählen weiterhin in den Ausgaben des Monats, in Kontoständen, im Vermögen und beim Sparziel. Stand und Hinweis können sich daher von Person zu Person unterscheiden. Für den Hinweis gilt immer dieser Stand des ganzen Haushalts aus Sicht der Person, auch wenn sie im Monatsplan gerade nur ihre eigenen Buchungen anzeigt.

Ausgaben auf privaten Konten begrenzt jede Person mit ihren persönlichen Grenzen (FA-020).

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein Haushalt mit gemeinsamem Budget, im Monatsplan Lebensmittel 400,00 € und bisherige Ausgaben im laufenden Monat von 380,00 €, wenn ein Umsatz über 30,00 € in Lebensmittel übernommen wird, dann zeigt Yuvomi allen Mitgliedern mit Budget-Zugriff den Hinweis „Lebensmittel: 410,00 € von 400,00 €, 10,00 € überschritten“.
- Gegeben ein Haushalt mit getrennten Budgets, Lebensmittel 400,00 € im Monatsplan und geteilte Ausgaben in Lebensmittel von 380,00 € im laufenden Monat, wenn Person A einen Umsatz über 30,00 € in Lebensmittel von einem geteilten Konto übernimmt, dann sehen Person A und Person B beide den Hinweis „Lebensmittel: 410,00 € von 400,00 €, 10,00 € überschritten“.
- Gegeben dieselbe Ausgangslage mit getrennten Budgets, wenn Person A stattdessen einen Umsatz über 30,00 € in Lebensmittel von ihrem privaten Konto übernimmt, dann sieht Person A den Hinweis „Lebensmittel: 410,00 € von 400,00 €, 10,00 € überschritten“. Person B sieht beim Monatsplan für Lebensmittel weiter 380,00 € von 400,00 € und keinen Hinweis. Die 30,00 € sind in den Ausgaben des Monats von Person B enthalten.
- Gegeben ein Haushalt mit getrennten Budgets und beliebige private Umsätze von Person A, wenn Person B Monatsplan, Hinweise oder Schnittstelle nutzt, dann ändern diese Umsätze bei ihr weder den Stand noch den Hinweis irgendeiner Kategorie.
- Gegeben eine bestehende Überschreitung, wenn danach ein weiterer Umsatz in Lebensmittel übernommen wird, dann wird der Hinweis aktualisiert und nicht als zweiter Hinweis wiederholt.
- Gegeben eine Kategorie ohne geplanten Betrag, wenn Ausgaben darin anfallen, dann erscheint kein Hinweis.
- Gegeben eine Überschreitung in einem vergangenen Monat, wenn eine Buchung in diesem Monat nachträglich übernommen wird, dann erscheint kein Hinweis.

### FA-020: Persönliche Ausgabengrenzen für private Konten

**Beschreibung:** Bei getrennten Budgets legt jede Person zusätzlich eigene Monatsgrenzen je Ausgabenkategorie fest, die nur für die Buchungen ihrer privaten Konten gelten. Die Grenzen und deren Stand sieht nur die Person selbst. Überschreiten die Ausgaben ihrer privaten Konten in einer Kategorie im laufenden Monat die persönliche Grenze, erhält nur sie einen Hinweis wie in FA-019.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein Haushalt mit getrennten Budgets und Person A mit einem privaten Konto, wenn sie die persönliche Grenze „Freizeit 100,00 €“ setzt, dann zeigt Yuvomi ihr den Stand ihrer privaten Ausgaben in Freizeit gegen 100,00 €.
- Gegeben dieselbe Grenze und private Freizeit-Ausgaben von 95,00 €, wenn ein privater Umsatz über 10,00 € in Freizeit übernommen wird, dann erhält Person A den Hinweis „Freizeit: 105,00 € von 100,00 €, 5,00 € überschritten“, und Person B erhält keinen Hinweis.
- Gegeben Ausgaben von Person A in Freizeit auf einem geteilten Konto, wenn der Stand der persönlichen Grenze berechnet wird, dann zählen diese Ausgaben nicht mit.
- Gegeben Person B, wenn sie den Monatsplan oder die Auswertung öffnet, dann sieht sie die persönlichen Grenzen von Person A nicht.
- Gegeben ein Haushalt mit gemeinsamem Budget, wenn eine Person das Budget öffnet, dann werden persönliche Grenzen nicht angeboten.

### FA-021: Darstellung der Hinweise

**Beschreibung:** Hinweise auf Überschreitungen erscheinen innerhalb von Yuvomi: in der Zusammenfassung des Abrufs, der sie ausgelöst hat, und im Budget beim Monatsplan beziehungsweise bei den persönlichen Grenzen, solange die Überschreitung im laufenden Monat besteht. Die Person kann einen Hinweis für den laufenden Monat ausblenden. Das gilt nur für sie selbst. Den Hinweis zu einer Haushaltsgrenze sieht jedes Mitglied mit Budget-Zugriff, für das nach seinem eigenen Stand (FA-019) eine Überschreitung besteht, und zwar mit diesem Stand. Hinweise zu persönlichen Grenzen sieht nur deren Inhaber. Die Zusammenfassung eines Abrufs sieht nur die Person, die abgerufen hat, mit ihrem eigenen Stand.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben eine Überschreitung durch einen Abruf, wenn die Zusammenfassung des Abrufs erscheint, dann enthält sie den Hinweis mit dem Stand der abrufenden Person.
- Gegeben nach FA-019 besteht für eine Person eine Überschreitung, wenn sie das Budget öffnet, dann sieht sie den Hinweis beim Monatsplan beziehungsweise bei ihren persönlichen Grenzen.
- Gegeben ein Haushalt mit getrennten Budgets und eine Überschreitung in Lebensmittel, die nur durch private Umsätze von Person A entsteht, wenn Person B das Budget öffnet, dann sieht sie keinen Hinweis zu Lebensmittel.
- Gegeben die Person hat den Hinweis für Lebensmittel im Dezember ausgeblendet, wenn sie das Budget im Dezember erneut öffnet, dann erscheint er nicht mehr; im Januar beginnt die Prüfung neu.
- Gegeben Person A hat einen Hinweis zu einer Haushaltsgrenze ausgeblendet, wenn Person B mit derselben Überschreitung das Budget öffnet, dann sieht Person B den Hinweis weiterhin.

### FA-022: Übersicht der eigenen Verbindungen und Ablauf der Freigabe

**Beschreibung:** Jede Person sieht ihre verbundenen Konten mit Sparkasse, Kontoname, gekürzter IBAN, verbundenem Budget-Konto, Sichtbarkeit, Zeitpunkt des letzten Abrufs, Gültigkeit der Freigabe und Zustand (aktiv, läuft bald ab, abgelaufen). Ab sieben Tagen vor Ablauf weist Yuvomi im Budget auf den bevorstehenden Ablauf hin.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben eine Freigabe, die am 20.03.2027 abläuft, wenn die Person am 15.03.2027 das Budget öffnet, dann sieht sie den Hinweis „Freigabe für ‚Girokonto‘ läuft am 20.03.2027 ab“ mit der Schaltfläche „Freigabe erneuern“.
- Gegeben eine abgelaufene Freigabe, wenn die Person einen Abruf anstößt, dann ruft Yuvomi nicht ab, sondern nennt den Ablauf und bietet die Erneuerung an.
- Gegeben Person A hat zwei Konten verbunden, wenn sie die Übersicht öffnet, dann sieht sie beide mit allen genannten Angaben; Person B sieht in ihrer Übersicht keines davon.

### FA-023: Freigabe erneuern

**Beschreibung:** Der Eigentümer erneuert eine ablaufende oder abgelaufene Freigabe über denselben Weg wie beim Verbinden. Verbindung, Zuordnung zum Budget-Konto, Sichtbarkeit, Regeln und alle übernommenen Buchungen bleiben erhalten.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben eine abgelaufene Freigabe, wenn der Eigentümer sie erneuert und bei der Sparkasse bestätigt, dann zeigt die Übersicht das neue Ablaufdatum und den Zustand „aktiv“, und alle bisherigen Buchungen sind unverändert vorhanden.
- Gegeben eine erneuerte Freigabe, wenn danach abgerufen wird, dann werden die Umsätze seit dem letzten erfolgreichen Abruf übernommen, soweit die Bank sie noch bereitstellt.

### FA-024: Verbindung trennen

**Beschreibung:** Der Eigentümer trennt die Verbindung eines Kontos nach einer Bestätigung. Yuvomi widerruft die Freigabe beim Vermittlungsdienst, soweit dieser das zulässt, und entfernt alle Verbindungsdaten. Die übernommenen Buchungen und das Budget-Konto bleiben als normale Buchungen und normales Konto erhalten, mit ihrer Sichtbarkeit und Kategorie. Das Konto kann später erneut verbunden werden; dabei entstehen keine Doppel.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben ein verbundenes Konto mit 200 übernommenen Buchungen, wenn der Eigentümer die Verbindung trennt und bestätigt, dann sind alle 200 Buchungen und das Budget-Konto weiter vorhanden, und das Konto trägt nicht mehr das Kennzeichen „mit Bank verbunden“.
- Gegeben eine getrennte Verbindung, wenn die Person das Budget öffnet, dann wird für dieses Konto weder Abruf noch Erneuerung angeboten.
- Gegeben eine getrennte Verbindung, wenn die Person dasselbe Bankkonto erneut mit demselben Budget-Konto verbindet, dann werden bereits vorhandene Umsätze nicht doppelt angelegt.
- Gegeben der Administrator entfernt den Zugang zum Vermittlungsdienst (FA-001), wenn danach ein Mitglied das Budget öffnet, dann sind alle bisher übernommenen Buchungen weiter vorhanden und die Verbindungen werden als getrennt angezeigt.

### FA-025: Verständliche Fehlermeldungen beim Abruf

**Beschreibung:** Schlägt ein Verbinden, Abruf oder Erneuern fehl (Vermittlungsdienst nicht erreichbar, Zugang des Haushalts ungültig, Freigabe abgelaufen oder widerrufen, Abfragegrenze des Dienstes erreicht, Sparkasse nicht verfügbar), nennt Yuvomi die Ursache in Alltagssprache und den nächsten Schritt. Ein fehlgeschlagener Abruf hinterlässt keine halb übernommenen Daten.

**Priorität:** Muss

**Akzeptanzkriterien:**
- Gegeben der Vermittlungsdienst ist nicht erreichbar, wenn die Person abruft, dann meldet Yuvomi „Der Vermittlungsdienst ist gerade nicht erreichbar. Bitte später erneut versuchen.“ (sinngemäß), und die Buchungen sind unverändert.
- Gegeben der Zugang des Haushalts ist beim Vermittlungsdienst ungültig geworden, wenn ein Mitglied abruft, dann nennt Yuvomi das Problem und dass der Administrator den Zugang erneuern muss.
- Gegeben der Vermittlungsdienst begrenzt die Zahl der Abrufe und die Grenze ist erreicht, wenn die Person abruft, dann nennt Yuvomi die Begrenzung und, soweit bekannt, ab wann wieder abgerufen werden kann.
- Gegeben ein Fehler in einem von zwei Konten, wenn die Person „Umsätze abrufen“ für alle Konten wählt, dann werden die Umsätze des fehlerfreien Kontos übernommen und der Fehler beim anderen Konto genannt.

## Daten

Die Integration ergänzt die bestehenden Daten des Budgets (Konten, Buchungen, Kategorien, Monatsplan, wiederkehrende Reihen, Abonnements). Neue Daten liegen wie alle anderen Yuvomi-Daten ausschließlich auf dem Server des Haushalts. Die folgenden Datenobjekte beschreiben fachlich, was gespeichert wird; Aufbau und Speicherform legt das Pflichtenheft fest.

### Zugang zum Vermittlungsdienst (je Haushalt)

| Feld | Pflicht | Regel |
|---|---|---|
| Vermittlungsdienst | ja | Kennung des Dienstes |
| Zugangsdaten | ja | Geschützt gespeichert; nach dem Speichern nie wieder lesbar ausgegeben (NFA-009) |
| Hinterlegt von | ja | Administrator, der den Zugang gespeichert hat |
| Hinterlegt am | ja | Zeitpunkt |
| Zuletzt erfolgreich geprüft | nein | Zeitpunkt |

**Aufbewahrung:** bis der Administrator den Zugang entfernt oder ersetzt. Höchstens ein Zugang je Haushalt.

### Bankverbindung (Freigabe)

| Feld | Pflicht | Regel |
|---|---|---|
| Eigentümer | ja | Person, die verbunden hat; unveränderlich |
| Institut | ja | Sparkasse laut Vermittlungsdienst |
| Kennung der Freigabe beim Vermittlungsdienst | ja | Nur für Abruf, Erneuerung und Widerruf; nie angezeigt |
| Freigabe erteilt am | ja | Datum |
| Freigabe gültig bis | ja | Datum, wie vom Dienst gemeldet |
| Zustand | ja | aktiv, läuft bald ab (ab 7 Tagen vor Ablauf), abgelaufen, widerrufen |

**Aufbewahrung:** bis zum Trennen (FA-024), zum Entfernen des Haushaltszugangs oder zum Löschen der Person; dann vollständig gelöscht.

### Verbundenes Konto

| Feld | Pflicht | Regel |
|---|---|---|
| Bankverbindung | ja | Zugehörige Freigabe |
| Budget-Konto | ja | Höchstens ein Bankkonto je Budget-Konto |
| Kennung des Kontos beim Vermittlungsdienst | ja | Nie angezeigt |
| IBAN | ja | Angezeigt nur gekürzt (letzte vier Stellen) |
| Kontoname laut Bank | nein | |
| Währung | ja | Euro |
| Sichtbarkeit | ja | geteilt oder privat; privat nur bei getrennten Budgets (FA-006) |
| Ältester übernommener Umsatz | nein | Datum, nach der Erstübernahme gesetzt |
| Letzter erfolgreicher Abruf | nein | Zeitpunkt |
| Saldo laut Bank beim letzten Abruf | nein | Betrag und Zeitpunkt (für FA-004) |

**Aufbewahrung:** Die Verbindungsangaben werden beim Trennen gelöscht. Das Budget-Konto selbst bleibt bestehen. Ein Merkmal, das erneutes Verbinden ohne Doppel erlaubt (FA-024), darf am Budget-Konto oder an den Buchungen verbleiben.

### Übernommene Buchung (Ergänzung der bestehenden Buchung)

Jede übernommene Buchung ist eine normale Buchung des Budgets mit allen bestehenden Feldern (Betrag, Datum, Titel, Kategorie, Unterkategorie, Konto, Sichtbarkeit, Eigentümer, Notiz, Belege, Verantwortliche). Zusätzlich:

| Feld | Pflicht | Regel |
|---|---|---|
| Herkunft | ja | „von Hand“ (Bestand) oder „von der Bank übernommen“ |
| Umsatzkennung der Bank | ja bei Herkunft Bank | Eindeutig je Konto; Grundlage der Dublettenerkennung (FA-011); bleibt nach Trennen erhalten |
| Buchungsdatum laut Bank | ja bei Herkunft Bank | |
| Händler / Gegenpartei | nein | Wie von der Bank gemeldet; Grundlage der Auswertung nach Händler |
| Verwendungszweck | nein | Wie von der Bank gemeldet |
| Kategorie von Hand gewählt | ja | ja/nein; bei „ja“ ändert keine Regel die Kategorie (FA-015) |
| Angewandte Regel | nein | Verweis auf die Regel, die zugeordnet hat |
| Abgleich | nein | Bei abgeglichener vorhandener Buchung: Kennzeichen und vorheriger Zustand (Datum, gebucht/erwartet), um FA-017 zu ermöglichen |
| Gelöscht-Merkmal | - | Gelöschte übernommene Umsätze dürfen beim erneuten Abruf nicht wieder entstehen (FA-010); dafür bleibt die Umsatzkennung gespeichert |

**Regeln:** Ausgaben negativ, Eingänge positiv; Betrag auf den Cent genau wie von der Bank gemeldet. Die Sichtbarkeit folgt dem verbundenen Konto (FA-005, FA-006). Der Eigentümer ist der Eigentümer des verbundenen Kontos.

**Aufbewahrung:** wie jede Buchung unbefristet, bis eine berechtigte Person sie löscht. Trennen der Verbindung oder Entfernen des Haushaltszugangs löscht keine Buchung.

### Kategorisierungsregel

| Feld | Pflicht | Regel |
|---|---|---|
| Eigentümer | ja | Person, die die Regel angelegt hat; nur sie sieht und ändert sie |
| Suchbegriff | ja | Mindestens zwei Zeichen; Vergleich „enthält“, ohne Groß-/Kleinschreibung |
| Suchfeld | ja | Händler, Verwendungszweck oder beides |
| Kategorie | ja | Bestehende Ausgaben- oder Einnahmenkategorie |
| Unterkategorie | nein | Muss zur Kategorie gehören |
| Reihenfolge | ja | Bestimmt den Vorrang bei mehreren passenden Regeln |

**Aufbewahrung:** bis die Person die Regel löscht. Wird eine Kategorie gelöscht, gilt für Regeln auf diese Kategorie dasselbe wie im Bestand für Buchungen dieser Kategorie; die Regel wird als ungültig angezeigt.

### Persönliche Ausgabengrenze

| Feld | Pflicht | Regel |
|---|---|---|
| Person | ja | Inhaber; nur er sieht die Grenze |
| Kategorie | ja | Ausgabenkategorie; je Person und Kategorie höchstens eine Grenze |
| Monatsbetrag | ja | Größer als 0, in Euro |

**Aufbewahrung:** bis die Person die Grenze löscht. Wie im bestehenden Monatsplan gilt die Grenze für jeden Monat; ein Verlauf früherer Werte wird nicht gespeichert.

### Ausgabengrenze des Haushalts

Bestehender Monatsplan, unverändert in Aufbau und Rechten.

### Hinweis auf Überschreitung

| Feld | Pflicht | Regel |
|---|---|---|
| Person | ja | Person, für die der Hinweis gilt; jede Person hat ihren eigenen Hinweis |
| Art | ja | Haushaltsgrenze oder persönliche Grenze |
| Kategorie | ja | |
| Monat | ja | Nur laufender Monat |
| Grenze und Stand | ja | Stand aus Sicht dieser Person nach FA-019 beziehungsweise FA-020, zum Zeitpunkt der Anzeige berechnet |
| Ausgeblendet | nein | ja/nein; gilt nur für diese Person und diesen Monat |

**Regeln:** Bei gemeinsamem Budget ist der Stand einer Haushaltsgrenze für alle Personen gleich. Bei getrennten Budgets kann er je Person verschieden sein. Stand und Hinweis einer Person enthalten nie private Buchungen anderer Personen in einer Kategorie.

**Aufbewahrung:** nur für den laufenden Monat; ältere Hinweise werden nicht aufbewahrt.

### Übergreifende Regeln

- Alle neuen Daten sind Teil der bestehenden Datensicherung von Yuvomi; nach einer Wiederherstellung sind Buchungen, Regeln und Grenzen vollständig vorhanden.
- Beim Löschen einer Person aus dem Haushalt werden ihre Bankverbindungen, Regeln und persönlichen Grenzen gelöscht; ihre Buchungen werden behandelt wie bisher die Buchungen einer gelöschten Person.
- Bank-Zugangsdaten (Anmeldename, PIN, TAN) werden nie gespeichert.

## Schnittstellen

### Vermittlungsdienst (Kontoinformationsdienst nach PSD2)

- **Zweck:** Lesender Zugriff auf Girokonten bei Sparkassen: Liste der Institute, Einholen und Erneuern der Freigabe mit Weiterleitung zur Sparkasse, Abruf der Konten, des Saldos und der gebuchten Umsätze, Widerruf der Freigabe.
- **Richtung:** Yuvomi ruft den Dienst auf; der Dienst leitet die Person nach der Freigabe zu Yuvomi zurück. Andere eingehende Verbindungen vom Dienst sind nicht vorgesehen.
- **Anmeldung:** Jeder Haushalt meldet sich selbst beim Dienst an und hinterlegt seinen Zugang in Yuvomi (FA-001). Es gibt keinen gemeinsamen Zugang über den Kunden oder das Yuvomi-Projekt.
- **Freigabe:** gilt je nach Bank und Dienst etwa drei bis sechs Monate und muss danach von der Person in der Sparkassen-App erneuert werden (FA-022, FA-023).
- **Übertragene Daten:** Von Yuvomi an den Dienst nur, was für Freigabe und Abruf nötig ist (Zugang des Haushalts, gewähltes Institut, Rücksprungadresse, Kennungen von Freigabe und Konto, Abrufzeitraum). Vom Dienst an Yuvomi: Kontoangaben, Saldo und Umsätze.
- **Welcher Dienst:** offen; der Vorschlag folgt im Pflichtenheft (siehe offene Punkte). Voraussetzung ist, dass der Dienst eine Nutzung durch einzelne Haushalte erlaubt, Sparkassen abdeckt und weitere deutsche Banken anbietet.

### Sparkasse

Keine direkte technische Schnittstelle. Die Person authentifiziert sich ausschließlich auf den Seiten der Sparkasse beziehungsweise in der Sparkassen-App, zu denen der Vermittlungsdienst sie weiterleitet.

### Bestehende Schnittstellen von Yuvomi

- **Programmierschnittstelle (REST, `/api/v1`):** Übernommene Buchungen erscheinen dort wie alle anderen Buchungen, mit denselben Sichtbarkeitsregeln. Bestehende Aufrufe bleiben kompatibel. Ob die neuen Funktionen (Verbinden, Abruf, Regeln, Grenzen) über die Schnittstelle angeboten werden, legt das Pflichtenheft fest; wenn ja, gelten dieselben Rechte und Sichtbarkeitsregeln wie in der Oberfläche.
- **CSV-Export des Budgets:** enthält übernommene Buchungen wie alle anderen, mit Maskierung privater Angaben (FA-007). Ein neuer Export entsteht nicht.

### Importe

Keine über den Abruf beim Vermittlungsdienst hinaus.

## Nichtfunktionale Anforderungen

### Bedienbarkeit

- **NFA-001 Gestaltung:** Alle neuen Ansichten und Dialoge verwenden die bestehenden Bausteine, Muster und Regeln der Yuvomi-Gestaltung (DESIGN.md) und die Konventionen des Projekts (CONTRIBUTING.md). Prüfung: Die vorhandenen automatischen Gestaltungs- und Oberflächenprüfungen des Projekts laufen ohne neue Ausnahmen durch; eine Sichtprüfung im hellen und dunklen Modus zeigt keine Abweichung von bestehenden Budget-Ansichten.
- **NFA-002 Barrierefreiheit:** Die neuen Ansichten erfüllen WCAG 2.2 Stufe AA im hellen und dunklen Modus und sind vollständig mit der Tastatur bedienbar. Prüfung: automatischer Barrierefreiheitstest ohne Verstöße der Stufe AA und manueller Durchgang mit Tastatur und Bildschirmleser durch AF-2 bis AF-8.
- **NFA-003 Geräte:** Alle Abläufe sind auf Bildschirmbreiten ab 320 px (Smartphone) bis Desktop ohne waagerechtes Scrollen bedienbar, wie die bestehende Web-App.
- **NFA-004 Sprachen:** Alle neuen Texte der Oberfläche laufen über das bestehende Übersetzungssystem und liegen in allen Sprachen vor, die Yuvomi zum Zeitpunkt der Lieferung anbietet (derzeit 27), mit Deutsch als Referenz. Prüfung: Die Übersetzungsprüfungen des Projekts laufen fehlerfrei.
- **NFA-005 Einfaches Verbinden:** Eine Person, die Yuvomi kennt, verbindet ein Sparkassen-Konto ohne Anleitung in höchstens fünf Minuten, gemessen ohne die Zeit bei der Sparkasse. Prüfung: Durchgang mit mindestens drei Testpersonen des Kunden, davon mindestens zwei erfolgreich innerhalb der Zeit.

### Leistung

- **NFA-006 Abrufdauer:** Die Verarbeitung von bis zu 2.000 Umsätzen (Übernahme, Regeln, Abgleich) dauert nach Eingang der Antwort des Vermittlungsdienstes höchstens 30 Sekunden auf einem System, das die Mindestanforderungen von Yuvomi erfüllt (ab 256 MB Arbeitsspeicher).
- **NFA-007 Auswertungsdauer:** Die Statistik nach Kategorie und Händler für ein Jahr lädt bei 20.000 Buchungen im Haushalt in höchstens 2 Sekunden auf demselben System.
- **NFA-008 Keine Beeinträchtigung:** Während eines Abrufs bleiben alle anderen Bereiche von Yuvomi bedienbar; die Antwortzeit anderer Seiten verlängert sich um höchstens eine Sekunde.

### Sicherheit

- **NFA-009 Geheimnisse:** Zugangsdaten des Vermittlungsdienstes und Kennungen der Freigaben werden verschlüsselt gespeichert und nach dem Speichern über keine Oberfläche, Schnittstelle, keinen Export und kein Protokoll im Klartext ausgegeben. Prüfung: Suche nach den Testzugangsdaten in Datenbankdatei, Backup, Export, Protokollen und Schnittstellenantworten ergibt keinen Treffer im Klartext.
- **NFA-010 Keine Bank-Zugangsdaten:** Yuvomi stellt kein Eingabefeld für Anmeldename, PIN oder TAN der Bank bereit; die Authentifizierung erfolgt ausschließlich bei Sparkasse oder Vermittlungsdienst.
- **NFA-011 Durchsetzung der Sichtbarkeit:** Die Sichtbarkeit privater Konten wird auf dem Server bei jedem Lesezugriff durchgesetzt (Buchungsliste, Monatsübersicht, Statistik, Monatsplan, Hinweise auf Überschreitungen, Zusammenfassung des Abrufs, Konten, Suche, Dashboard, Export, Schnittstelle), ohne Vorrecht für Administratoren. Prüfung: automatisierte Tests für jeden dieser Wege mit einem privaten Konto und einer zweiten Person, die keine verborgene Angabe erhalten darf.
- **NFA-012 Rechte:** Nur der Eigentümer kann für eine Verbindung abrufen, erneuern, die Sichtbarkeit ändern und trennen; nur Administratoren können den Haushaltszugang ändern. Prüfung: automatisierte Tests für jede dieser Handlungen mit nicht berechtigten Personen, die abgewiesen werden.
- **NFA-013 Rücksprung:** Die Rückkehr vom Vermittlungsdienst wird nur für einen Vorgang angenommen, den dieselbe angemeldete Person in derselben Sitzung gestartet hat. Prüfung: Ein Rücksprung mit fremdem oder abgelaufenem Vorgang legt keine Verbindung an.
- **NFA-014 Verbindung:** Die Verbindung zum Vermittlungsdienst erfolgt ausschließlich verschlüsselt (HTTPS mit Zertifikatsprüfung).

### Datenschutz

- **NFA-015 Datensparsamkeit:** Es werden nur Konten übernommen, die die Person ausgewählt hat, und nur die in „Daten“ genannten Angaben gespeichert. An Dritte außer dem Vermittlungsdienst werden keine Daten übertragen; es gibt keine Telemetrie.
- **NFA-016 Widerruf:** Beim Trennen wird die Freigabe beim Vermittlungsdienst widerrufen, soweit der Dienst das anbietet, und die Verbindungsdaten werden innerhalb desselben Vorgangs gelöscht. Die übernommenen Buchungen bleiben auf Wunsch des Kunden erhalten und können wie jede Buchung gelöscht werden.
- **NFA-017 Protokolle:** Protokolle enthalten keine Umsatzdaten, keine vollständige IBAN, keine Namen von Händlern oder Gegenparteien und keine Geheimnisse. Prüfung: Durchsicht der Protokolle nach einem vollständigen Testdurchlauf.
- **NFA-018 Hinweise für Selbsthoster:** Die Datenschutzhinweise für Selbsthoster werden um die Bankverbindung ergänzt (welche Daten an den Vermittlungsdienst gehen, was gespeichert wird, wie lange, wie getrennt und gelöscht wird).

### Betrieb

- **NFA-019 Installation und Aktualisierung:** Die Integration wird mit dem bestehenden Installations- und Aktualisierungsweg von Yuvomi ausgeliefert. Außer dem Hinterlegen des Haushaltszugangs (FA-001) sind keine manuellen Schritte zur Inbetriebnahme nötig. Benötigt die Integration zusätzliche Voraussetzungen (etwa ausgehende Verbindungen oder eine öffentlich erreichbare Rücksprungadresse), sind sie in der Installationsanleitung beschrieben.
- **NFA-020 Ohne Einrichtung unverändert:** Ein Haushalt, der die Integration nicht einrichtet, bemerkt außer dem Eintrag in den Einstellungen keine Änderung; alle bestehenden automatisierten Tests des Projekts laufen unverändert durch.
- **NFA-021 Ausfall des Dienstes:** Ist der Vermittlungsdienst nicht erreichbar, bleiben alle Funktionen von Yuvomi einschließlich Budget und Auswertung nutzbar; betroffen ist nur der Abruf.
- **NFA-022 Datensicherung:** Neue Daten sind in der bestehenden Datensicherung enthalten. Nach einer Wiederherstellung sind Buchungen, Regeln und Grenzen vollständig; Verbindungen funktionieren weiter oder zeigen an, dass die Freigabe erneuert werden muss.
- **NFA-023 Verlässlicher Abruf:** Ein abgebrochener Abruf (Netzwerkfehler, Neustart des Servers) hinterlässt keinen halben Zustand; ein wiederholter Abruf führt zum selben Ergebnis wie ein ununterbrochener.
- **NFA-024 Kompatibilität:** Bestehende Daten und die bestehende Programmierschnittstelle bleiben ohne Bruch nutzbar; die Aktualisierung einer bestehenden Installation erfolgt ohne Datenverlust.

### Erweiterbarkeit

- **NFA-025 Weitere Banken:** Die Lösung ist so aufgebaut, dass weitere deutsche Banken, die der gewählte Vermittlungsdienst anbietet, ohne Änderung an Regeln, Abgleich, Grenzen, Auswertung, Sichtbarkeit und Datenhaltung hinzukommen können. Prüfung: Das Pflichtenheft weist die Stelle aus, an der eine Bank hinzukommt, und ein Test mit einer Testbank des Vermittlungsdienstes, die keine Sparkasse ist, durchläuft AF-2 und AF-3 ohne Änderung an den genannten Bereichen.

## Rahmenbedingungen

### Technische Vorgaben des Kunden

- **RB-001:** Grundlage ist die Bestandssoftware Yuvomi im Repository `PhillipWayne/yuvomi`, Basiszweig `main`. Die Integration wird in dieses Yuvomi eingefügt und ist kein eigenständiges Produkt.
- **RB-002:** Die Integration fügt sich in Aufbau und Gestaltung des bestehenden Yuvomi ein; die übernommenen Umsätze werden zu Buchungen im bestehenden Budget und erscheinen in dessen Auswertungen.
- **RB-003:** Die Umsätze kommen über eine direkte Verbindung zur Bank über einen zugelassenen Vermittlungsdienst; jeder Haushalt meldet sich dafür selbst beim Dienst an und erneuert die Freigabe regelmäßig in der Sparkassen-App.
- **RB-004:** Zunächst werden Sparkassen angebunden; weitere deutsche Banken sollen später ohne großen Umbau hinzukommen können.
- **RB-005:** Die Haushaltseinstellung zum Budget-Modus hat Vorrang vor der Wahl „privat“ je Konto.

### Zielumgebung

- Selbst gehostete Installation je Haushalt, betrieben auf dem Server des Haushalts (Home-Server, NAS) mit dem bestehenden Installationsweg von Yuvomi.
- Nutzung über die bestehende Web-App in aktuellen Browsern auf Smartphone, Tablet und Desktop.
- Der Server benötigt Zugang zum Internet, um den Vermittlungsdienst zu erreichen.

### Termin

Der Kunde hat den 25.12.2026 als festen Termin genannt. Auf den Hinweis, dass der volle Umfang bis dahin nicht gebaut und geprüft werden kann, hat er entschieden: „Der Termin kann sich verschieben; es soll der volle Umfang auf einmal kommen.“ Der 25.12.2026 gilt daher nicht mehr als Liefertermin. Ein neues Datum ist nicht genannt (siehe offene Punkte). Eine Lieferung in Stufen ist nicht vorgesehen.

### Budget

Ein Kostenrahmen ist nicht genannt; der Kunde hat angegeben, dass die Kosten zweitrangig sind.

### Weitere Rahmenbedingungen aus dem Bestand

- Die Projektdokumentation von Yuvomi (docs/SCOPE.md) lehnt eine Bankverbindung im Kern der Software bisher ab und verweist für Live-Bankdaten auf ergänzende Module neben einem unveränderten Yuvomi (MODULES.md). Wie die Integration in Bezug auf diese Festlegung eingefügt wird, ist eine Entscheidung des Pflichtenhefts; die Festlegung selbst betrifft der offene Punkt OP-02.
- Die Nutzung des Vermittlungsdienstes unterliegt dessen Bedingungen (Anmeldung, Nutzungsgrenzen, gegebenenfalls Kosten) und den Vorgaben der PSD2, insbesondere der begrenzten Gültigkeit der Freigabe.

## Annahmen und offene Punkte

### Annahmen

- **A-01:** Den Zugang zum Vermittlungsdienst hinterlegt der Administrator einmal für den ganzen Haushalt; die einzelnen Personen verbinden darüber ihre eigenen Konten.
- **A-02:** Konten verbinden dürfen alle Mitglieder mit Schreibrecht im Budget-Modul; Mitglieder mit Leserecht sehen die Buchungen, verbinden aber nicht.
- **A-03:** Nur der Eigentümer einer Verbindung kann abrufen, erneuern, die Sichtbarkeit ändern und trennen, auch bei geteilten Konten.
- **A-04:** Übernommen werden nur Girokonten in Euro; Kreditkarten-, Spar-, Depot- und Darlehenskonten sind nicht Teil des Vorhabens.
- **A-05:** Übernommen werden nur gebuchte Umsätze, keine vorgemerkten.
- **A-06:** „Privat“ bedeutet für die übrigen Mitglieder die bestehende Darstellung „Nur Betrag“: Beträge zählen in allen Summen mit, Händler, Verwendungszweck, Titel, Kategorie und Belege sind verborgen.
- **A-07:** Eine nachträgliche Änderung der Sichtbarkeit eines Kontos gilt für alle bisher und künftig aus diesem Konto übernommenen Buchungen.
- **A-08:** Stellt der Administrator auf gemeinsames Budget um, sehen alle Mitglieder auch die Buchungen bisher privater Konten, wie es der Bestand für alle Buchungen vorsieht.
- **A-09:** Regeln gehören der Person, die sie anlegt, und gelten für die Umsätze der Konten, die diese Person verbunden hat.
- **A-10:** Eine Regel passt, wenn ihr Suchbegriff im Händler und/oder Verwendungszweck enthalten ist, ohne Beachtung von Groß- und Kleinschreibung; bei mehreren passenden Regeln entscheidet die Reihenfolge.
- **A-11:** Umsätze ohne passende Regel erhalten die Kategorie „Nicht zugeordnet“.
- **A-12:** Eine neue Regel wird auf Wunsch auf bisher nicht zugeordnete übernommene Buchungen angewendet, nicht auf bereits zugeordnete.
- **A-13:** Der automatische Abgleich verbindet nur bei gleichem Betrag auf den Cent, gleichem Budget-Konto und höchstens fünf Kalendertagen Abstand, und nur, wenn genau eine Buchung am besten passt.
- **A-14:** Ein automatischer Abgleich kann von der Person aufgehoben werden (FA-017).
- **A-15:** Beim Abgleich bleiben Kategorie, Titel, Notiz, Verantwortliche und Belege der vorhandenen Buchung erhalten; Datum, Händler und Verwendungszweck kommen von der Bank.
- **A-16:** Als Ausgabengrenzen des Haushalts dient der bestehende Monatsplan; persönliche Grenzen sind ebenfalls Monatsgrenzen je Kategorie.
- **A-17:** Persönliche Grenzen beziehen sich nur auf Buchungen der privaten verbundenen Konten der Person, nicht auf geteilte Konten und nicht auf von Hand eingetragene private Buchungen ohne verbundenes Konto.
- **A-18:** Hinweise auf Überschreitungen erscheinen innerhalb der Yuvomi-Oberfläche, nicht per Push oder E-Mail.
- **A-19:** Der Hinweis auf den Ablauf der Freigabe erscheint ab sieben Tagen vor Ablauf.
- **A-20:** Für die Auswertung genügen die bestehenden Zeiträume Woche, Monat und Jahr mit Wechsel zu früheren Zeiträumen.
- **A-21:** Beim Verbinden mit einem neuen Budget-Konto wird der Anfangsbestand so gesetzt, dass der Kontostand dem Saldo der Bank entspricht (FA-004).
- **A-22:** Umbuchungen zwischen zwei eigenen verbundenen Konten werden nicht automatisch als Umbuchung erkannt, sondern als Ausgabe und Eingang übernommen.
- **A-23:** Kosten und Vertrag mit dem Vermittlungsdienst trägt jeder Haushalt selbst.
- **A-24:** Neue Oberflächentexte werden wie im Projekt üblich in alle angebotenen Sprachen übersetzt (NFA-004), weil die Integration sich in das bestehende Yuvomi einfügen soll.
- **A-25:** Private Umsätze gehen bei getrennten Budgets nur in den Stand der Haushaltsgrenzen ihres Eigentümers ein, für alle anderen Personen in keine Kategorie des Monatsplans. Das entspricht dem bestehenden Monatsplan und der Vorgabe des Kunden, dass die Kategorie privater Umsätze verborgen bleibt. Stand und Hinweis einer Haushaltsgrenze können sich deshalb je Person unterscheiden (FA-019, FA-021).

### Offene Punkte

- **OP-01 Neuer Termin:** Der 25.12.2026 ist nicht mehr der Liefertermin, ein neues Datum fehlt. Bis wann soll der volle Umfang geliefert werden?
- **OP-02 Verhältnis zur Projektfestlegung:** Die Projektdokumentation von Yuvomi (docs/SCOPE.md) schließt eine Bankverbindung im Kern bisher aus und verweist auf ergänzende Module. Soll diese Festlegung für das Repository des Kunden aufgehoben und angepasst werden, oder soll die Integration so geliefert werden, dass die Festlegung bestehen bleiben kann? Die technische Ausgestaltung schlägt das Pflichtenheft vor.
- **OP-03 Wahl des Vermittlungsdienstes:** Welcher zugelassene Vermittlungsdienst genutzt wird, ist nicht festgelegt. Vorschlag folgt im Pflichtenheft.
- **OP-04 Benachrichtigungskanal:** Sollen Hinweise auf überschrittene Grenzen oder auf den Ablauf der Freigabe zusätzlich als Push-Mitteilung oder E-Mail kommen (heute angenommen: nur in der Oberfläche, A-18)?
- **OP-05 Freier Zeitraum:** Genügen Woche, Monat und Jahr, oder wird ein frei wählbarer Von-bis-Zeitraum in der Auswertung benötigt (A-20)?
- **OP-06 Abgleichskriterien:** Sind gleicher Betrag und höchstens fünf Tage Abstand die richtigen Kriterien (A-13), oder sollen etwa abweichende Beträge bei Abonnements mit wechselndem Preis ebenfalls verbunden werden?
- **OP-07 Regeln für den Haushalt:** Sollen Regeln nur persönlich sein (A-09), oder soll es zusätzlich gemeinsame Regeln für geteilte Konten geben?
- **OP-08 Persönliche Grenzen:** Sollen persönliche Grenzen auch von Hand eingetragene private Buchungen einbeziehen (A-17)?
- **OP-09 Hinweis vor Umstellung des Budget-Modus:** Soll Yuvomi den Administrator vor dem Umstellen auf gemeinsames Budget warnen, wenn dadurch private Konten für alle sichtbar werden (A-08)?
- **OP-10 Weitere Kontoarten:** Sollen außer Girokonten auch Spar- oder Kreditkartenkonten der Sparkasse übernommen werden (A-04)?
- **OP-11 Private Umsätze und Haushaltsgrenzen:** Bei getrennten Budgets zählen private Umsätze für andere Personen in keiner Kategorie des Monatsplans. Stand und Hinweis einer Haushaltsgrenze sind deshalb je Person verschieden (A-25). Soll das so bleiben? Die Alternative wäre, private Beträge für alle in ihrer Kategorie mitzuzählen. Dann gäbe es einen gemeinsamen Stand und einen gemeinsamen Hinweis. Ein Hinweis, den ein privater Umsatz auslöst, würde den anderen aber dessen Kategorie verraten. Das widerspräche der Vorgabe, dass die Kategorie privater Umsätze verborgen bleibt.

## Abnahme und Lieferumfang

### Lieferumfang

1. Die erweiterte Yuvomi-Software im Repository `PhillipWayne/yuvomi`, auf Basis von `main`, als prüfbare Änderung (Zweig mit Änderungsantrag), mit allen Funktionen FA-001 bis FA-025.
2. Automatisierte Tests für die funktionalen Anforderungen und für NFA-009, NFA-011, NFA-012, NFA-013 und NFA-023, eingebunden in die bestehende Testausführung des Projekts.
3. Eine Anleitung für Haushalte: Anmeldung beim Vermittlungsdienst, Hinterlegen des Zugangs, Verbinden, Abrufen, Regeln, Grenzen, Erneuern und Trennen.
4. Ergänzte Installationsanleitung mit allen zusätzlichen Betriebsvoraussetzungen (NFA-019).
5. Ergänzte Datenschutzhinweise für Selbsthoster (NFA-018).
6. Fortgeschriebene Projektdokumentation (Spezifikation des Budgets, Änderungsprotokoll) nach den Gepflogenheiten des Projekts.
7. Übersetzungen aller neuen Oberflächentexte in die angebotenen Sprachen (NFA-004).

### Abnahmeverfahren

1. **Voraussetzung:** Alle automatisierten Prüfungen des Projekts (Tests, Typ-, Gestaltungs-, Übersetzungs- und Schnittstellenprüfungen) laufen ohne Fehler und ohne neue Ausnahmen.
2. **Funktionsprüfung mit Testumgebung:** Die Akzeptanzkriterien aller Anforderungen FA-001 bis FA-025 werden gegen die Testumgebung (Sandbox) des Vermittlungsdienstes durchlaufen und protokolliert. Abgenommen ist eine Anforderung, wenn alle ihre Akzeptanzkriterien erfüllt sind.
3. **Prüfung mit echtem Konto:** Der Kunde verbindet mindestens ein echtes Sparkassen-Konto in einer Testinstallation und prüft AF-1 bis AF-9, insbesondere Vollständigkeit der Umsätze gegenüber dem Online-Banking, Übereinstimmung des Kontostands und Dublettenfreiheit nach mehrfachem Abruf.
4. **Prüfung der Privatsphäre:** In einem Haushalt mit getrennten Budgets und zwei Personen wird mit einem privaten Konto geprüft, dass die zweite Person auf keinem Weg Händler, Verwendungszweck oder Kategorie sieht (FA-007, NFA-011), auch nicht als Administrator. Dazu gehört auch, dass ein privater Umsatz bei ihr weder den Stand einer Kategorie im Monatsplan noch einen Hinweis auf Überschreitung ändert (FA-019, FA-021).
5. **Nichtfunktionale Prüfung:** Die messbaren Kriterien NFA-001 bis NFA-025 werden nach den dort genannten Prüfverfahren nachgewiesen; die Ergebnisse werden im Abnahmeprotokoll festgehalten.
6. **Abnahmeerklärung:** Der Kunde bestätigt die Abnahme schriftlich oder benennt Mängel. Mängel an Muss-Anforderungen verhindern die Abnahme; Mängel an Soll-Anforderungen werden mit Frist zur Behebung im Protokoll festgehalten.

## Änderungshistorie

| Revision | Anlass | Änderung |
|---|---|---|
| 1 | Erstellung nach Angaben des Kunden und Bestandsaufnahme | Erste Fassung des Lastenhefts |
| 2 | Review: Widerspruch zwischen privaten Konten und Haushaltsgrenzen | Festgelegt, wie private Umsätze in die Haushaltsgrenzen eingehen: Stand und Hinweis gelten je Person, private Umsätze anderer zählen in keiner Kategorie (FA-019, FA-021, AF-6). Datenobjekt „Hinweis auf Überschreitung“ auf Hinweise je Person umgestellt. Z6, NFA-011 und Abnahme ergänzt. Annahme A-25 und offener Punkt OP-11 aufgenommen |
