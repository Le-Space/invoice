// The app's words. The printed invoice's words are the core's
// (@le-space/invoice/i18n/de.json, `invoice.*`); `invoice.app` here adds
// what only the screens say.
export default {
	app: {
		name: 'Rechnungen',
		tagline: 'Rechnungen in Euro und Krypto, verschlüsselt auf deinem Gerät',
		nav: { invoices: 'Rechnungen', connections: 'Verbindungen', settings: 'Einstellungen' },
		lock: 'Sperren'
	},
	footer: {
		madeWith: 'Gebaut mit',
		build: 'Stand',
		releaseExact: 'Veröffentlichte Version – die Notizen stehen im Release auf GitHub.',
		releaseAfter: '{count} Änderungen nach der Version {release}, noch nicht veröffentlicht.',
		source: 'Quellcode',
		privacyPolicy: 'Datenschutzerklärung',
		imprint: 'Impressum'
	},
	/** The app switch in the header (apps/). */
	apps: {
		button: 'Apps',
		heading: 'Apps',
		close: 'Schließen',
		back: 'Zurück',
		asking: 'Anfragen: {count}',
		sections: { asks: 'Möchte sich verbinden', paired: 'Bei dir', possible: 'Passt dazu' },
		words: {
			here: 'verbunden',
			away: 'nicht erreichbar',
			looking: 'wird gesucht …',
			unknown: 'gekoppelt',
			possible: 'nicht verbunden',
			asks: 'fragt an',
			ended: 'dort getrennt'
		},
		network: {
			off: 'Diese App ist nicht im Netz. Sie geht erst hinein, wenn du eine andere verbindest. Relays sehen dann deine IP-Adresse, aber keine Inhalte.',
			starting: 'Verbindung wird aufgebaut …',
			failed: 'Die Verbindung ins Netz hat nicht geklappt.',
			retry: 'Erneut versuchen'
		},
		since: 'Von dir gekoppelt am {when}',
		unconfirmed: 'Nennt sich so, noch nicht bestätigt',
		mayTitle: '{name} darf',
		asks: {
			intro: '{name} möchte sich verbinden und darf dann:',
			code: 'Sechs Ziffern, die die andere App zeigt',
			approve: 'Erlauben',
			decline: 'Ablehnen'
		},
		answer: {
			approved: 'Erlaubt. Die andere App holt sich die Kopplung jetzt ab.',
			wrong: 'Das sind andere Ziffern. Vergleich sie noch einmal.',
			gone: 'Diese Anfrage gilt nicht mehr. Lass die andere App neu fragen.'
		},
		connect: 'Verbinden',
		again: 'Neu verbinden',
		disconnect: 'Trennen',
		open: '{name} öffnen',
		said: { asks: '{name} möchte sich verbinden.', here: '{name} ist wieder da.' },
		contacts: {
			name: 'Kontakte',
			use: 'Kunden suchen statt abtippen',
			canTitle: 'Rechnungen darf dort',
			couldTitle: 'Verbunden darf Rechnungen dort',
			more: 'Diese Verbindung erlaubt noch nicht alles, was Rechnungen anbietet. Neu verbinden ergänzt es.',
			ended: 'Hat die Verbindung getrennt'
		},
		belege: {
			use: 'Zahlungen melden, Eigenbelege anfordern',
			couldTitle: 'Verbunden darf Belege hier'
		},
		scopes: {
			eigenbeleg: 'Eigenbelege anfordern',
			draft: 'Rechnungsentwürfe vorschlagen',
			read: 'die selbst angeforderten Dokumente lesen',
			issuedRead: 'ausgestellte Rechnungen lesen',
			paymentRecord: 'melden, was bezahlt ist'
		}
	},
	/** Verbindungen → KI auf diesem Rechner (agent/). */
	agent: {
		heading: 'KI auf diesem Rechner',
		intro:
			'Eine KI, die auf diesem Rechner arbeitet – zum Beispiel Claude Code –, kann dir Rechnungsentwürfe vorschlagen. Die Verbindung bleibt auf diesem Rechner, ohne Relay und ohne Internet. Ausgestellt wird ein Entwurf nur, wenn du ihn hier ausstellst.',
		howTo:
			'Sag der KI, dass du eine Rechnung schreiben willst. Sobald sie bereit ist, meldet sie sich und zeigt dir eine Zeile. Füg die Zeile hier ein.',
		again: 'Sobald die KI sagt, dass sie bereit ist, klick auf „Verbinden“.',
		line: 'Zeile der KI',
		connect: 'Verbinden',
		connecting: 'Verbinde …',
		otherLine: 'Neue Zeile einfügen',
		disconnect: 'Trennen',
		connectedHint:
			'Die KI kann jetzt Entwürfe vorschlagen und nach deren Stand fragen. Du findest sie unter „Rechnungen“.',
		status: {
			off: 'Nicht verbunden',
			connecting: 'Verbinde …',
			connected: 'Verbunden'
		},
		problem: {
			notALine: 'Das ist keine Zeile der KI. Eine beginnt mit „invoice-agent:“.',
			away: 'Die KI ist nicht erreichbar. Frag sie, ob sie bereit ist, und versuch es dann noch einmal. Fragt der Browser, ob diese Seite auf Geräte im lokalen Netzwerk zugreifen darf, erlaube es: So kommt sie zur KI.',
			line: 'Die KI nimmt diese Zeile nicht an. Jede Zeile gilt nur einmal – lass dir eine neue geben.',
			stranger:
				'Die KI kennt diese App nicht mehr. Lass dir von ihr eine Zeile geben und füg sie hier ein.',
			other: 'Die Verbindung zur KI hat nicht geklappt. Versuch es noch einmal.'
		}
	},
	ucep: {
		manifest: {
			name: 'Rechnungen',
			description:
				'Erstellt Eigenbelege für gekoppelte Apps, nimmt Vorschläge für Rechnungsentwürfe an, zeigt ihnen ausgestellte Rechnungen und nimmt Zahlungsmeldungen an.'
		},
		scopes: {
			eigenbeleg: 'Eigenbelege in deinem Namen erstellen.',
			draft:
				'Rechnungsentwürfe vorschlagen. Ausgestellt wird ein Entwurf nur, wenn du ihn hier ausstellst.',
			read: 'Dokumente lesen, die diese App angefordert hat, samt PDF.',
			issuedRead:
				'Deine ausgestellten Rechnungen lesen – Nummer, Kundenname, Beträge, Daten – samt PDF und XRechnung, um sie mit Zahlungen abzugleichen.',
			paymentRecord: 'Melden, dass eine ausgestellte Rechnung bezahlt wurde, und wann.'
		},
		pairing: {
			heading: 'Verbindungen',
			intro:
				'Andere Apps – zum Beispiel Belege – können diese App bitten, Eigenbelege zu erstellen, oder deine ausgestellten Rechnungen lesen und melden, welche bezahlt sind. Dafür werden sie einmal gekoppelt: per Einladung oder mit einem sechsstelligen Code. Die Verbindung läuft über ein Relay und ist Ende zu Ende verschlüsselt; deine Rechnungen bleiben auf diesem Gerät.',
			thisApp: 'Diese App',
			online: 'Erreichbar',
			offline: 'Nicht erreichbar',
			peerId: 'Peer-ID',
			copy: 'Kopieren',
			copied: 'Kopiert',
			start: 'Verbindung aufbauen',
			offHint:
				'Erst wenn du hier klickst, geht die App ins Netz; danach nur, solange eine App gekoppelt oder ein Adressbuch verbunden ist. Was dabei wer sieht, steht unten unter „Datenschutz und Sicherheit“.',
			starting: 'Verbindung wird aufgebaut …',
			failed: 'Die Verbindung konnte nicht aufgebaut werden:',
			slow: 'Die Relays haben nicht rechtzeitig geantwortet.',
			retry: 'Noch einmal versuchen',
			invitationHeading: 'Einladung',
			invitationHint:
				'Zeig den QR-Code oder gib den Link weiter. Wer ihn nutzt, erscheint unten unter den Anfragen: Die andere App zeigt sechs Ziffern, du tippst sie hier ein und stimmst zu – erst dann ist sie gekoppelt, mit den Rechten, die du hier anbietest. Der Link gilt zehn Minuten und nur für eine Kopplung.',
			invite: 'Einladung erstellen',
			qr: 'QR-Code der Einladung',
			expires: 'Gültig bis {when}',
			inBandHeading: 'Kopplung per Code',
			inBandHint:
				'Erlaube für zwei Minuten, dass eine App um eine Kopplung bittet. Sie zeigt dann sechs Ziffern; tipp sie hier ein, wenn es dieselben sind.',
			openWindow: 'Kopplung für 2 Minuten erlauben',
			windowOpen: 'Kopplung ist erlaubt …',
			unnamed: 'Ohne Namen',
			typeCode: 'Code, den die andere App zeigt',
			approve: 'Zustimmen',
			deny: 'Ablehnen',
			codeWrong: 'Der Code stimmt nicht mit dem der anderen App überein.',
			privacy: {
				heading: 'Datenschutz und Sicherheit',
				points: [
					'**KI auf diesem Rechner:** Die App ruft das Programm der KI direkt auf diesem Rechner auf (127.0.0.1), nur wenn du auf „Verbinden“ klickst, und ohne Aleph, Relay und Internet. Die KI bekommt keine Rechnungen zu lesen, nur den Stand der Entwürfe, die sie selbst vorgeschlagen hat. Was du ihr im Gespräch erzählst, sieht der Anbieter der KI.',
					'**Auf diesem Gerät:** Rechnungen, Kunden, Eigenbelege und Kopplungen sind verschlüsselt gespeichert (AES-GCM), mit einem Schlüssel, der bei jedem Entsperren aus deinem Passkey abgeleitet und nie gespeichert wird. Ohne den Passkey kann sie niemand lesen – auch wir nicht.',
					'**Wann die App ins Netz geht:** nur nach „Verbindung aufbauen“, und danach nur, solange eine App gekoppelt oder ein Adressbuch verbunden ist. Deine Rechnungen werden dabei nie übertragen; die Datenbanken bleiben auf diesem Gerät – außer du sicherst sie unter Einstellungen → Sicherung: Dann geht eine versiegelte Datei zu Aleph Cloud.',
					'**Welches Relay:** Die App fragt Aleph (api.aleph.im, sonst api2 oder api3) nach den aktuellen Adressen der Le-Space-Relays und nimmt nur Einträge an, die eines der beiden Le-Space-Konten unterschrieben hat und für die das Relay selbst bürgt. Die gefundenen Einträge merkt sich dieser Browser einen Tag lang, für den Fall, dass Aleph beim nächsten Mal nicht antwortet. Aleph sieht dabei die IP-Adresse dieses Geräts.',
					'**Was das Relay sieht:** die IP-Adresse dieses Geräts und der gekoppelten App, beider Peer-IDs, wann sie verbunden sind und wie viele Bytes fließen. Nicht den Inhalt: Jede Verbindung ist Ende zu Ende verschlüsselt (Noise), und das Relay kann sich nicht als diese App ausgeben.',
					'**Direkte Verbindung:** Damit das PDF direkt fließt, handeln die beiden Geräte WebRTC aus und fragen dafür öffentliche STUN-Server (Google, Twilio, Cloudflare, Mozilla) nach ihrer öffentlichen Adresse. Diese Server sehen die IP-Adresse, keine Inhalte.',
					'**Was eine gekoppelte App bekommt:** nur, was ihre Rechte erlauben – Eigenbelege erstellen und die eigenen wieder lesen; mit „invoice:issued:read“ deine ausgestellten Rechnungen (Nummer, Kundenname, Beträge, Daten, PDF, bei einer XRechnung oder einem ZUGFeRD-PDF auch die XML-Daten mit E-Mail-Adresse und Käuferreferenz des Kunden), mit „invoice:payment:record“ Zahlungen dazu melden. Nie Entwürfe, deine Kundenliste oder die Eigenbelege anderer Apps. „Entkoppeln“ widerruft das sofort.',
					'**Deine Peer-ID** kommt aus deinem Passkey und bleibt gleich, damit gekoppelte Apps dich wiederfinden. Wer sie kennt, kann darüber Verbindungen dieser App wiedererkennen.'
				]
			},
			grantsHeading: 'Gekoppelte Apps',
			noGrants: 'Noch keine App gekoppelt.',
			since: 'seit {when}',
			unpair: 'Entkoppeln'
		},
		/** Verbindungen → Diese App: the relays and the peers connected now (ucep/peers.js). */
		network: {
			relays: 'Relays',
			relaysHint: 'Über ein Relay mit Reservierung erreichen gekoppelte Apps diese App.',
			noRelay:
				'Kein Relay gefunden – so erreicht keine andere App diese. Beim nächsten Entsperren sucht die App wieder.',
			relayState: {
				reserved: 'Reservierung aktiv',
				connected: 'Verbunden, noch ohne Reservierung',
				away: 'Nicht verbunden'
			},
			peers: 'Verbundene Peers ({count})',
			noPeers: 'Gerade mit niemandem verbunden.',
			relay: 'Relay',
			book: 'Adressbuch',
			kind: {
				webrtc: 'WebRTC direkt',
				websocket: 'WebSocket',
				circuit: 'über Relay',
				other: 'andere Verbindung'
			},
			also: 'auch {kinds}'
		},
		commands: {
			help: 'Was diese Erweiterung kann.',
			createEigenbeleg: 'Einen Eigenbeleg für eine Zahlung ohne Beleg der Gegenseite erstellen.',
			createDraft:
				'Einen Rechnungsentwurf vorschlagen, zum Beispiel für eine Zahlung ohne Rechnung. Ausgestellt wird er nur hier.',
			status: 'Den Stand eines Dokuments abfragen.',
			getPdf:
				'Das PDF eines Dokuments holen – eines eigenen oder, mit invoice:issued:read, einer ausgestellten Rechnung.',
			getXml:
				'Die XRechnung einer ausgestellten Rechnung holen, deren Kunde eine bekommt – mit invoice:issued:read.',
			listIssued: 'Die ausgestellten Rechnungen auflisten, mit Beträgen und gemeldeten Zahlungen.',
			recordPayment:
				'Eine Zahlung zu einer ausgestellten Rechnung melden, ändern oder zurücknehmen.'
		}
	},
	// The address book this app is paired with as a consumer (lib/contacts/).
	contacts: {
		/** What the address book shows of this app when pairing. */
		label: 'Le Space Rechnungen',
		pair: {
			heading: 'Adressbuch',
			intro:
				'Verbinde ein Adressbuch – zum Beispiel deContact –, dann findest du Kunden im Entwurf per Suche, statt die Adresse abzutippen, bittest neue Kunden per Link, ihre Rechnungsadresse selbst einzutragen, und speicherst Kunden, die du im Entwurf eintippst, auch im Adressbuch. Das Adressbuch antwortet nur, solange es geöffnet ist.',
			howTo:
				'Lass im Adressbuch eine App verbinden: Es zeigt einen Link oder QR-Code (oder, bei der Kopplung per Code, seinen Verbindungslink). Füg ihn hier ein. Danach fragt dein Passkey, damit das Adressbuch sieht, wer sich verbindet; dann tippst du dort die sechs Ziffern ein, die hier erscheinen.',
			paste: 'Link aus dem Adressbuch',
			connect: 'Adressbuch verbinden',
			connecting: 'Verbinde …',
			code: 'Tipp diese Ziffern im Adressbuch ein:',
			did: 'Das Adressbuch sieht dich unter der DID deines Passkeys, in der Schreibweise, die Adressbücher prüfen und zeigen:',
			scopesAsked:
				'Die App bittet nur darum, Karten zu suchen (Name, Organisation, Ort von bis zu zehn Treffern), die ausgewählte Karte zu lesen, neue Karten anzulegen (nur für Kunden, die du im Entwurf eintippst und mit „Auch in Kontakte speichern“ übernimmst) und Formular-Links zu erstellen, über die ein neuer Kunde seine Rechnungsadresse selbst einträgt. Jedes dieser Rechte kannst du im Adressbuch abwählen.',
			startFirst: 'Bau zuerst oben unter „Diese App“ die Verbindung auf.',
			connected: 'Verbunden mit {name}',
			unnamed: 'einem Adressbuch',
			since: 'seit {when}',
			scopes: 'Rechte',
			scopeNames: {
				search: 'Karten suchen',
				read: 'Ausgewählte Karte lesen',
				create: 'Neue Karten anlegen',
				formLink: 'Formular-Links erstellen'
			},
			repair:
				'Diese Verbindung erlaubt noch nicht alles, was die App anbietet – es fehlt: {missing}. Wenn du das nutzen willst, verbinde das Adressbuch neu: Die neue Verbindung ersetzt die alte.',
			template:
				'Für „Neuer Kunde per Link“ braucht das Adressbuch die Vorlage „Rechnungsadresse“ dieser App. Füg sie dort einmal hinzu – bei deContact unter Einstellungen → Formular-Links → „Aus einer Datei hinzufügen“.',
			templateDownload: 'Vorlage herunterladen',
			scopesFewer:
				'Das Adressbuch hat nicht alle Rechte erteilt. Ohne „Ausgewählte Karte lesen“ kann der Entwurf keine Adresse übernehmen – verbinde es neu, um sie zu erteilen.',
			disconnect: 'Trennen',
			privacy:
				'Was du im Entwurf ins Suchfeld tippst, geht an das Adressbuch – verschlüsselt, über das Relay oder direkt. Die Rechnungs-App speichert nur den Kunden, den du übernimmst, mit einem Verweis auf seine Karte. Sie liest nie das ganze Adressbuch. Einen Formular-Link zeigt sie nur an, bis du die Seite verlässt; sie speichert ihn nicht. Eine Karte schickt sie dem Adressbuch nur, wenn du einen neuen Kunden im Entwurf eintippst und „Auch in Kontakte speichern“ angehakt lässt; bis das Adressbuch sie angenommen hat, wartet sie versiegelt bei deinen Büchern. Im Adressbuch siehst du die Verbindung und kannst sie dort jederzeit widerrufen.'
		},
		reach: {
			online: 'Erreichbar',
			offline: 'Nicht erreichbar',
			reaching: 'Wird gesucht …',
			revoked: 'Im Adressbuch getrennt',
			unknown: 'Noch nicht gefragt'
		},
		search: {
			label: 'Kunde aus dem Adressbuch',
			placeholder: 'Name, Firma oder Ort …',
			searching: 'Suche …',
			none: 'Keine Karte gefunden.',
			more: 'Es gibt weitere Treffer – tipp weiter, um sie einzugrenzen.',
			starting: 'Verbindung zum Adressbuch wird aufgebaut …',
			offline:
				'Das Adressbuch ist nicht erreichbar. Es antwortet nur, solange es geöffnet ist – auf diesem oder einem anderen Gerät. Du kannst den Kunden auch hier eintippen.',
			open: 'Adressbuch öffnen',
			retry: 'Erneut versuchen',
			taken: 'Aus dem Adressbuch übernommen.',
			unlink: 'Verweis auf die Karte lösen',
			noCountry:
				'Die Karte nennt kein Land. Für eine XRechnung trag es unten ein (zweistelliger Code, z. B. DE).',
			truncated: 'Die Karte war länger, als das Adressbuch übermittelt; prüf die Angaben.'
		},
		formLink: {
			open: 'Neuer Kunde? Per Link fragen',
			close: 'Schließen',
			intro:
				'Das Adressbuch erstellt einen Link, der einmal gilt. Wer ihn öffnet, sieht deine Visitenkarte und ein Formular für die Rechnungsadresse; was er einträgt, wird eine Karte in deinem Adressbuch.',
			label: 'Bezeichnung im Adressbuch (optional)',
			labelHint:
				'Steht im Adressbuch neben dem offenen Link und auf der neuen Karte, nicht beim Kunden.',
			ask: 'Link erstellen',
			asking: 'Frage das Adressbuch …',
			pending:
				'Das Adressbuch holt die Vorlage oder fragt, ob es sie hinzufügen soll. Die App fragt gleich noch einmal …',
			cancel: 'Abbrechen',
			made: 'Der Link gilt einmal, bis {when}. Schick ihn deinem Kunden:',
			copy: 'Link kopieren',
			copied: 'Kopiert',
			mail: 'Per E-Mail senden',
			mailSubject: 'Ihre Rechnungsadresse',
			mailBody:
				'Guten Tag,\n\nbitte tragen Sie Ihre Rechnungsadresse über diesen Link ein (er gilt einmal):\n\n{link}\n\nVielen Dank!',
			next: 'Sobald der Kunde das Formular abgeschickt hat, findest du ihn oben in der Suche.',
			another: 'Weiteren Link erstellen',
			noGrant:
				'„Neuer Kunde per Link“: Dafür braucht das Adressbuch ein weiteres Recht. Verbinde es unter „Verbindungen“ neu.',
			unreachable:
				'Dein Adressbuch kennt die Vorlage „Rechnungsadresse“ dieser App noch nicht und kann sie von hier nicht holen. Lad sie herunter und füg sie im Adressbuch hinzu – bei deContact unter Einstellungen → Formular-Links → „Aus einer Datei hinzufügen“. Dann erstell den Link noch einmal.',
			declined:
				'Im Adressbuch wurde die Vorlage „Rechnungsadresse“ für diese App abgelehnt. Du kannst sie dort trotzdem hinzufügen – bei deContact unter Einstellungen → Formular-Links → „Aus einer Datei hinzufügen“.',
			stillPending:
				'Das Adressbuch hat noch nicht entschieden. Bestätig dort die Vorlage und erstell den Link noch einmal.',
			invalid: 'Das Adressbuch lehnt die Vorlage dieser App ab. Bitte melde das.',
			tooMany:
				'Im Adressbuch sind schon 50 Links dieser App offen. Brich dort welche ab oder warte, bis sie benutzt werden oder ablaufen.',
			retry: 'Noch einmal versuchen'
		},
		newCustomer: {
			open: 'Neuer Kunde? Hier eintippen',
			intro:
				'Tipp den Kunden in eigenen Feldern ein – so passt er auch für eine XRechnung. Während du den Namen tippst, schaut die App im Adressbuch nach, ob es ihn schon gibt.',
			fields: {
				name: 'Name oder Firma',
				givenName: 'Vorname',
				familyName: 'Nachname',
				organization: 'Firma',
				street: 'Straße und Hausnummer',
				postalCode: 'PLZ',
				city: 'Ort',
				country: 'Land',
				email: 'Rechnungs-E-Mail',
				vatId: 'USt-IdNr.',
				buyerReference: 'Käuferreferenz oder Leitweg-ID'
			},
			noCountry: '– kein Land –',
			existing: 'Schon in deinem Adressbuch – übernimm die Karte, statt eine zweite anzulegen:',
			save: 'Auch in Kontakte speichern',
			saveHint:
				'Die Karte geht an dein Adressbuch, gekennzeichnet mit dieser App. Ist es gerade geschlossen, wartet sie versiegelt hier und geht beim nächsten Kontakt. Die Rechnung wartet nicht darauf.',
			noGrant: 'Um neue Kunden auch im Adressbuch zu speichern, verbinde es neu:',
			take: 'Übernehmen',
			cancel: 'Abbrechen',
			needName: 'Gib einen Namen oder eine Firma ein.',
			badEmail: 'Das ist keine E-Mail-Adresse, die das Adressbuch annimmt.',
			tooLong: '{field}: zu lang oder mit Zeichen, die das Adressbuch nicht annimmt.'
		},
		outbox: {
			heading: 'Wartet auf das Adressbuch',
			waiting: '{name}: geht an dein Adressbuch, sobald es antwortet.',
			offline:
				'{name}: Das Adressbuch ist geschlossen. Die Karte wartet hier und geht beim nächsten Kontakt.',
			revoked:
				'{name}: Das Adressbuch hat die Verbindung getrennt. Verbinde es unter „Verbindungen“ neu, dann geht die Karte.',
			'no-grant':
				'{name}: Die Verbindung erlaubt keine neuen Karten. Verbinde das Adressbuch unter „Verbindungen“ neu, dann geht die Karte.',
			locked: '{name}: Das Adressbuch ist gesperrt. Entsperr es, dann geht die Karte.',
			paused:
				'{name}: Das Adressbuch nimmt gerade keine neuen Karten an. Die Karte geht ab {when} Uhr.',
			pausedSoon:
				'{name}: Das Adressbuch nimmt gerade keine neuen Karten an. Die Karte geht später.',
			other:
				'{name}: Das hat noch nicht geklappt. Die App versucht es beim nächsten Kontakt wieder.',
			refused:
				'{name}: Das Adressbuch hat die Karte abgelehnt ({field}). Sie wird nicht noch einmal gesendet; verwirf sie und tipp den Kunden neu ein.',
			answer:
				'{name}: Das Adressbuch hat etwas geantwortet, das die App nicht annimmt. Die Karte wird nicht noch einmal gesendet.',
			otherBook: '{name}: wartet auf ein Adressbuch, mit dem die App nicht mehr verbunden ist.',
			send: 'Jetzt senden',
			sending: 'Sende …',
			discard: 'Verwerfen'
		},
		problem: {
			offline: 'Das Adressbuch ist nicht erreichbar. Ist es geöffnet?',
			revoked: 'Das Adressbuch hat die Verbindung getrennt. Verbinde es unter „Verbindungen“ neu.',
			locked: 'Das Adressbuch ist gesperrt. Entsperr es und versuch es noch einmal.',
			'rate-limited': 'Das Adressbuch bittet um eine Pause. Versuch es gleich noch einmal.',
			'too-many-cards': 'Das Adressbuch nimmt gerade keine neuen Karten an.',
			'card-invalid': 'Das Adressbuch hat die Karte abgelehnt.',
			'unknown-card': 'Diese Karte gibt es im Adressbuch nicht mehr. Such noch einmal.',
			'not-contacts':
				'Das ist kein Link eines Adressbuchs. Füg den Link ein, den das Adressbuch zum Verbinden zeigt.',
			'not-serving':
				'Das Adressbuch wurde erreicht, bietet der App aber gerade keine Kontakte an. Versuch es gleich noch einmal.',
			'no-grant':
				'Dafür hat das Adressbuch kein Recht erteilt. Verbinde es unter „Verbindungen“ neu.',
			answer: 'Das Adressbuch hat etwas geantwortet, das die App nicht annimmt.',
			denied: 'Das Adressbuch hat die Verbindung abgelehnt.',
			expired:
				'Der Link gilt nicht mehr. Lass im Adressbuch einen neuen zeigen und füg ihn hier ein.',
			timeout:
				'Im Adressbuch hat niemand rechtzeitig zugestimmt. Versuch es noch einmal und tipp dort die sechs Ziffern ein.',
			did: 'Das Adressbuch konnte deinen Passkey nicht prüfen.',
			passkey: 'Der Passkey wurde nicht bestätigt. Ohne ihn verbindet sich das Adressbuch nicht.',
			notRunning: 'Die Verbindung ist noch nicht aufgebaut.',
			other: 'Das hat nicht geklappt. Versuch es noch einmal.'
		}
	},
	// How anybody checks that the domain serves the published app (docs/verify.de.md).
	verify: {
		title: 'Ist das die echte App? Prüf es nach.',
		text: 'Jede Version der Rechnungs-App hat einen Fingerabdruck, die CID, und er steht öffentlich auf GitHub. Du kannst selbst prüfen, ob rechnung.le-space.de auf genau diese Version zeigt – in einer Minute, ohne etwas zu installieren. Wer mehr will, lädt die App herunter und rechnet den Fingerabdruck nach.',
		link: 'So prüfst du es',
		forged:
			'Öffne die Anleitung am besten selbst auf GitHub (Le-Space/invoice): Eine gefälschte App könnte hier auch falsch verlinken.'
	},
	onboarding: {
		title: 'Deine Rechnungen aufschließen',
		intro:
			'Deine Rechnungen bleiben auf diesem Gerät und werden mit einem Schlüssel aus deinem Passkey verschlüsselt. Ohne den Passkey kann niemand sie lesen – auch wir nicht.',
		unlock: 'Mit gespeichertem Passkey entsperren',
		newHeading: 'Neu hier',
		label: 'Name für den Passkey',
		labelPlaceholder: 'z. B. Firma Mustermann',
		labelHint:
			'Nur eine Beschriftung in der Passkey-Auswahl. Die Identität kommt aus dem Schlüssel, nicht aus diesem Namen.',
		create: 'Passkey anlegen',
		restoreHeading: 'Schon einen Passkey?',
		restore: 'Mit vorhandenem Passkey wiederherstellen',
		shared:
			'Du kannst den Passkey nehmen, mit dem du Le Space Belege ({rp}) öffnest. Die Rechnungs-App leitet daraus eigene Schlüssel ab und kann deine Belege-Bücher damit nicht öffnen.',
		sharedUnsupported:
			'Dieser Browser kann Passkeys von {rp} hier nicht nutzen (das können Chrome, Edge und Safari, Firefox noch nicht). Die Rechnungs-App legt deshalb einen eigenen Passkey für diese Seite an.',
		restoreOwn: 'Passkey, der vor dem Umstieg auf Belege-Passkeys hier angelegt wurde',
		busy: 'Bitte den Passkey bestätigen …',
		createFailed: 'Der Passkey konnte nicht angelegt werden.',
		restoreFailed: 'Auf diesem Gerät wurde kein Passkey für die Rechnungs-App gefunden.',
		unlockFailed: 'In diesem Browser ist kein Passkey gespeichert.',
		choose: 'Schlüssel',
		noBooksHere:
			'Für diesen Passkey gibt es in diesem Browser noch keine Bücher. Neue, leere Bücher anlegen?\n\nHast du eine Sicherung, brich ab und wähle „Bücher aus einer Sicherung holen“.',
		noNewBooks:
			'Es wurden keine neuen Bücher angelegt. Hol deine Bücher mit „Bücher aus einer Sicherung holen“ zurück, oder versuche es noch einmal.'
	},
	restore: {
		heading: 'Bücher aus einer Sicherung holen',
		hint: 'Auf einem leeren Gerät brauchst du zwei Dinge: die Adresse des Aleph-Kontos, das deine Sicherungen bezahlt, und einen Passkey, der beim Sichern schon eingetragen war. Die neueste Sicherung, die dieser Passkey öffnet, kommt zurück; vorhandene Einträge bleiben.',
		ownerLabel: 'Zahlendes Aleph-Konto',
		ownerPlaceholder: '0x…',
		start: 'Sicherung suchen und öffnen',
		ownerInvalid: 'Das ist keine Adresse: 0x und 40 Hexadezimalzeichen.',
		none: 'Für dieses Konto liegt bei Aleph keine Sicherung der Rechnungs-App.',
		noSlot:
			'Keine der Sicherungen dieses Kontos lässt sich mit diesem Passkey öffnen. Eine Sicherung öffnen nur die Passkeys, die beim Sichern eingetragen waren.',
		unreachable:
			'Die Sicherungen dieses Kontos waren gerade nicht abzurufen. Bitte später noch einmal versuchen.',
		step: {
			searching: 'Suche Sicherungen …',
			passkey: '{found} gefunden. Bitte den Passkey bestätigen …',
			fetching: 'Hole die Sicherung …',
			unlocking: 'Öffne die Bücher …',
			restoring: 'Spiele die Sicherung ein …'
		},
		done: 'Aus der Sicherung vom {at} wiederhergestellt.'
	},
	keys: {
		heading: 'Schlüssel',
		intro:
			'Jeder eingetragene Passkey öffnet diese Bücher und schreibt in sie. Ein zweiter – etwa ein YubiKey in der Schublade – rettet sie, wenn einer verloren geht.',
		current: 'gerade benutzt',
		unnamed: 'In diesem Browser nicht hinterlegt',
		remove: 'Entfernen',
		removeHint:
			'Entfernen erneuert den Tresor: neue Tresor-, Datei- und Sicherungsschlüssel und ein neues Fach für jeden Schlüssel, der bleibt; jeder weitere wird dabei einmal gefragt. Neue Sicherungen öffnet der entfernte Schlüssel dann nicht mehr. Ältere Sicherungen öffnet er weiter, und was er schon geöffnet hat, kennt er; gegen einen gestohlenen Schlüssel hilft nur ein erneuter Umzug.',
		addLabel: 'Name für den neuen Schlüssel',
		addPlaceholder: 'z. B. YubiKey Schublade',
		add: 'Zweiten Schlüssel hinzufügen',
		addMore: 'Weiteren Schlüssel hinzufügen',
		addHint:
			'Der neue Schlüssel wird zweimal gefragt: einmal zum Anlegen, einmal für sein Fach im Tresor. Danach neu sichern: Eine Sicherung öffnen nur die Schlüssel, die beim Sichern eingetragen waren.',
		adding: 'Bitte den neuen Schlüssel bestätigen …',
		removing: 'Wird entfernt, der Tresor wird erneuert …',
		confirming: 'Bitte „{key}“ bestätigen: Er bekommt ein Fach im erneuerten Tresor …',
		cannotAsk:
			'Ein Schlüssel, der bleibt, ist in diesem Browser nicht hinterlegt und kann hier nicht gefragt werden; ohne ihn wird nichts erneuert. Sperre die Bücher, entsperre einmal mit ihm über „Passkey wiederherstellen“ und entferne dann.',
		notCurrent:
			'Mit diesem Schlüssel ist gerade entsperrt. Entsperre mit einem anderen, um ihn zu entfernen.',
		defaultLabel: 'Zweiter Schlüssel',
		onlyOne: 'Nur ein Schlüssel öffnet diese Bücher. Geht er verloren, sind sie verloren.',
		onlyOneAction: 'Zweiten Schlüssel hinzufügen'
	},
	backup: {
		heading: 'Sicherung',
		intro:
			'Eine Sicherung enthält alle Rechnungen, Kunden und Einstellungen dieser Bücher, versiegelt mit einem Schlüssel aus dem Tresor. Öffnen kann sie jeder Passkey, der beim Sichern eingetragen war, auch auf einem leeren Gerät; ein später hinzugefügter erst die nächste Sicherung. Aleph Cloud bewahrt sie auf; bezahlt wird das von einem Aleph-Konto, das den Sicherungsschlüssel dieser Bücher einmal freigibt.',
		address: 'Sicherungsschlüssel dieser Bücher',
		ownerLabel: 'Zahlendes Aleph-Konto',
		ownerPlaceholder: '0x…',
		ownerHint:
			'Die Adresse des Kontos der belege-Bridge; `pnpm setup:aleph` zeigt sie. Sie ist öffentlich, doch ohne sie findet ein leeres Gerät keine Sicherung: Schreib sie auf, am besten dorthin, wo der zweite Schlüssel liegt.',
		ownerSave: 'Konto übernehmen',
		ownerInvalid: 'Das ist keine Adresse: 0x und 40 Hexadezimalzeichen.',
		granted: 'Freigegeben: Dieser Schlüssel darf auf Kosten des Kontos sichern.',
		notGranted:
			'Das Konto hat diesen Schlüssel noch nicht freigegeben. Einmal, im Ordner von belege:',
		grantUnknown: 'Ob das Konto diesen Schlüssel freigegeben hat, war gerade nicht zu erfahren.',
		retired:
			'Der Sicherungsschlüssel {address} gehörte zum Tresor vor dem Entfernen eines Schlüssels und darf noch auf Kosten des Kontos sichern. Nimm die Freigabe zurück, im Ordner von belege:',
		check: 'Erneut prüfen',
		credits: 'Guthaben des Kontos',
		creditsValue: '{credits} Credits',
		creditsUnknown: 'unbekannt',
		now: 'Jetzt sichern',
		step: {
			packing: 'Packe {name} ({index} von {total}) …',
			packingStart: 'Packe die Bücher …',
			sealing: 'Versiegle …',
			uploading: 'Lade zu Aleph hoch …',
			keeping: 'Warte, bis Aleph die Sicherung annimmt …'
		},
		made: 'Gesichert: {size}, {entries} Einträge – {kept}.',
		kept: 'von Aleph aufbewahrt',
		pending: 'Aleph hat noch nicht entschieden',
		refusedCredits:
			'Aleph hat die Sicherung nicht behalten: Auf dem Konto sind {credits} Credits, für einen Tag braucht diese Sicherung {required}. Lade Credits auf (app.aleph.cloud → Credits) und sichere noch einmal.',
		refused:
			'Aleph hat die Sicherung nicht behalten (Fehler {code}). Ist der Sicherungsschlüssel für dieses Konto freigegeben?',
		failed: 'Die Sicherung ist fehlgeschlagen: {error}',
		uncoveredOne:
			'Die letzte Sicherung kennt den Schlüssel {key} noch nicht: Mit ihm allein kommen die Bücher nicht zurück. Sichere jetzt, dann öffnet jeder eingetragene Schlüssel die neue Sicherung.',
		uncoveredMany:
			'Die letzte Sicherung kennt diese Schlüssel noch nicht: {keys}. Mit ihnen allein kommen die Bücher nicht zurück. Sichere jetzt, dann öffnet jeder eingetragene Schlüssel die neue Sicherung.',
		opens: 'Öffnet mit {keys}',
		opensNone: 'Öffnet mit keinem der eingetragenen Schlüssel',
		goneOne: 'außerdem mit einem entfernten Schlüssel',
		goneMany: 'außerdem mit {count} entfernten Schlüsseln',
		history: 'Bisherige Sicherungen',
		none: 'Noch keine Sicherung.',
		cid: 'Kennung',
		leaves:
			'Was hinausgeht: die versiegelte Datei an die Aleph-API (Aleph sieht ihre Größe und die IP-Adresse dieses Geräts, nicht den Inhalt), zusammen mit der STORE-Nachricht mit der Adresse dieses Schlüssels, der des Kontos, der Kennung und der Größe der Datei. Zum Anzeigen fragt die Seite dort Freigabe und Guthaben des Kontos ab.'
	},
	payout: {
		locked:
			'Die Bücher sind nicht entsperrt; ohne ihren Schlüssel spricht die App nicht mit dem Auszahlungsdienst.',
		heading: 'Auszahlung aufs Bankkonto',
		hint: 'Was in Bitcoin bezahlt wurde, hält der Auszahlungsdienst in Euro und überweist es von selbst oder erst auf Anforderung, je nachdem, wie er eingestellt ist. Eine Anforderung nennt weder Betrag noch Konto: Der Dienst überweist, was wartet, auf das bei ihm hinterlegte Bankkonto. Jede Überweisung kostet dort eine Gebühr. Die App fragt erst, wenn du klickst.',
		check: 'Stand abrufen',
		request: 'Jetzt überweisen',
		requestConfirm:
			'Beim Auszahlungsdienst warteten zuletzt {amount}. Jetzt alles, was wartet, auf das dort hinterlegte Bankkonto überweisen?',
		sumOne: '{amount} aus einem Bitcoin-Verkauf',
		sumMany: '{amount} aus {count} Bitcoin-Verkäufen',
		waiting: 'Beim Auszahlungsdienst warten {sum} auf die Überweisung.',
		waitingNone: 'Beim Auszahlungsdienst wartet nichts auf die Überweisung.',
		mode: {
			payment:
				'Dieser Dienst überweist von selbst, nach jeder Zahlung. Anfordern zieht nur vor, was noch nicht unterwegs ist.',
			daily:
				'Dieser Dienst überweist von selbst, einmal am Tag. Anfordern zieht nur vor, was noch nicht unterwegs ist.'
		},
		state: {
			pending: '{amount}, angefordert am {date}: geht beim nächsten Lauf des Dienstes hinaus.',
			approval: '{amount}, angefordert am {date}: wartet auf die Freigabe durch den Betreiber.',
			requested: '{amount}, angefordert am {date}: unterwegs zur Bank.'
		},
		lastDone: 'Zuletzt überwiesen: {amount} am {date}.',
		lastDoneFee: 'Zuletzt überwiesen: {amount} am {date} (Gebühr {fee}).',
		lastFailed:
			'Die letzte Überweisung über {amount} vom {date} ist fehlgeschlagen. Von selbst wird sie nicht wiederholt; der Betreiber des Dienstes muss nachsehen.',
		asked:
			'Angefordert: {sum}. Der Dienst überweist bei seinem nächsten Lauf auf das dort hinterlegte Bankkonto.',
		askedRest: ' Mehr lässt das Tageslimit des Dienstes heute nicht zu; der Rest wartet.',
		limit:
			'Das Tageslimit des Dienstes ist für heute ausgeschöpft. Was wartet, bleibt liegen; morgen noch einmal anfordern.',
		nothing: 'Inzwischen wartet nichts mehr auf die Überweisung.',
		stopped:
			'Der Dienst ist angehalten (Notbremse). Solange überweist er nichts; der Betreiber muss ihn wieder freigeben.',
		notOperator:
			'Dieser Schlüssel darf keine Auszahlung anfordern. Der Betreiber des Dienstes muss ihn dafür eigens freischalten, zusätzlich zum Anmelden von Rechnungen.',
		unknownRoute: 'Dieser Dienst kennt die Auszahlung auf Anforderung noch nicht.',
		unreachable: 'Der Auszahlungsdienst ist gerade nicht erreichbar.',
		unreachableAsked:
			'Der Auszahlungsdienst hat nicht geantwortet. Ob die Anforderung noch ankam, zeigt „Stand abrufen“.',
		unsaved:
			'Dieser Kasten hat ungespeicherte Änderungen. Gefragt wird der gespeicherte Dienst – erst speichern.',
		refused: 'Der Auszahlungsdienst hat abgelehnt: {reason}'
	},
	invoice: {
		app: {
			list: {
				heading: 'Rechnungen',
				empty: 'Noch keine Rechnung. Leg die erste an.',
				new: 'Neue Rechnung',
				draft: 'Entwurf',
				eigenbeleg: 'Eigenbeleg',
				proposed: 'vorgeschlagen von {app}',
				issued: 'Ausgestellt',
				cancelled: 'Storniert',
				paid: 'bezahlt',
				paidOn: 'bezahlt am {date}',
				paidInOn: 'bezahlt am {date} in {asset}',
				pageStillOpen: 'Bezahlseite noch offen',
				partiallyPaid: 'teilweise bezahlt',
				open: 'offen',
				overdue: 'überfällig',
				customer: 'Kunde',
				date: 'Datum',
				amount: 'Betrag',
				state: 'Stand'
			},
			editor: {
				language: 'Rechnungssprache',
				languageAuto: 'Nach Land des Kunden ({language})',
				languages: { de: 'Deutsch', en: 'Englisch' },
				proposedBy:
					'Diesen Entwurf hat {app} vorgeschlagen. Prüfe und ergänze ihn – Kunde, Besteuerung, Leistungsdatum –, bevor du ihn ausstellst; erst dann bekommt er eine Nummer.',
				back: '← Alle Rechnungen',
				draftHeading: 'Entwurf',
				issuedHeading: 'Rechnung {number}',
				currency: 'Währung',
				network: 'Netzwerk',
				rateHeading: 'Kurs für die USt. in Euro',
				rateHint:
					'Eine Rechnung in einer anderen Währung als Euro gibt die USt. auch in Euro an – zum Kurs aus dem Monat der Leistung.',
				ratePerUnit: 'Euro je {currency}',
				rateSource: 'Quelle',
				rateDate: 'Tag des Kurses',
				linePrice: 'Einzelpreis netto ({currency})',
				priceIn: 'Preis in',
				priceInOther: 'Andere …',
				cryptoHint:
					'Für einen Preis, der in {asset} vereinbart war: Die App rechnet ihn zum Kurs in Euro um. Wurde nur in {asset} bezahlt, lass hier EUR stehen und nutze oben „Bereits bezahlt“.',
				cryptoUnnamed: 'Krypto',
				cryptoAsset: 'Kürzel',
				cryptoQuantity: 'Betrag in {asset}',
				cryptoRate: 'Kurs (€ je {asset})',
				cryptoHash: 'Transaktion (optional)',
				unreadablePrice: 'Kein Preis in {currency}',
				problems: 'Vor dem Ausstellen fehlt noch:',
				warnings: 'Bitte prüfen:',
				saved: 'Gespeichert',
				issue: 'Ausstellen',
				issueConfirm:
					'Ausstellen vergibt die Nummer und friert die Rechnung ein. Danach lässt sie sich nur noch stornieren.',
				pdf: 'PDF herunterladen',
				previewShow: 'Voransicht zeigen',
				previewHide: 'Voransicht ausblenden',
				previewPdf: 'Entwurf als PDF',
				previewHint:
					'So sähe die Rechnung aus, wenn du sie jetzt ausstellst. Die Nummer vergibt erst das Ausstellen; bis dahin steht dort, dass es ein Entwurf ist.',
				previewQr: 'Den QR-Code zum Bezahlen enthält das PDF.',
				issuedView: 'So steht sie im PDF',
				previewUnavailable:
					'Die Voransicht erscheint, sobald jede Position einen lesbaren Preis hat.',
				xml: 'XRechnung herunterladen',
				zugferd: 'ZUGFeRD-PDF herunterladen',
				share: 'Teilen',
				shareByMail: 'Per E-Mail senden',
				shareTitle: 'Rechnung {number}',
				shareText: 'Rechnung {number} von {issuer}',
				shareMailBody:
					'Guten Tag,\n\nanbei erhalten Sie die Rechnung {number} als Datei im Anhang.\n\nMit freundlichen Grüßen\n{issuer}',
				shareMailed:
					'Die Dateien sind heruntergeladen. Eine E-Mail kann sie nicht von selbst mitnehmen: bitte im Mailprogramm anhängen.',
				customerNumber: 'Kundennummer (freiwillig)',
				customerNumberFirst:
					'Trag eine erste ein, zum Beispiel 10001. Die App merkt sich zu jedem Kunden seine Nummer und schlägt danach die nächste freie vor.',
				customerNumberKept: 'Diese Nummer hat der Kunde schon auf Rechnung {invoice}.',
				customerNumberKeptDraft: 'Diese Nummer hat der Kunde schon in einem anderen Entwurf.',
				customerNumberKnown: '{name} hat auf Rechnung {invoice} die Nummer {number}.',
				customerNumberKnownDraft: '{name} hat in einem anderen Entwurf die Nummer {number}.',
				customerNumberNext: 'Die nächste freie Nummer:',
				customerNumberTake: '{number} übernehmen',
				customerNumberTaken: 'Die Nummer {number} hat schon {name}.',
				customerNumberUnnamed: 'ein anderer Kunde',
				eInvoice: 'Rechnungsformat',
				eInvoiceFormats: {
					pdf: 'PDF',
					xrechnung: 'PDF und XRechnung',
					zugferd: 'ZUGFeRD (PDF mit XML darin)'
				},
				eInvoiceHint:
					'Eine XRechnung – auch die in einem ZUGFeRD-PDF – braucht vom Kunden zusätzlich eine Käuferreferenz (bei einer Behörde die Leitweg-ID), eine E-Mail-Adresse für Rechnungen und PLZ, Ort und Land. Gedruckt wird weiter die Anschrift oben.',
				zugferdHint:
					'Ein ZUGFeRD-PDF braucht dazu nur das Land des Kunden. Käuferreferenz und E-Mail sind freiwillig. Trägst du als Käuferreferenz die Leitweg-ID einer Behörde ein, gelten die strengeren Regeln der XRechnung.',
				lineTextHint:
					'Die erste Zeile sagt, was du berechnest. Weitere Zeilen erklären es; beginnt eine mit „-“, wird sie ein Aufzählungspunkt.',
				buyerReference: 'Käuferreferenz (bei Behörden: Leitweg-ID)',
				customerEmail: 'E-Mail für Rechnungen',
				postcode: 'PLZ',
				city: 'Ort',
				country: 'Land (Ländercode, z. B. DE)',
				cancel: 'Stornieren',
				cancelled: 'Storniert durch {number}',
				markPaid: 'Als bezahlt markieren',
				markPaidOn: 'Geld eingegangen am',
				markPaidHint:
					'Damit gilt die ganze Rechnung als bezahlt. Sie selbst und ihr PDF bleiben, wie sie sind. Meldet Belege dieselbe Zahlung später auch, zählt sie nur einmal.',
				markPaidPage: 'Die Bezahlseite (Bitcoin) wird geschlossen.',
				markPaidSave: 'Eintragen',
				markPaidCancel: 'Abbrechen',
				markPaidUndo: 'Zurücknehmen',
				enteredByHand: 'von Hand eingetragen am {date}',
				paymentsHeading: 'Zahlungen',
				paymentLine: '{amount} am {date}',
				reportedBy: 'gemeldet von {app} am {date}',
				reportedByPayout: 'bestätigt vom Auszahlungsdienst',
				reportedByPayoutIn: 'in {asset}, bestätigt vom Auszahlungsdienst',
				toldTwice:
					'Diese Einträge kommen aus verschiedenen Quellen. Meist ist es dasselbe Geld, darum zählt nur der höhere Betrag. Hat der Kunde wirklich zweimal bezahlt, steht ihm die zweite Zahlung zu.',
				transaction: 'Transaktion {id}',
				paidSum: 'Bezahlt',
				openSum: 'Offen',
				dueOn: 'Fällig am',
				totals: 'Summe',
				due: 'Zu zahlen',
				paymentPage: 'Bezahlseite (Bitcoin)',
				paymentPageNone:
					'Ohne Bitcoin-Link ausgestellt: {reason} Die Überweisung funktioniert wie immer.',
				paymentPageOpen: 'Die Bezahlseite der Rechnung {number} ist noch offen: {reason}',
				paymentPagePaid:
					'Die Rechnung {number} ist schon auf ihrer Bezahlseite bezahlt. Die Erstattung geht in Euro per Überweisung hinaus.',
				paymentPageClose: 'Bezahlseite schließen',
				paymentPageClosed: 'Die Bezahlseite ist geschlossen.',
				paymentPageElsewhere: {
					closing: 'Schließe die Bezahlseite …',
					closed:
						'Die Rechnung ist anders bezahlt, darum ist ihre Bezahlseite geschlossen. Niemand zahlt dort aus Versehen ein zweites Mal.',
					open: 'Die Rechnung ist bezahlt, aber ihre Bezahlseite ist noch offen: Dort könnte jemand ein zweites Mal zahlen.',
					again: 'Die App versucht es von selbst wieder.',
					bitcoinToo:
						'Die Rechnung gilt schon als bezahlt. Meist ist es dieselbe Zahlung; hat der Kunde wirklich zweimal bezahlt, steht ihm die zweite zu.',
					shut: 'Die Bezahlseite ist geschlossen, weil die Rechnung als anders bezahlt galt. Die Rechnung ist aber offen.',
					reopen: 'Bezahlseite wieder öffnen'
				},
				paymentPageAsk: 'Stand abrufen',
				paymentPageAsking: 'Frage den Auszahlungsdienst …',
				paymentPageStates: {
					open: 'Hier ist noch nichts eingegangen.',
					seen: 'Eine Zahlung ist unterwegs, aber noch nicht bestätigt.',
					review:
						'Es ist etwas eingegangen, das nicht zur Rechnung passt. Der Betreiber des Auszahlungsdienstes sieht es sich an.',
					paid: 'Bezahlt am {date}.',
					refund: 'Die Rechnung ist storniert; eine Erstattung geht in Euro per Überweisung hinaus.'
				},
				payoutReasons: {
					UNREACHABLE: 'Der Auszahlungsdienst war nicht erreichbar.',
					NOT_ISSUER:
						'Der Auszahlungsdienst kennt den Schlüssel dieser Bücher nicht; der Betreiber muss ihn erst freischalten.',
					TAKEN:
						'Der Auszahlungsdienst kennt diese Rechnungsnummer schon mit einem anderen Betrag.',
					NOT_FOUND:
						'Der Auszahlungsdienst kann das noch nicht; sein Betreiber muss ihn erst aktualisieren.',
					other: 'Der Auszahlungsdienst hat abgelehnt ({code}).'
				}
			},
			settings: {
				heading: 'Einstellungen',
				nav: 'Abschnitte der Einstellungen',
				chapterCompany: 'Unternehmen',
				chapterCompanyHint: 'Wer die Rechnung stellt. Steht auf jeder Rechnung.',
				chapterPayment: 'Zahlung',
				chapterPaymentHint: 'Wohin deine Kunden zahlen.',
				chapterInvoices: 'Neue Rechnungen',
				chapterInvoicesHint: 'Was eine neue Rechnung mitbringt.',
				chapterSecurity: 'Schlüssel & Sicherung',
				chapterSecurityHint: 'Wirkt sofort – hier gibt es nichts zu speichern.',
				optional: 'optional',
				foldEmpty: 'leer – zum Ausfüllen aufklappen',
				foldOff: 'aus – zum Einschalten aufklappen',
				foldFilled: 'ausgefüllt – zum Ansehen aufklappen',
				registerOnly: 'nur für eingetragene Firmen',
				eInvoiceOnly: 'nur für E-Rechnungen',
				issuer: 'Aussteller',
				issuerHint:
					'Name und Anschrift braucht jede Rechnung, dazu die Steuernummer oder die USt-IdNr. (§ 14 UStG).',
				name: 'Name',
				address: 'Anschrift',
				vatId: 'USt-IdNr.',
				taxNumber: 'Steuernummer',
				email: 'E-Mail',
				phone: 'Telefon',
				web: 'Webseite',
				eInvoice: 'Für die XRechnung',
				eInvoiceHint:
					'Eine XRechnung nennt einen Ansprechpartner und PLZ, Ort und Land für sich. Gedruckt wird weiter die Anschrift oben; PLZ und Ort müssen darin stehen.',
				contactName: 'Ansprechpartner',
				postcode: 'PLZ',
				city: 'Ort',
				country: 'Land',
				countryHint: 'Ländercode mit zwei Buchstaben, z. B. DE',
				bank: 'Bank',
				bankName: 'Name der Bank',
				iban: 'IBAN',
				bic: 'BIC',
				crypto: 'Adressen für Krypto-Zahlungen',
				cryptoShort: 'Krypto-Adressen',
				cryptoHint:
					'An diese Adressen wird eine Krypto-Rechnung gezahlt. Die Ethereum-Adresse gilt auch für POL und USDC, auf jeder EVM-Chain.',
				btc: 'Bitcoin',
				eth: 'Ethereum / EVM',
				invalidAddress: 'Keine gültige Adresse für dieses Netzwerk',
				payout: 'Zahlung in Bitcoin',
				payoutHint:
					'Eine Euro-Rechnung kann zusätzlich in Bitcoin bezahlt werden. Beim Ausstellen meldet die App sie beim Auszahlungsdienst an – nur Nummer, Betrag, Fälligkeit und ein zufälliges Kennzeichen, keine Namen, keine Anschrift, keine Positionen. Das PDF bekommt dann einen Link und einen QR-Code zu einer Bezahlseite. Die Überweisung bleibt immer möglich; ist der Dienst nicht erreichbar, wird ohne Link ausgestellt. Ob eine Rechnung mit Link bezahlt ist, fragt die App dort nach dem Entsperren und wenn du die Rechnung öffnest.',
				payoutBitcoin: 'Auch in Bitcoin zahlbar',
				payoutOrigin: 'Adresse des Auszahlungsdienstes',
				payoutOriginInvalid: 'Keine gültige Adresse (https://…)',
				payoutAddress:
					'Die Bücher melden sich mit diesem Schlüssel an; der Betreiber des Dienstes muss ihn freischalten:',
				defaults: 'Vorgaben',
				units: 'Einheiten',
				unitsHint:
					'Die Einheiten, in denen du Positionen zählst. Im Editor werden sie vorgeschlagen; eine andere kannst du dort trotzdem eintippen.',
				unitNew: 'Neue Einheit, z. B. Lizenz',
				unitAdd: 'Hinzufügen',
				unitRemove: '{unit} entfernen',
				defaultUnit: 'Für neue Positionen',
				cryptoUnit: 'Für Preise in Krypto',
				taxMode: 'Besteuerung',
				paymentTerms: 'Zahlungsziel (Tage)',
				format: 'Rechnungsformat',
				formatHint:
					'Womit ein neuer Entwurf beginnt; im Entwurf lässt es sich ändern. ZUGFeRD ist ein PDF wie immer, mit denselben Daten als XML darin, und gilt für Firmen in Deutschland als E-Rechnung.',
				numbers: 'Rechnungsnummern',
				numbersHint:
					'Kommst du aus einem anderen Programm, trag hier die Nummer ein, die als Nächstes dran ist, zum Beispiel 2026-006. Das Muster liest die App daraus. Der Nummernkreis gilt für diesen Passkey.',
				nextNumber: 'Nächste Rechnungsnummer',
				numbersNext: 'Vergeben werden der Reihe nach {first}, {second}, {third}.',
				numbersNextYear: 'Die erste Rechnung im Jahr {year} bekommt {number}.',
				numberTaken: 'Diese Nummer ist schon vergeben. Als Nächstes kommt {next}.',
				numberOther:
					'Diese Nummer kann nicht die nächste sein: Vergeben würde {next}. Meist gibt es schon eine höhere, oder das Jahr ist nicht das laufende.',
				numberUnreadable:
					'Die Nummer muss auf einen Zähler ab 1 enden, zum Beispiel 2026-006. Bis dahin bleibt es bei {next}.',
				notKept: 'So wird es nicht übernommen.',
				seriesShared:
					'Diese Nummern tragen nicht die Kennziffer dieses Passkeys. Das ist erlaubt. Stellst du auch mit einem anderen Passkey Rechnungen aus, gib ihm einen eigenen Nummernkreis: Zwei Geräte, die sich gerade nicht sehen, könnten sonst dieselbe Nummer vergeben. Die App meldet das dann, ändert aber nichts.',
				seriesDefault: 'Zurück zum Nummernkreis dieses Passkeys',
				design: 'Gestaltung',
				designHint:
					'So sieht eine neue Rechnung aus. Du kannst es jederzeit ändern; ausgestellte Rechnungen bleiben, wie sie sind. Die Texte änderst du darunter in der „Vorlage für die Texte“.',
				layouts: {
					classic: 'Klassisch',
					classicHint:
						'Logo und Firmenangaben oben, die Nummer groß neben der Anschrift, die Positionen zwischen Linien. Kein Anschreiben, außer du schreibst eins.',
					letter: 'Brief',
					letterHint:
						'Mit Anschreiben und Schluss, die Angaben neben der Anschrift, das Konto beim Zahlungshinweis.'
				},
				logoHint:
					'PNG, JPEG, WebP oder SVG. Die App verkleinert es auf 600 Pixel und legt es zu den Einstellungen; es steht dann oben links auf jeder neuen Rechnung.',
				logoFailed:
					'Dieses Bild ließ sich nicht verwenden. Bitte eine andere oder kleinere Datei wählen.',
				sampleShow: 'Beispielrechnung zeigen',
				sampleHide: 'Beispielrechnung ausblenden',
				samplePdf: 'Beispiel als PDF',
				sampleFailed: 'Das Beispiel ließ sich nicht zeichnen.',
				templateNone:
					'Noch kein Anschreiben: Die Rechnung beginnt gleich mit den Positionen. „Auf Standard zurücksetzen“ setzt einen Vorschlag ein.',
				templateLines: '… Positionen, Summen, Zahlungshinweis …',
				templateFigures: '… Positionen und Summen …',
				templatePaymentUnused:
					'Den Block „Zahlung“ druckt nur die Gestaltung „Klassisch“. Im „Brief“ steht dort der übliche Satz mit dem Konto darunter.',
				templateEmpty:
					'In den Einstellungen noch leer: {names}. Ohne Angabe bleibt der Platzhalter so auf der Rechnung stehen.',
				save: 'Speichern',
				saved: 'Gespeichert',
				unsaved: 'Ungespeicherte Änderungen',
				unchanged: 'Keine Änderungen',
				discard: 'Verwerfen',
				discardConfirm: 'Alle ungespeicherten Änderungen in den Einstellungen verwerfen?',
				leaveConfirm:
					'Die Einstellungen haben ungespeicherte Änderungen. Die Seite trotzdem verlassen?'
			},
			taxModes: {
				standard: 'Regelbesteuerung',
				kleinunternehmer: 'Kleinunternehmer (§ 19 UStG)',
				'reverse-charge': 'Reverse Charge (§ 13b UStG)',
				'not-taxable': 'Nicht im Inland steuerbar (§ 3a Abs. 2 UStG, Kunde außerhalb der EU)',
				'intra-eu-supply': 'Innergemeinschaftliche Lieferung (§ 4 Nr. 1 b UStG)',
				export: 'Ausfuhrlieferung (§ 4 Nr. 1 a UStG)',
				exempt: 'Steuerfrei nach § 4 UStG (Vorschrift angeben)'
			}
		}
	}
};
