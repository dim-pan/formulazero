// npm run netbench [-- --quick] [--only p2p-50,launch] [--json out.json] [--ablate] [--trace out.csv]
// Prints how far each client draws the other car from where it truly is, per scenario (worse direction of the two).
// --ablate reruns each scenario with one estimator made perfect at a time (bench-only), to show what each contributes.
// --trace writes both clients' clock estimators and errors every 100 ms (first scenario only).
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { runScenario, type Result, type Scenario } from './bench';
import { worst, type ViewStats } from './metrics';
import { SCENARIOS, quick } from './scenarios';

const { values: arg } = parseArgs({
  options: {
    quick: { type: 'boolean', default: false }, only: { type: 'string' }, json: { type: 'string' },
    ablate: { type: 'boolean', default: false }, trace: { type: 'string' },
  },
});
const only = arg.only?.split(',');
const list = SCENARIOS.filter((s) => !only || only.includes(s.name)).map((s) => (arg.quick ? quick(s) : s));
if (!list.length) throw new Error(`no scenario matches ${arg.only}; have ${SCENARIOS.map((s) => s.name).join(', ')}`);

const run = (s: Scenario, tag = '') => {
  process.stderr.write(`${s.name}${tag} (${s.seconds} s)... `);
  const r = runScenario(s);
  process.stderr.write(`${(r.runMs / 1000).toFixed(1)} s\n`);
  return r;
};
if (arg.trace) list[0] = { ...list[0], traceEveryMs: 100 };
const results: Result[] = list.map((s) => run(s));
if (arg.trace) {
  const rows = results[0].trace;
  const cols = Object.keys(rows[0] ?? {}) as (keyof (typeof rows)[number])[];
  writeFileSync(arg.trace, [cols.join(','), ...rows.map((r) => cols.map((c) => (typeof r[c] === 'number' ? +(r[c] as number).toFixed(3) : r[c])).join(','))].join('\n'));
  process.stderr.write(`trace of ${list[0].name}: ${rows.length} rows -> ${arg.trace}\n`);
}

const cm = (m: number) => (Number.isFinite(m) ? String(Math.round(m * 100)) : '-');
const n1 = (x: number, digits = 1) => (Number.isFinite(x) ? x.toFixed(digits) : '-');
const SOURCES = ['timing', 'model', 'stale', 'smoothing'] as const;
const mainSource = (r: Result) => SOURCES.reduce((a, b) => (worst(r, (v) => v.parts[b]) > worst(r, (v) => v.parts[a]) ? b : a));

const rows = results.map((r) => [
  r.scenario.name,
  `${cm(worst(r, (v) => v.along.p50))}/${cm(worst(r, (v) => v.along.p95))}/${cm(worst(r, (v) => v.along.max))}`,
  `${cm(worst(r, (v) => v.lateral.p95))}/${cm(worst(r, (v) => v.lateral.max))}`,
  cm(worst(r, (v) => Math.abs(v.alongBias))),
  n1(worst(r, (v) => v.wobble * 100)),
  n1(worst(r, (v) => v.reversalsPerMin)),
  n1(worst(r, (v) => v.jumpsPerMin)),
  n1(worst(r, (v) => v.offPct), 2),
  n1(worst(r, (v) => v.cappedPct)),
  `${n1(worst(r, (v) => v.timingMs.p50))}/${n1(worst(r, (v) => v.timingMs.p95))}`,
  SOURCES.map((k) => cm(worst(r, (v) => v.parts[k]))).join('/'),
  mainSource(r),
  String(Math.max(r.aSeesB.switches, r.bSeesA.switches)),
]);
const head = ['scenario', 'along p50/p95/max cm', 'lat p95/max cm', 'bias cm', 'wobble cm', 'rev/min', 'jumps/min', '>3 m %', 'capped %', 'timing p50/p95 ms', 'rms timing/model/stale/smooth cm', 'main source', 'switches'];
printTable(head, rows);

console.log('\nTiming estimators, ms (mean / rms; + = ahead of the truth), worse direction. Surge: how fast the timing error slides,');
console.log('as along-track speed. Path gap: server-path timing minus direct-path timing while on the direct link (a switch moves the car by it).');
printTable(['scenario', 'viewer clock', 'update stamp', 'surge cm/s', 'path gap ms', 'switch jump rms cm', 'direct %', 'hidden %'], results.map((r) => {
  const pick = (f: (v: ViewStats) => number) => (Math.abs(f(r.aSeesB)) >= Math.abs(f(r.bSeesA)) ? r.aSeesB : r.bSeesA);
  const c = pick((v) => v.clockErr.rms), s = pick((v) => v.stampErr.rms), g = pick((v) => v.pathGap.rms || 0);
  return [r.scenario.name, `${n1(c.clockErr.mean)} / ${n1(c.clockErr.rms)}`, `${n1(s.stampErr.mean)} / ${n1(s.stampErr.rms)}`,
    cm(worst(r, (v) => v.surge)), `${n1(g.pathGap.mean)} / ${n1(g.pathGap.rms)}`, cm(worst(r, (v) => v.pathGap.metres || 0)),
    n1(Math.min(r.aSeesB.directPct, r.bSeesA.directPct)), n1(worst(r, (v) => v.hiddenPct))];
}));

const withContacts = results.filter((r) => r.scenario.contact);
if (withContacts.length) {
  console.log('\nContacts (episodes after warm-up; true = the real cars overlapping):');
  printTable(['scenario', 'A felt', 'B felt', 'true', 'both', 'one-sided', 'start gap p50/max ms'], withContacts.map((r) => {
    const c = r.contacts;
    return [r.scenario.name, String(c.a), String(c.b), String(c.truth), String(c.matched), String(c.oneSided), `${n1(c.startGapMs.p50)}/${n1(c.startGapMs.max)}`];
  }));
}

if (arg.ablate) {
  const variants: [string, Scenario['ideal']][] = [
    ['exact link RTT', { linkRtt: true }], ['ideal sender clock', { senderClock: true }], ['ideal viewer clock', { viewerClock: true }],
    ['all three ideal', { linkRtt: true, senderClock: true, viewerClock: true }],
  ];
  const rowsOf = (name: string, label: string, r: Result, base?: Result) => {
    const d = (f: (v: ViewStats) => number) => (base ? ` (${cm(worst(r, f) - worst(base, f))})` : '');
    return [name, label, cm(worst(r, (v) => v.along.p95)) + d((v) => v.along.p95), cm(worst(r, (v) => Math.abs(v.alongBias))),
      n1(worst(r, (v) => v.wobble * 100)), n1(worst(r, (v) => v.reversalsPerMin)), cm(worst(r, (v) => v.surge)) + d((v) => v.surge),
      cm(worst(r, (v) => v.parts.timing)) + d((v) => v.parts.timing)];
  };
  const out: string[][] = [];
  for (const r of results) {
    out.push(rowsOf(r.scenario.name, 'real code', r));
    for (const [label, ideal] of variants) out.push(rowsOf('', label, run({ ...r.scenario, ideal, traceEveryMs: 0 }, ` [${label}]`), r));
  }
  console.log('\nWhat each estimator contributes: the same run with one made perfect (bench-only), change vs the real code in brackets (cm, cm/s):');
  printTable(['scenario', 'variant', 'along p95 cm', 'bias cm', 'wobble cm', 'rev/min', 'surge cm/s', 'rms timing cm'], out);
}

const w = results.reduce((a, b) => (worst(b, (v) => v.along.p95) > worst(a, (v) => v.along.p95) ? b : a));
console.log(`\nWorst: ${w.scenario.name} (${w.scenario.about}): along p95 ${cm(worst(w, (v) => v.along.p95))} cm, max ${cm(worst(w, (v) => v.along.max))} cm; main error source: ${mainSource(w)}.`);
if (arg.json) writeFileSync(arg.json, JSON.stringify(results, null, 1));

function printTable(h: string[], body: string[][]): void {
  const widths = h.map((x, i) => Math.max(x.length, ...body.map((r) => r[i].length)));
  const line = (r: string[]) => `| ${r.map((x, i) => (i ? x.padStart(widths[i]) : x.padEnd(widths[i]))).join(' | ')} |`;
  console.log(line(h));
  console.log(`|${widths.map((x, i) => (i ? `${'-'.repeat(x + 1)}:` : `:${'-'.repeat(x + 1)}`)).join('|')}|`);
  for (const r of body) console.log(line(r));
}
