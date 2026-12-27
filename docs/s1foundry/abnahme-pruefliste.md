# Prüfliste für die Abnahme: Bankverbindung (Sparkassen-Integration)

Diese Liste ist für Sie als Kunden. Sie nennt jeden Schritt, der sich nur von Hand prüfen lässt: ein echtes Konto, echte Personen, ein zweites Gerät und das menschliche Auge. Alles andere (Anforderungen FA-001 bis FA-025 gegen den nachgebauten Dienst, Rechte, Sichtbarkeit, Geheimnisse, Übersetzungen) prüfen die automatischen Tests des Projekts (`npm run check:bank`, vor der Lieferung `npm run test-parallel`).

Die Spalten „Ergebnis“, „Datum“ und „Geprüft von“ sind leer. Tragen Sie dort ein, was Sie selbst festgestellt haben. Die Spalte „Erwartung“ sagt, wann ein Schritt bestanden ist. Mängel an Muss-Anforderungen verhindern die Abnahme, Mängel an Soll-Anforderungen werden mit Frist im Protokoll festgehalten (Lastenheft, Abnahmeverfahren).

Anleitung für die Schritte: [docs/bankverbindung.md](../bankverbindung.md). Betrieb: [docs/installation.md](../installation.md#bank-connection-sparkasse-via-enable-banking-optional).

## 0. Voraussetzungen

| Nr. | Schritt | Erwartung | Ergebnis | Datum | Geprüft von |
|---|---|---|---|---|---|
| 0.1 | Testinstallation von Yuvomi mit dieser Änderung aufsetzen, mit einer von außen über HTTPS erreichbaren Adresse für die Browser der Testpersonen, `BASE_URL` auf diese Adresse gesetzt | Yuvomi startet; Einstellungen → Haushalt zeigt den Bereich „Bankverbindung“ ohne hinterlegten Zugang; im Budget gibt es kein „Bankkonto verbinden“; sonst keine sichtbare Änderung gegenüber vorher (NFA-020) | | | |
| 0.2 | Vom Server aus `https://api.enablebanking.com` im Browser oder mit `curl` aufrufen | Es kommt eine Antwort des Dienstes (auch eine Fehlermeldung zeigt, dass die Verbindung steht); keine Zertifikatswarnung (NFA-014) | | | |
| 0.3 | Beim Dienst Enable Banking anmelden, eine Anwendung anlegen, die Rücksprungadresse `<BASE_URL>/api/v1/budget/bank/callback` eintragen, Anwendungs-ID und privaten Schlüssel sichern | Sie haben Anwendungs-ID und Schlüsseldatei (PEM); die Rücksprungadresse ist beim Dienst genau so eingetragen (AF-1 Schritt 1) | | | |
| 0.4 | Beim Dienst die echten Konten der beteiligten Personen für die Anwendung freischalten (jede Person ihr eigenes Konto) | Jedes Konto, das Sie später verbinden wollen, ist beim Dienst für die Anwendung freigeschaltet (R-02) | | | |
| 0.5 | Zwei Personen mit Schreibrecht im Budget, eine davon Administrator, in Yuvomi anlegen; Budget auf „getrennte Budgets“ stellen | Beide können sich anmelden und das Budget öffnen | | | |

## 1. Echtes Sparkassen-Konto (AF-1 bis AF-9)

Nehmen Sie ein Konto, dessen Umsätze Sie im Online-Banking der Sparkasse vergleichen können.

| Nr. | Schritt | Erwartung | Ergebnis | Datum | Geprüft von |
|---|---|---|---|---|---|
| 1.1 | AF-1: Als Administrator unter Einstellungen → Haushalt → Bankverbindung Anwendungs-ID und privaten Schlüssel eintragen und „Prüfen und speichern“ wählen | Meldung „Zugang geprüft und gespeichert“; das Schlüsselfeld ist leer und zeigt den Schlüssel nie wieder; „Hinterlegt von … seit …“ erscheint; die angezeigte Rücksprungadresse stimmt mit der beim Dienst eingetragenen überein | | | |
| 1.2 | AF-1: Mit falscher Anwendungs-ID und mit falschem Schlüssel speichern (danach den richtigen Zugang wieder eintragen) | Verständlicher Fehler am betroffenen Feld; es wird nichts gespeichert | | | |
| 1.3 | AF-2: Als Mitglied im Budget, Tab „Konten“, „Bankkonto verbinden“ wählen, die eigene Sparkasse suchen und wählen, „Weiter zur Sparkasse“ | Drei Schritte sind sichtbar; Sie werden zum Dienst und zur Sparkasse geleitet; Yuvomi fragt an keiner Stelle nach Anmeldename, PIN oder TAN (NFA-010) | | | |
| 1.4 | AF-2: Bei der Sparkasse anmelden und die Freigabe bestätigen (meist in der Sparkassen-App) | Rückkehr zu Yuvomi; die freigegebenen Konten erscheinen mit Name und nur den letzten vier Stellen der IBAN; nicht wählbare Konten (kein Girokonto, nicht Euro, ohne IBAN) tragen einen Grund | | | |
| 1.5 | AF-2: Ein Konto als neues Budget-Konto, geteilt, übernehmen | Zusammenfassung mit Zeitraum, Zahl neuer Buchungen, abgeglichener und nicht zugeordneter Buchungen; das Konto steht in der Kontenliste als „Bank verbunden“ | | | |
| 1.6 | Umsätze mit dem Online-Banking der Sparkasse vergleichen (gleicher Zeitraum) | Jeder gebuchte Umsatz steht in Yuvomi, mit richtigem Betrag, Vorzeichen und Buchungsdatum; vorgemerkte (nicht gebuchte) Umsätze fehlen | | | |
| 1.7 | Kontostand vergleichen; bei einer Abweichung „Kontostand angleichen“ wählen | Yuvomi zeigt die Differenz zum Saldo der Bank und danach denselben Kontostand wie das Online-Banking; keine Buchung wurde dadurch verändert | | | |
| 1.8 | AF-3: „Umsätze abrufen“ dreimal hintereinander wählen | Der zweite und dritte Abruf legen keine Buchung doppelt an; die Zusammenfassung nennt keine neuen Umsätze; Zeitpunkt des Abrufs wird angezeigt | | | |
| 1.9 | AF-3: Nach einer neuen Zahlung bei der Sparkasse (oder einer neu gebuchten) erneut abrufen | Genau die neue Buchung kommt hinzu | | | |
| 1.10 | AF-9: Vor einem Abruf eine Ausgabe von Hand eintragen, die zu einem noch nicht abgerufenen Umsatz passt (gleicher Betrag, höchstens fünf Tage Abstand), dann abrufen | Keine zweite Buchung; die eigene Buchung trägt „Mit Bankumsatz abgeglichen“ und behält Kategorie, Titel und Notiz | | | |
| 1.11 | AF-9: Bei dieser Buchung „Abgleich aufheben“ wählen | Die Buchung hat ihren früheren Zustand; der Bankumsatz ist eine eigene Buchung | | | |
| 1.12 | AF-4: Eine Regel anlegen (Suchbegriff eines Händlers, Kategorie), die Frage nach den nicht zugeordneten Buchungen mit „Jetzt zuordnen“ bestätigen; danach über „Regel aus dieser Buchung anlegen“ eine zweite Regel; Reihenfolge ändern | Passende Buchungen wechseln die Kategorie; die Zahl in der Frage stimmt; bei zwei passenden Regeln gewinnt die erste in der Liste; von Hand gesetzte Kategorien bleiben unberührt | | | |
| 1.13 | AF-5: Statistik öffnen, nach Woche, Monat und Jahr sowie „Aufschlüsseln nach Händler“ ansehen, einen Händler wählen | Ausgaben je Händler mit Summe und Zahl der Buchungen; die Buchungen dahinter stimmen mit der Liste überein; die Summe stimmt mit dem Online-Banking für den Zeitraum | | | |
| 1.14 | AF-6: Im Monatsplan eine Haushaltsgrenze für eine Kategorie setzen, unter „Meine Grenzen“ eine persönliche; per Abruf überschreiten | Hinweis nennt die Grenze und um wie viel sie überschritten ist; der Hinweis lässt sich ausblenden | | | |
| 1.15 | AF-7: Ablaufdatum der Freigabe am Konto ablesen; „Freigabe erneuern“ wählen und bei der Sparkasse bestätigen | Das neue Ablaufdatum wird angezeigt; Buchungen, Budget-Konto und Sichtbarkeit bleiben; der nächste Abruf setzt beim letzten an und legt nichts doppelt an. Der Hinweis „läuft bald ab“ erscheint, sobald weniger als sieben Tage bleiben (falls nicht abwartbar: nur Ablaufdatum prüfen und vermerken) | | | |
| 1.16 | AF-7: Bei der Erneuerung ein Konto bewusst nicht wieder freigeben (nur bei zwei verbundenen Konten) | Das Konto zeigt „Nicht freigegeben“, behält seine Buchungen und ruft nichts mehr ab; erneutes Erneuern mit Auswahl stellt es wieder her | | | |
| 1.17 | AF-8: „Verbindung trennen“ wählen und bestätigen | Der Dialog nennt, dass Buchungen bleiben; danach ist das Konto ein gewöhnliches Budget-Konto mit allen Buchungen; „Umsätze abrufen“ ruft es nicht mehr ab; ein Löschen des verbundenen Kontos vor dem Trennen wird mit Hinweis abgelehnt | | | |
| 1.18 | Nach dem Trennen in der Sparkassen-App oder im Online-Banking nachsehen, ob die Freigabe noch aktiv ist | Beim Trennen des letzten Kontos einer Freigabe ist sie widerrufen (soweit die Sparkasse die Ansicht bietet) | | | |
| 1.19 | Dasselbe Konto erneut mit dem bestehenden Budget-Konto verbinden und abrufen | Keine Buchung wird doppelt angelegt (Register bleibt erhalten) | | | |
| 1.20 | NFA-021: Netzwerkverbindung des Servers zum Dienst unterbrechen (Firewall oder Netzkabel) und „Umsätze abrufen“ wählen | Verständliche Meldung „Datendienst nicht erreichbar“; Budget, Statistik und alle anderen Bereiche bleiben nutzbar | | | |

## 2. Privatsphäre mit zwei Personen (FA-007, FA-019, FA-021, NFA-011)

Haushalt mit getrennten Budgets, Person A (verbindet ein Konto als „privat“) und Person B, die zweite Person auch einmal als Administrator.

| Nr. | Schritt | Erwartung | Ergebnis | Datum | Geprüft von |
|---|---|---|---|---|---|
| 2.1 | Person A verbindet ein Konto als „privat“ und ruft ab | Bei Person A erscheinen alle Details | | | |
| 2.2 | Person B öffnet Buchungsliste, Suche, Statistik (nach Kategorie und nach Händler), CSV-Export, Kontenübersicht und Monatsplan | B sieht nur Datum, Betrag und Konto; nie Händler, Verwendungszweck oder Kategorie; die Summen enthalten die Umsätze, in der Statistik als neutraler Sammelposten | | | |
| 2.3 | Dasselbe als Administrator | Kein Administrator-Vorrecht: gleiches Bild wie 2.2 | | | |
| 2.4 | Ein privater Umsatz von A überschreitet eine Haushaltsgrenze | Hinweis erscheint bei A; bei B ändert sich weder der Stand der Kategorie im Monatsplan noch der Hinweis | | | |
| 2.5 | A stellt das Konto auf „geteilt“ und zurück auf „privat“ | Bei B erscheinen die Details nur, solange geteilt ist; nach „privat“ verschwinden sie wieder, auch bei Buchungen von B, die mit Bankumsätzen von A abgeglichen waren | | | |
| 2.6 | B versucht, Konto von A abzurufen, zu erneuern, zu trennen (zum Beispiel über die Adresse im Browser) | Abgelehnt: Das kann nur die Person, die das Konto verbunden hat | | | |

## 3. Einfaches Verbinden mit drei Testpersonen (NFA-005)

Anforderung: Eine Person, die Yuvomi kennt, verbindet ohne Anleitung ein Sparkassen-Konto in höchstens fünf Minuten, ohne die Zeit bei der Sparkasse gemessen. Bestanden, wenn mindestens zwei von drei Personen innerhalb der Zeit erfolgreich sind.

Vorbereitung: Haushaltszugang ist hinterlegt (1.1), das Konto jeder Testperson ist beim Dienst freigeschaltet (0.4). Die Testpersonen kennen Yuvomi, bekommen aber keine Anleitung und keine Hilfe. Zeit mit der Uhr messen: anhalten, wenn die Person zur Sparkasse geleitet wird, und weiterlaufen lassen, wenn sie zu Yuvomi zurückkehrt.

| Nr. | Testperson | Aufgabe | Erwartung | Zeit ohne Sparkasse (mm:ss) | Erfolgreich (ja/nein) | Auffälligkeiten |
|---|---|---|---|---|---|---|
| 3.1 | Person 1 | Ein Sparkassen-Konto verbinden, ein neues Budget-Konto, geteilt | Konto verbunden und erste Umsätze übernommen, höchstens 5 Minuten, ohne Hilfe | | | |
| 3.2 | Person 2 | wie 3.1 | wie 3.1 | | | |
| 3.3 | Person 3 | wie 3.1 | wie 3.1 | | | |
| 3.4 | Gesamt | Mindestens zwei von drei erfolgreich | NFA-005 erfüllt | | | |

## 4. Sichtprüfung hell und dunkel (NFA-001, NFA-003)

Jede Ansicht in hellem und dunklem Modus und einmal in schmaler Breite (320 px bis Smartphone) ansehen und mit einer bestehenden Budget-Ansicht vergleichen.

| Nr. | Ansicht | Erwartung | Hell | Dunkel | Schmal (≥ 320 px) | Datum / Geprüft von |
|---|---|---|---|---|---|---|
| 4.1 | Einstellungen → Haushalt → Bankverbindung (nicht eingerichtet, hinterlegt, Neu eintragen, Entfernen-Dialog) | Gleiche Karten, Abstände, Schriften und Knöpfe wie die anderen Einstellungen; Text gut lesbar; kein waagerechtes Scrollen | | | | |
| 4.2 | Dialog „Bankkonto verbinden“ (drei Schritte, Fehlerzustände, Rückkehr) | Gestaltung wie andere Dialoge im Budget; Fehlermeldungen lesbar und mit nächstem Schritt | | | | |
| 4.3 | Kontenliste mit verbundenen Konten (aktiv, läuft bald ab, abgelaufen, widerrufen, nicht freigegeben, privat, geteilt) und Dialog „Verbindung trennen“ | Zustände unterscheiden sich nicht nur durch die Farbe; Knöpfe erreichbar | | | | |
| 4.4 | Abruf-Dialog (läuft, fertig, mit Fehler) und Zusammenfassung | Fortschritt und Ergebnis klar; Dialog schließbar | | | | |
| 4.5 | Buchungsliste mit Kennzeichen („Von der Bank übernommen“, „Mit Bankumsatz abgeglichen“, Sammelposten „Privat“, „Nicht zugeordnet“, „Ohne Händler“) und Filter nach Herkunft und Händler | Kennzeichen lesbar, Zeilen brechen sauber um | | | | |
| 4.6 | Regelverwaltung und Dialog „Neue Regel“ | Wie andere Verwaltungsdialoge; ungültige Regel erkennbar | | | | |
| 4.7 | Statistik nach Kategorie und nach Händler, mit Auswahl und Buchungen dahinter | Diagramm und Liste lesbar; Farben und Kontraste in beiden Modi | | | | |
| 4.8 | Plan mit „Meine Grenzen“ und Hinweisen zu Grenzen und Freigaben | Wie der übrige Monatsplan; Hinweise lesbar und ausblendbar | | | | |

## 5. Tastatur und Bildschirmleser (NFA-002)

Mit Tastatur allein (ohne Maus) und mit einem Bildschirmleser (VoiceOver auf macOS oder iOS, oder NVDA unter Windows) die Abläufe AF-2 bis AF-8 durchgehen.

| Nr. | Ablauf | Erwartung | Tastatur | Bildschirmleser | Datum / Geprüft von |
|---|---|---|---|---|---|
| 5.1 | AF-2: Verbinden, alle drei Schritte | Jeder Schritt wird angesagt („Schritt 1 von 3 …“); Suchfeld, Liste der Sparkassen, Kontenauswahl, Ziel-Konto und Sichtbarkeit sind beschriftet und bedienbar; Fokus bleibt im Dialog und geht beim Schließen zum auslösenden Knopf zurück | | | |
| 5.2 | AF-2: Fehlermeldungen (zum Beispiel nach Abbruch bei der Sparkasse) | Meldung wird vorgelesen, ohne dass man danach suchen muss | | | |
| 5.3 | AF-3: Abruf starten, Fortschritt und Ergebnis | Fortschritt und Ergebnis werden angesagt | | | |
| 5.4 | AF-4: Regelverwaltung: anlegen, bearbeiten, löschen, Reihenfolge ändern | Alles ohne Maus möglich; Reihenfolge ändern ist per Tastatur über den Griff der Regel möglich und wird mit Position angesagt; Schaltflächen nennen die Regel („Regel bearbeiten: …“) | | | |
| 5.5 | AF-5: Statistik nach Händler, Auswahl und Buchungen | Umschalter, Liste und Auswahl bedienbar; Werte werden vorgelesen, nicht nur im Diagramm gezeigt | | | |
| 5.6 | AF-6: „Meine Grenzen“ und Hinweise | Betrag eingeben, speichern, löschen und Hinweis ausblenden per Tastatur | | | |
| 5.7 | AF-7: Freigabe erneuern, AF-8: Verbindung trennen | Zustand der Verbindung (aktiv, läuft bald ab, …) wird als Text vorgelesen; Bestätigungsdialog nennt Name und Folgen | | | |
| 5.8 | Einstellungen → Bankverbindung | Felder beschriftet; „Kopieren“ der Rücksprungadresse bedienbar | | | |

## 6. Wiederherstellung auf einem anderen Gerät (NFA-022)

| Nr. | Schritt | Erwartung | Ergebnis | Datum | Geprüft von |
|---|---|---|---|---|---|
| 6.1 | In der Testinstallation mit verbundenem Konto, Regeln und persönlichen Grenzen eine Sicherung erstellen (Einstellungen → Haushalt → Sicherung) und die Zahl der Buchungen, Regeln und Grenzen notieren | Sicherung liegt vor | | | |
| 6.2 | Auf einem anderen Gerät eine frische Yuvomi-Installation aufsetzen, ohne den Ordner `.secrets` der ersten, und die Sicherung einspielen | Wiederherstellung läuft durch | | | |
| 6.3 | Buchungen, Regeln und persönliche Grenzen prüfen | Alles vollständig und gleich zur Notiz aus 6.1 | | | |
| 6.4 | Einstellungen → Haushalt → Bankverbindung öffnen | Yuvomi zeigt, dass der Zugang neu einzutragen ist („Neu eintragen“); der alte Zugang ist nicht lesbar | | | |
| 6.5 | Zugang neu eintragen; als Mitglied das Konto öffnen | Yuvomi zeigt „Freigabe erneuern“ statt eines Abrufs; nach dem Erneuern funktioniert der Abruf und legt nichts doppelt an | | | |
| 6.6 | Zweite Wiederherstellung, diesmal mit dem kopierten Schlüssel `BANK_SECRETS_KEY` (oder dem `.secrets`-Ordner) | Zugang und Freigaben funktionieren weiter, soweit die Freigabe noch gilt | | | |
| 6.7 | In der Sicherungsdatei nach der Anwendungs-ID und nach dem privaten Schlüssel suchen | Beides ist nicht im Klartext enthalten (NFA-009) | | | |

## 7. Durchsicht der Protokolle (NFA-017)

Nach den Schritten 1 und 2 mit echtem Konto die Protokolle des Servers (zum Beispiel `docker logs <Container>` oder die Protokolldatei der Installation) von der Installation bis jetzt durchsehen und nach den folgenden Begriffen suchen.

| Nr. | Suche | Erwartung | Ergebnis | Datum | Geprüft von |
|---|---|---|---|---|---|
| 7.1 | Namen von Händlern und Gegenparteien aus den abgerufenen Umsätzen (mindestens fünf Beispiele) | Keine Fundstelle | | | |
| 7.2 | Beträge und Verwendungszwecke aus den abgerufenen Umsätzen (mindestens fünf Beispiele) | Keine Fundstelle | | | |
| 7.3 | Die vollständige IBAN und die ersten Stellen der IBAN | Keine Fundstelle | | | |
| 7.4 | Den privaten Schlüssel (Zeilen mit `BEGIN PRIVATE KEY`), die Anwendungs-ID und Zeichenketten aus dem Anmelde-Token (`eyJ`) | Keine Fundstelle | | | |
| 7.5 | Zeilen zur Bankverbindung allgemein (`bank`) | Nur Kennungen, Anzahlen, Dauer, Fehlergrund und HTTP-Status | | | |
| 7.6 | Bei einem Fehler (zum Beispiel 1.20) die Zeile dazu | Nennt Grund und Status, keine Inhalte | | | |

## 8. Weitere Browser (Zielumgebung)

| Nr. | Schritt | Erwartung | Ergebnis | Datum | Geprüft von |
|---|---|---|---|---|---|
| 8.1 | Verbinden, Abrufen, Regel anlegen und Trennen in Firefox | Alles wie in Schritt 1; der Rücksprung von der Sparkasse landet wieder in Yuvomi | | | |
| 8.2 | Dasselbe in Safari auf macOS | wie 8.1 | | | |
| 8.3 | Dasselbe in Safari auf iPhone oder iPad (Rücksprung aus der Sparkassen-App) | wie 8.1; Sie sind nach der Rückkehr noch angemeldet, und die Auswahl der Konten erscheint | | | |

## 9. Abnahmeerklärung

| Feld | Eintrag |
|---|---|
| Schritte 0 bis 8 durchgesehen am | |
| Offene Mängel an Muss-Anforderungen | |
| Offene Mängel an Soll-Anforderungen mit Frist | |
| Abnahme erklärt von, Datum | |
