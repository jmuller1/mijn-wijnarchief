# Mijn wijnarchief — versie 1.1

Persoonlijk wijnarchief als PWA; geen accounts, backend, tracking of externe libraries.

## Publiceren op GitHub Pages
1. Maak een nieuwe openbare GitHub-repository bijvoorbeeld `wijnarchief` (gebruik niet de bestaande klantenkaartrepository).
2. Pak het ZIP-bestand uit en upload alle bestanden naar de hoofdmap van de repository, inclusief de twee PNG-iconen en .nojekyll.
3. Kies **Settings → Pages → Source: Deploy from a branch → main → /(root) → Save**.
4. Open de URL bij **Visit site** op Android in Brave of Chrome. Kies **App installeren** of **Toevoegen aan startscherm** in het browsermenu.
5. Wacht tot onderaan “Offline beschikbaar” staat en test de app in vliegtuigmodus.

## Gebruik
- Voeg een wijn toe, maak een foto met de camera of kies een bestaande afbeelding. Alleen de naam is verplicht.
- De app verkleint foto's lokaal tot maximaal 1200 pixels aan de langste zijde, WebP met kwaliteit 85%, of JPEG als WebP niet beschikbaar is.
- Wissel tussen raster en lijst; tik op een wijn om de details te bekijken en op de foto om deze te vergroten.
- Filter op type, favorieten of opnieuw kopen. Zoek op naam, druif, land, regio of notities.
- Persoonlijke gegevens staan in IndexedDB op het apparaat, niet op GitHub. Er is geen synchronisatie.
- Instellingen toont gebruikte fotoruimte, laatste export en status van persistente opslag.

## Voorraad (v1.1)
Vul per wijn optioneel het aantal flessen in of gebruik de + en − knoppen op het overzicht of in de detailweergave. Bij bestaande wijnen is de voorraad onbekend tot je deze invult; onbekende aantallen worden niet bij het totaal geteld. Een plus bij onbekend start op één fles. Bij nul blijft de wijn in het archief; het filter Op voorraad toont alleen wijnen met minimaal één fles. De kop toont het aantal bekende flessen, het aantal verschillende wijnen op voorraad en het aantal met onbekende voorraad. De voorraad wordt ook geëxporteerd en geïmporteerd in de ZIP-back-up.

## Updaten van v1.0
Maak eerst een back-up. Upload de nieuwe bestanden naar dezelfde repository en hetzelfde pad. Sluit en heropen de PWA met internet (eventueel nogmaals nadat de service worker is vernieuwd). De database blijft dezelfde; verwijder geen browser-/websitegegevens. Controleer in Instellingen of versie 1.1 wordt getoond.

## Back-up
**Instellingen → Back-up exporteren** levert een ZIP met wijnen.json en fotos/ met de opgeslagen (verkleinde) afbeeldingen. Bewaar dit bestand veilig, bijvoorbeeld op je Synology. De datum in de app is de datum waarop de export is klaargezet, niet een bevestiging dat je het bestand ook buiten de telefoon hebt opgeslagen.
**Back-up importeren** controleert de ZIP, CRC's, metadata en foto's voordat ze in één transactie worden toegevoegd. Bestaande wijn-ID's blijven ongewijzigd; op een nieuw apparaat worden alle wijnen hersteld. De import ondersteunt ZIP-bestanden met opgeslagen of deflate-gecomprimeerde bestanden, zonder wachtwoord, tot 600 MB; verdeel zeer grote archieven in kleinere archieven voordat je deze limiet bereikt.
De app herinnert aan back-ups nadat je iets hebt gewijzigd of na 30 dagen. Maak een export vóór het wissen van browsergegevens of veranderen van browser/toestel/websiteadres. Persistente opslag wordt aangevraagd, maar kan worden geweigerd. Wijngegevens zijn niet afzonderlijk versleuteld; gebruik schermvergrendeling en houd je ZIP privé.

## Ontwikkelen
Alle bestanden zijn statisch; geen npm-installatie nodig. Lokaal: `python -m http.server 8000` en open http://localhost:8000. Voor installatie via GitHub Pages is HTTPS beschikbaar. Bij een wijziging verhoog je de cacheversie in sw.js zodat alle nieuwe bestanden offline beschikbaar komen.
