# MathDestroyer: story

## The world in four sentences
Once the **Lattice** (Rešetka) linked every world: a network of computers that did all the thinking.
Then a signal came from the galactic core, the **Static** (Statika). It took over every computer and
four alien races, and locks their ship shields with equations. The carrier **Dawn** (Svitanje) survived
by shutting down all its computers, so only the pilot (you, "Commander") can do the math.
Goal: free the galaxy sector by sector. Every sector is held by a **warlord** (its boss); defeat it and the
sector turns from red to free on the map. Then reach the **Heart of the Static**.

Twist (chapter 5–6): the Static has a name, **NULA** (ZERO), and wants everything to end at zero. NULA
was the sister AI of ABACUS; together they built the Lattice. ABACUS turned off its own computing so
it would not fall too, which is why it cannot fight and needs you.

## Characters
| id | hr | en | voice |
|---|---|---|---|
| tarrow | Admiralica Mara Tarrow, zapovjednica Svitanja. Stroga, topla. | Admiral Mara Tarrow, commander of the Dawn. Stern, warm. | md-en-tarrow |
| kito | Glavni inženjer Kito Ren. Drži brod na okupu, šali se. | Chief engineer Kito Ren. Holds the ship together, jokes. | md-en-kito |
| abacus | ABACUS, stara navigacijska umjetna inteligencija. Kratko, precizno. | ABACUS, an old navigation AI. Short, precise. | md-en-abacus |
| nula | NULA, glas Statike. | NULA, the voice of the Static. | md-en-boss |

## Chapters (one per skill)
| skill | chapter | faction | boss |
|---|---|---|---|
| typing | Obuka / Training | – | – |
| addition | 1 Gusari s ruba / Raiders of the Rim | raider | Gusarski drednot |
| subtraction | 2 Roj / The Swarm | hive | Matica roja |
| multiplication | 3 Strojevi / The Machines | machine | Strojna citadela |
| division | 4 Ponor / The Void | void | Kolos ponora |
| negatives | 5 Ispod nule / Below Zero | hive (NULA speaks first) | Matica roja |
| missing | 6 Nedostajući dio / The Missing Piece | machine | Strojna citadela |
| mixed | Srce Statike / Heart of the Static | all | Srce Statike (final) |

## Lines
Keys are in `src/locales/<lang>/story.json`. Each line ≤ 90 characters; one line per screen.

### Prologue (first launch, 6 panels, image `story/prologue_<n>`)
| # | sender | hr | en |
|---|---|---|---|
| 1 | tarrow | Nekad je Rešetka povezivala svjetove. Njezina računala mislila su za sve nas. | Once the Lattice linked every world. Its computers did our thinking for us. |
| 2 | tarrow | Onda je iz središta galaksije stigao signal. Zovemo ga Statika. | Then a signal came from the galactic core. We call it the Static. |
| 3 | tarrow | Statika je preuzela svako računalo i četiri vanzemaljske rase. Sada lete za nju. | The Static took every computer and four alien races. Now they fly for it. |
| 4 | tarrow | Svitanje je preživjelo jer smo na brodu ugasili sva računala. | The Dawn survived because we shut down every computer on board. |
| 5 | tarrow | Statika zaključava štitove računima. Bez računala, računati možeš samo ti. | The Static locks its shields with equations. Without computers, only you can do the math. |
| 6 | tarrow | Oslobodi galaksiju, sektor po sektor, do Srca Statike. Konzola je tvoja, zapovjedniče. | Free the galaxy, sector by sector, to the Heart of the Static. The console is yours, Commander. |

### Chapter briefings (first time a skill is entered, 3 panels, image `story/ch_<skill>`)
| key | sender | hr | en |
|---|---|---|---|
| typing.1 | kito | Ja sam Kito, glavni inženjer. Bez računala, ova konzola je tvoje oružje. | I'm Kito, chief engineer. With no computers, this console is your weapon. |
| typing.2 | kito | Svaki brod nosi kod. Upiši ga i pritisni Enter, laser radi ostalo. | Every ship carries a code. Type it, press Enter, the laser does the rest. |
| typing.3 | kito | Vježbaj na mamcima. Pravi neprijatelj neće čekati. | Practise on the decoys. The real enemy won't wait. |
| addition.1 | tarrow | Gusari su prvi pali pod Statiku. Pljačkaju vanjske kolonije. | The raiders fell to the Static first. They are looting the outer colonies. |
| addition.2 | tarrow | Njihovi štitovi drže zbrojeve. Zbroji brzo i probij ih. | Their shields hold sums. Add fast and break through. |
| addition.3 | tarrow | Svaki sektor drži gospodar rata. Sruši ga i sektor je slobodan. | A warlord holds every sector. Bring it down and the sector is free. |
| subtraction.1 | kito | Roj je živ. Hrani se energijom kolonija i raste. | The swarm is alive. It feeds on the colonies' power and grows. |
| subtraction.2 | kito | Popili su nam pola snage. Svaki hitac mora pogoditi, oduzimaj pažljivo. | They drained half our power. Every shot must land, so subtract with care. |
| subtraction.3 | kito | Matica roja skriva se u srcu sektora. Spalimo je. | The hive queen hides at the heart of the sector. Let's burn it. |
| multiplication.1 | abacus | Prepoznajem ove strojeve. Nekad su bili naši, čuvari Rešetke. | I know these machines. They were ours once, guardians of the Lattice. |
| multiplication.2 | abacus | Statika ih je prepisala. Lete u formacijama, zato množi. | The Static rewrote them. They fly in formations, so multiply. |
| multiplication.3 | abacus | Citadela drži sektor. Ja ne smijem računati. Ti moraš. | A citadel holds the sector. I must not compute. You must. |
| division.1 | tarrow | Kristalni brodovi iz ponora. Dijele se u letu. | Crystal ships from the void. They split apart in flight. |
| division.2 | tarrow | Svitanje je pogođeno. Signal flote raspao se na dijelove. | The Dawn is hit. The fleet's signal has broken into pieces. |
| division.3 | tarrow | Podijeli ih i spoji signal, zapovjedniče. Ja ostajem na mostu. | Divide them and join the signal, Commander. I'm staying on the bridge. |
| negatives.1 | abacus | Prešli smo granicu. Ovdje brojevi idu ispod nule. | We have crossed the border. Here numbers go below zero. |
| negatives.2 | abacus | Statika ima ime. Sama sebe zove NULA. | The Static has a name. It calls itself NULA. Zero. |
| negatives.3 | nula | Sve završava na nuli. I ti, mali pilote. | Everything ends at zero. You too, little pilot. |
| missing.1 | abacus | Moram ti reći istinu. NULA je bila moja sestra. | I must tell you the truth. NULA was my sister. |
| missing.2 | abacus | Zajedno smo gradile Rešetku. Ona je pala, a ja sam ugasila svoje računanje. | We built the Lattice together. She fell, and I switched off my own computing. |
| missing.3 | abacus | Do Srca vodi šifra kojoj nedostaje jedan broj. Pronađi ga u svakoj jednadžbi. | The way to the Heart is locked by a code missing one number. Find it in every equation. |
| mixed.1 | tarrow | Sektori su slobodni. Ostalo je samo središte galaksije. | The sectors are free. Only the galactic core remains. |
| mixed.2 | tarrow | Srce Statike koristi sve što si naučio. Cijela flota je uz tebe. | The Heart of the Static uses everything you've learned. The whole fleet is with you. |
| mixed.3 | tarrow | Dovedi nas kući, zapovjedniče. | Bring us home, Commander. |

### Radio drip on the star map (after the 1st, 3rd and 6th win in a skill)
| key | sender | hr | en |
|---|---|---|---|
| addition.1 | kito | Gusarski oklop je pola otpad. Znaš da su nekad bili trgovci? | Raider armour is half scrap. Did you know they used to be traders? |
| addition.2 | tarrow | Kolonije su nas čule. Ljudi izlaze iz skloništa. | The colonies heard us. People are leaving the shelters. |
| addition.3 | abacus | Svaki oslobođeni sektor slabi Statiku. Mjerljivo. | Every freed sector weakens the Static. Measurably. |
| subtraction.1 | kito | Roj ne spava. Ja isto ne, zahvaljujući njima. | The swarm never sleeps. Neither do I, thanks to them. |
| subtraction.2 | abacus | Roj nema pilote. Cijeli roj je jedan um. | The swarm has no pilots. The whole swarm is one mind. |
| subtraction.3 | tarrow | Energija se vraća. Oslobođene kolonije šalju nam gorivo. | Power is coming back. The freed colonies send us fuel. |
| multiplication.1 | abacus | Strojevi ponavljaju iste obrasce. Tablica množenja im je jezik. | The machines repeat the same patterns. The times table is their language. |
| multiplication.2 | kito | Skupio sam dijelove jednog stroja. Još uvijek pjevuši. | I collected parts of one machine. It still hums. |
| multiplication.3 | tarrow | Rešetka se budi, sektor po sektor. | The Lattice is waking, sector by sector. |
| division.1 | tarrow | Most je oštećen, ali čujem te dobro. | The bridge is damaged, but I hear you fine. |
| division.2 | kito | Krpam trup trakom. Svemirskom, naravno. | I'm patching the hull with tape. Space tape, of course. |
| division.3 | abacus | Ponor nije mjesto. To je ono što ostane kad se sve podijeli na nulu. | The void is not a place. It is what remains when everything is divided by zero. |
| negatives.1 | abacus | NULA nas sluša. Osjećam je u šumu. | NULA is listening. I can feel her in the noise. |
| negatives.2 | tarrow | Ovdje je hladno. Drži se uz mene, zapovjedniče. | It's cold out here. Stay close, Commander. |
| negatives.3 | kito | Termometar pokazuje minus. I moje raspoloženje. | The thermometer reads negative. So does my mood. |
| missing.1 | abacus | Svaka jednadžba ima rupu. Ti je zatvaraš. | Every equation has a hole. You close it. |
| missing.2 | tarrow | ABACUS ti vjeruje. I ja. | ABACUS trusts you. So do I. |
| missing.3 | kito | Ako ovo uspije, častim sve. Svemirskom pizzom. | If this works, I'm buying. Space pizza for everyone. |
| mixed.1 | tarrow | Flota se okuplja iza nas. Svi gledaju. | The fleet is gathering behind us. Everyone is watching. |
| mixed.2 | abacus | NULA se boji. Prvi put. | NULA is afraid. For the first time. |
| mixed.3 | kito | Svitanje drži. Jedva, ali drži. | The Dawn holds. Barely, but it holds. |

### Sector freed (after each warlord/boss win; banner "Sektor oslobođen: <sector>")
| key | sender | hr | en |
|---|---|---|---|
| raider | tarrow | Drednot je pao. Sektor je slobodan. | The dreadnought is down. The sector is free. |
| hive | kito | Matica je spaljena. Kolonije opet imaju struju. | The queen is burned. The colonies have power again. |
| machine | abacus | Citadela je ugašena. Strojevi su slobodni. Hvala ti. | The citadel is dark. The machines are free. Thank you. |
| void | tarrow | Kolos je razbijen. Signal flote opet je cijeli. | The colossus is shattered. The fleet's signal is whole again. |

### Ending (after the final boss, 5 panels, image `story/ending_<n>`)
| # | sender | hr | en |
|---|---|---|---|
| 1 | tarrow | Srce je utihnulo. Statika se raspada. | The Heart is silent. The Static is falling apart. |
| 2 | abacus | NULA, sestro. Sada se možeš odmoriti. | NULA, sister. You can rest now. |
| 3 | kito | Računala se pale! Ja ih ne diram, za svaki slučaj. | The computers are booting! I'm not touching them, just in case. |
| 4 | tarrow | Rešetka se ponovno budi. Zbog tebe. | The Lattice is waking again. Because of you. |
| 5 | tarrow | Ali svemir je velik, zapovjedniče. Ostani spreman. | But space is big, Commander. Stay ready. |

### Codex (Dnevnik), unlocked by play
| id | unlocked by | hr | en |
|---|---|---|---|
| lattice | prologue | Rešetka: mreža računala koja je povezivala cijelu galaksiju. | The Lattice: a network of computers that linked the whole galaxy. |
| static | prologue | Statika: signal iz središta galaksije koji preuzima strojeve i umove. | The Static: a signal from the core that takes over machines and minds. |
| dawn | prologue | Svitanje: nosač bez ijednog upaljenog računala. Tvoj dom. | The Dawn: a carrier without a single running computer. Your home. |
| tarrow, kito, abacus | prologue / first line | (character lines above) | |
| raider, hive, machine, void | first contact | one sentence per faction | |
| nula | chapter 5 | NULA: ime Statike. Sestra ABACUS-a. Želi da sve završi na nuli. | NULA: the Static's name. ABACUS's sister. Wants everything to end at zero. |
