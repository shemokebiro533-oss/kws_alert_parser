// Run: node tests.js   (writes tests_out.json used by the report)
const fs = require('fs');
const { NLPEngine, AlertClusterer } = require('./NLPEngine.js');
const { InferenceEngine } = require('./InferenceEngine.js');
const kb = JSON.parse(fs.readFileSync(__dirname + '/kb.json', 'utf8'));
const nlp = new NLPEngine(kb), inf = new InferenceEngine(kb.rules, { threshold: kb.meta.dispatchThreshold });
const cl = new AlertClusterer();

const cases = [
  { id: 'TC01', text: '5 elephants broke the fence at Mutara Gate', species: ['elephant'], herd: 5, sector: 'mutara', yes: ['FENCE', 'RANGER'], no: ['AERIAL', 'MEDEVAC'], pri: 'P2' },
  { id: 'TC02', text: 'Ndovu 5 wamevunja uzio Mutara gate', species: ['elephant'], herd: 5, sector: 'mutara', dup: true, no: ['RANGER', 'AERIAL', 'MEDEVAC', 'FENCE'] },
  { id: 'TC03', text: 'Lion killed 3 goats at Naro Moru gate, no one hurt', species: ['lion'], herd: 1, sector: 'naromoru', yes: ['RANGER', 'LIAISON'], no: ['MEDEVAC', 'AERIAL'], inj: false, neg: true, pri: 'P3' },
  { id: 'TC04', text: 'URGENT!! Farmer mauled by lion near Mtito Andei gate at night 2am', species: ['lion'], sector: 'mtitoandei', yes: ['MEDEVAC', 'AERIAL', 'RANGER'], inj: true, pri: 'P1' },
  { id: 'TC05', text: 'Fasta! mbogi ya ndovu imevunja uzio Mweiga, mtu amejeruhiwa', species: ['elephant'], sector: 'mweiga', yes: ['MEDEVAC', 'AERIAL', 'RANGER', 'FENCE'], inj: true, pri: 'P1', lang: 'Kiswahili+Sheng' },
  { id: 'TC06', text: 'Ndovu 12 wameingia shamba la mahindi karibu na Lumo, tafadhali haraka', species: ['elephant'], herd: 12, sector: 'lumo', yes: ['RANGER', 'LIAISON', 'AERIAL'], no: ['MEDEVAC'] },
  { id: 'TC07', text: 'Elephant calf trapped in a snare at Kamboyo gate', species: ['elephant'], sector: 'kamboyo', yes: ['VET'], inj: false },
  { id: 'TC08', text: 'Fisi wameshambulia mbuzi 4 Rumuruti, hakuna majeruhi', species: ['hyena'], sector: 'rumuruti', yes: ['LIAISON'], no: ['MEDEVAC', 'AERIAL', 'RANGER'], neg: true, pri: 'P4' },
  { id: 'TC09', text: 'Man killed by buffalo at Sangare Gate', species: ['buffalo'], sector: 'sangare', yes: ['MEDEVAC', 'AERIAL', 'RANGER'], inj: true, pri: 'P1' },
  { id: 'TC10', text: 'elephnts raiding maize at Mweiga', species: ['elephant'], sector: 'mweiga', yes: ['LIAISON'], note: 'typo tolerance' },
  { id: 'TC11', text: 'Twelve elephants raiding crops, no injuries reported, Sangare sector', species: ['elephant'], herd: 12, sector: 'sangare', yes: ['AERIAL', 'LIAISON'], no: ['MEDEVAC'], neg: true },
  { id: 'TC12', text: 'Simba ametoka na kuua ng\'ombe 2 Ol Pejeta gate usiku', species: ['lion'], sector: 'olpejeta', yes: ['RANGER', 'LIAISON'] }
];

let pass = 0, out = [];
for (const c of cases) {
  const a = nlp.analyze(c.text), f = nlp.facts(a), d = cl.check(a, c.id); f.duplicate = +d.dup;
  const r = inf.run(f), sel = r.selected.map(s => s.unit), errs = [];
  const chk = (ok, m) => { if (!ok) errs.push(m); };
  chk(JSON.stringify(a.species) === JSON.stringify(c.species), 'species ' + a.species);
  if (c.herd) chk(a.herdSize === c.herd, 'herd ' + a.herdSize);
  if (c.sector) chk(a.sector && a.sector.id === c.sector, 'sector ' + (a.sector && a.sector.id));
  if (c.inj !== undefined) chk(a.injury === c.inj, 'injury ' + a.injury);
  if (c.neg) chk(a.negInj, 'negation not detected');
  if (c.lang) chk(a.lang.includes('Kiswahili') && a.lang.includes('Sheng'), 'lang ' + a.lang);
  chk(!!c.dup === d.dup, 'dup ' + d.dup + ' cos=' + d.cos.toFixed(2));
  (c.yes || []).forEach(u => chk(sel.includes(u), 'missing ' + u));
  (c.no || []).forEach(u => chk(!sel.includes(u), 'unexpected ' + u));
  if (c.pri) chk(r.priority === c.pri, 'priority ' + r.priority);
  if (!errs.length) pass++;
  console.log(`${errs.length ? 'FAIL' : 'PASS'} ${c.id} [${a.lang}] ${r.priority} -> ${sel.join(',') || '(none)'} | rules fired ${r.trace.length}${errs.length ? ' | ' + errs.join('; ') : ''}`);
  out.push({ id: c.id, text: c.text, lang: a.lang, species: a.species.join(','), herd: a.herdSize, sector: a.sector ? a.sector.name : '-', injury: a.injury ? 'yes' : a.negInj ? 'negated' : 'no',
    dup: d.dup ? `yes (cos ${d.cos.toFixed(2)}, jac ${d.jac.toFixed(2)})` : 'no', priority: r.priority, dispatch: sel.map(u => `${u} ${r.wm['dispatch_' + u].toFixed(2)}`).join(', ') || 'none', fired: r.trace.map(t => t.id).join(' '), ok: !errs.length });
}
// rule-base sanity checks
const ids = new Set(kb.rules.map(r => r.id));
console.log(`\nRules: ${kb.rules.length} (unique ids: ${ids.size}), all CFs in [-1,1]: ${kb.rules.every(r => r.cf >= -1 && r.cf <= 1)}`);
fs.writeFileSync(__dirname + '/tests_out.json', JSON.stringify(out, null, 1));
console.log(`${pass}/${cases.length} passed`); process.exit(pass === cases.length && kb.rules.length >= 25 ? 0 : 1);
