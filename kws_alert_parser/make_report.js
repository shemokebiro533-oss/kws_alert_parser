const fs=require('fs');const kb=JSON.parse(fs.readFileSync('kb.json','utf8'));const T=JSON.parse(fs.readFileSync('tests_out.json','utf8'));
const L=kb.lexicon,cnt=o=>Object.values(o).reduce((s,v)=>s+v.length,0);
const lexN=cnt(L.species)+['injury','fatality','distress','crop','livestock','fence','night','human','herd','negator'].reduce((s,k)=>s+L[k].length,0)+Object.keys(L.urgency).length+Object.keys(L.numbers).length;
const code=f=>'```js\n'+fs.readFileSync(f,'utf8').trim()+'\n```\n';
let md=`---
title: "COM 316 Assignment 2 (Group B) - Case Study B8: KWS Human-Wildlife Conflict Alert Parser"
subtitle: "Client-side NLP and Spatial Expert System with Explainable 3D HUD (A-Frame + ES6 JavaScript)"
---

**Institution:** Karatina University, School of Computing and Informatics  **Lecturer:** Dr. Thomas K. Njoroge  
**Group Leader:** [Name - Reg No]  **Members:** [Name - Reg No], [Name - Reg No], [Name - Reg No]

# 1. Problem Analysis

Rangers and community scouts in the Tsavo, Laikipia and Nyeri corridors report elephant crop-raiding, predator livestock attacks and fence breaches by SMS. Messages are short, informal, misspelt and code-mixed (English, Kiswahili, Sheng), and several people often report the same incident. Controllers must decide quickly which units to send (aerial, veterinary, fence-repair, ranger, medevac, community liaison) without redundant deployments.

The system therefore must: (1) extract species, herd size, sector/gate, human-injury indicators and incident type from noisy text; (2) handle negation ("no one hurt", "hakuna majeruhi"); (3) detect duplicate reports; (4) reason with uncertainty to prioritise (P1-P4) and select units; (5) show the reasoning visibly in 3D. Everything runs in the browser with no cloud NLP API.

# 2. Lexical / Syntactic Pipeline (NLPEngine.js)

| Stage | Method |
|---|---|
| Tokenisation | Lower-casing, apostrophe normalisation (ng'ombe to ngombe), regex tokens for words, digits, times (2am, 02:00) and "!" |
| Stop-word filtering | Separate English and Kiswahili stop lists in kb.json; gate/sector/geti treated as stop words |
| Stemming / lemmatisation | English suffix stripping (ies, sses, ing, ed, ly, plural s) plus Kiswahili subject/tense prefix stripping (wa-me-vunja to vunja). Every lexicon variant is indexed by surface form and by stem; both map to one canonical key (ndovu, tembo, jumbo, elephants all give elephant) |
| Typo tolerance | Edit distance 1 for tokens of 6+ characters (elephnts matches elephants) |
| Coarse POS | Lexicon-driven (NOUN, ADJ, VERB, NEG, NUM, ADV, FUNC, PUNCT) |
| NER | Gazetteers and rules: SPECIES, HERD (digit or word numbers in English/Kiswahili, herd words such as kundi and mbogi, plural fallback), SECTOR (multi-word gazetteer, BIO tags), INJURY / FATALITY / ANIMAL_DISTRESS, INCIDENT (crop, livestock, fence), TIME (night detection) |
| Negation and valence | Negator within 3 tokens before an injury cue marks it negated. Context disambiguation: a death or injury word counts as a human casualty only near a human word; "killed 3 goats" is not a fatality; an injured animal becomes ANIMAL_DISTRESS (vet) |
| Fuzzy sets | herd_large = clamp((n-3)/7), herd_small = clamp((6-n)/4), urgency = clamp(sum of lexical weights + 0.1 per "!") |
| Duplicate clustering | TF-IDF cosine (threshold 0.55) OR Jaccard (0.5) over canonical terms, constrained to same sector and overlapping species. Cross-language duplicates match because terms are canonical keys |

The lexicon holds ${lexN} entries. Sheng/Kiswahili entries are a starter set and are easy to extend live (see 6).

# 3. Knowledge Base Design (kb.json)

kb.json holds the lexicon, the sector gazetteer (9 gates/sectors, hotspot flags), the map (fence polygon, outposts, unit bases) and **${kb.rules.length} production rules** with CF in [-1, 1]. Condition grammar: \`name\`, \`!name\`, \`name>=0.7\`. A rule's strength is CF x min(antecedent degrees), so fuzzy memberships act as fuzzy AND. Threat rules (T, salience 10) derive hypotheses threat_low/medium/high/critical; duplicate rules (D16-D21, salience 5) suppress deployment with negative CF; dispatch rules (D, salience 0) conclude dispatch_UNIT. A unit is dispatched when its combined CF is at least ${kb.meta.dispatchThreshold}. Priority: P1 if critical >= 0.6, P2 if high >= 0.5, P3 if medium >= 0.5, else P4.

| ID | Rule (IF ... THEN) | CF |
|---|---|---|
${kb.rules.map(r=>`| ${r.id} | ${r.if.join(' AND ')} => ${r.then} | ${r.cf} |`).join('\n')}

# 4. Inference Architecture (InferenceEngine.js)

\`\`\`
SMS -> NLPEngine.analyze -> facts() --+--> AlertClusterer (duplicate flag)
                                      v
                    InferenceEngine.run (forward chaining)
        MATCH -> CONFLICT RESOLUTION -> ACT (CF combine) -> repeat
                                      v
        {priority, dispatch units, trace}  --> app.js bridge
                                      v
   A-Frame: threat-marker, patrol-unit, kws-map (fence breach), xai-hud
\`\`\`

* **Forward chaining with refraction:** each cycle builds the conflict set of unfired rules whose conditions hold; the chosen rule fires once.
* **Conflict resolution order:** salience, then specificity (number of conditions), then |CF|, then rule order. The conflict set is recorded in every trace step.
* **CF combination (MYCIN):** same sign a+b(1-a); both negative a+b(1+a); mixed (a+b)/(1-min(|a|,|b|)). Negative rules (e.g. D12, D13, D16-D21) lower or veto a unit.
* The engine has no A-Frame dependency; NLPEngine, InferenceEngine and the 3D layer communicate only through plain objects and events (kb-ready, xai, unit-arrived).

# 5. 3D Bridge and Explainable HUD

Custom components: **kws-map** (procedural terrain with height-coloured vertices, electric-fence perimeter, gates/sectors with hotspot rings, ranger outposts, unit bases; breach() turns the nearest fence segment red and flashing, repair() restores it), **threat-marker** (species-coloured herd spheres, pulsing priority ring and beam, duplicate flash, resolve), **patrol-unit** (ground vehicles follow terrain; aerial units fly an arc with a spinning rotor; emits unit-arrived), **xai-hud** (three floating panels: tokens/POS/NER, fired rule chain with CF arithmetic, decision with duplicate scores; press H to toggle), **billboard** (labels face the camera). A 3D kiosk shows the last SMS decision. A text console supports typing, preset alerts and browser speech input.

# 6. User Manual

1. Open the folder in a browser by double-clicking index.html (kb.js is the offline copy of kb.json) or run \`python3 -m http.server\` and open http://localhost:8000. A-Frame is bundled locally, so no internet is needed.
2. Choose a sample alert or type an SMS and press Send. Watch the marker spawn at the gate, units drive/fly from their bases, the HUD update, and the marker turn green when units arrive.
3. Send "5 elephants broke the fence at Mutara Gate" then "Ndovu 5 wamevunja uzio Mutara gate": the second is flagged as a duplicate and no unit is sent.
4. Controls: WASD fly, drag to look, H toggles the 3D HUD, "Explain" shows the same trace as text.
5. **Viva live edits:** in "Live KB editor", add a term (category species, key elephant, term "mdosi|sh") or set a rule CF (e.g. D02 to 0.3), then resend an SMS and explain the changed trace.
6. Run \`node tests.js\` for the automated test suite. Re-create kb.js after editing kb.json: \`node -e "require('fs').writeFileSync('kb.js','window.KB_FALLBACK='+JSON.stringify(require('./kb.json'))+';')"\`.

# 7. Test Cases (automated results, node tests.js)

| ID | SMS | Language | Priority | Duplicate | Dispatch (CF) | Pass |
|---|---|---|---|---|---|---|
${T.map(t=>`| ${t.id} | ${t.text.replace(/\|/g,'/')} | ${t.lang} | ${t.priority} | ${t.dup} | ${t.dispatch} | ${t.ok?'PASS':'FAIL'} |`).join('\n')}

Covered: English, Kiswahili, Sheng and mixed input; negation (TC03, TC08, TC11); typo (TC10); cross-language duplicate (TC02); animal distress to vet (TC07); human fatality (TC09); CF veto of medevac/aerial; fuzzy herd size and urgency. ${T.filter(t=>t.ok).length}/${T.length} pass, and the rule base is checked for >= 25 rules with CF in [-1, 1].

# 8. Limitations

Lexicon coverage of Sheng is limited and should be grown from real ranger SMS; locatives (shambani) need listing explicitly; the 3D scene is stylised, not surveyed GIS; duplicate thresholds should be tuned on real traffic. The 3D layer was verified at code level and through a scripted DOM run; the team should open it in a WebGL browser before the demonstration.

# Appendix A: kb.json

\`\`\`json
${fs.readFileSync('kb.json','utf8').trim()}
\`\`\`

# Appendix B: NLPEngine.js
${code('NLPEngine.js')}
# Appendix C: InferenceEngine.js
${code('InferenceEngine.js')}
# Appendix D: components.js
${code('components.js')}
# Appendix E: app.js
${code('app.js')}
# Appendix F: index.html

\`\`\`html
${fs.readFileSync('index.html','utf8').trim()}
\`\`\`

# Appendix G: tests.js
${code('tests.js')}`;
fs.writeFileSync('REPORT.md',md);
