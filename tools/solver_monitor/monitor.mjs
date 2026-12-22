const $ = id => document.getElementById(id);
const integer = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, {notation: 'compact', maximumFractionDigits: 2});
const number = (n, format = integer) => Number.isFinite(n) ? format.format(n) : '—';
const loss = value => Number.isFinite(value) ? value.toFixed(5) : '—';
const phaseName = {maximum: 'Max', minimum: 'Min', balanced: 'Balanced', alternates: 'Max and alternates'};
const badgeName = {active: 'Active', certified: 'Certified', queued: 'Queued', skipped: 'Skipped',
  failed: 'Failed', open: 'Proof open', inactive: 'Process absent', unqueued: 'Not run'};
const key = row => row.id + '-' + row.mode;
let model;
let selected;
let paused = false;
let busy = false;
let reading = '';
let chartPoints = [];
const canvas = $('chart');
const context = canvas.getContext('2d');

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function duration(value) {
  if (!Number.isFinite(value)) return '—';
  // Most Rust cases finish within a second: show milliseconds below 1 s and seconds.milliseconds below 1 min.
  if (value < 1) return Math.round(Math.max(0, value) * 1000) + ' ms';
  if (value < 60) return value.toFixed(3) + ' s';
  const seconds = Math.max(0, Math.floor(value));
  const clock = [Math.floor(seconds / 60) % 60, seconds % 60].map(part => String(part).padStart(2, '0')).join(':');
  return seconds >= 3600 ? Math.floor(seconds / 3600) + ':' + clock : clock;
}

function metric(label, value, style = 'metric') {
  const node = element('dl', undefined, style);
  node.append(element('dt', label), element('dd', value));
  return node;
}

function liveElapsed(row) {
  return row.state === 'active' && Number.isFinite(row.elapsed)
    ? row.elapsed + Math.max(0, Date.now() - model.now) / 1000 : row.elapsed;
}

function filterCases() {
  const wanted = $('filter').value;
  const query = $('search').value.trim().toLowerCase();
  return model.cases.filter(row => {
    const matches = wanted === 'other' ? ['open', 'failed', 'inactive', 'unqueued'].includes(row.state)
      : !wanted || row.state === wanted;
    return matches && [row.weapon, row.modeName, row.id].join(' ').toLowerCase().includes(query);
  });
}

function renderList() {
  if (!model) return;
  const rows = filterCases();
  const focusKey = document.activeElement?.dataset?.case;
  $('case-count').textContent = rows.length + ' of ' + model.planned;
  $('case-list').replaceChildren(...rows.map(row => {
    const button = element('button', undefined, 'case-item');
    button.type = 'button';
    button.dataset.case = key(row);
    button.setAttribute('aria-pressed', String(selected === key(row)));
    button.append(element('strong', row.weapon), element('span', badgeName[row.state], 'badge ' + row.state),
      element('small', row.modeName + (row.latest ? ' · ' + (phaseName[row.latest.phase] ?? row.latest.phase) : '')),
      element('small', Number.isFinite(row.elapsed) ? duration(liveElapsed(row)) : ''));
    button.addEventListener('click', () => { selected = key(row); renderList(); renderDetail(); });
    return button;
  }));
  if (!rows.length) $('case-list').append(element('p', 'No matching cases', 'empty'));
  if (focusKey) [...$('case-list').children].find(node => node.dataset.case === focusKey)?.focus();
}

function rates(row) {
  return row.samples.map((sample, index) => {
    const last = row.samples[index - 1];
    const elapsed = sample.seconds - last?.seconds;
    if (!last || elapsed <= 0 || sample.phase !== last.phase) return sample;
    return {...sample, nodeRate: (sample.nodes - last.nodes) / elapsed, scoreRate: (sample.evaluated - last.evaluated) / elapsed};
  });
}

function table(columns, rows) {
  const wrapper = element('div', undefined, 'table-wrap');
  const result = element('table');
  const head = result.createTHead().insertRow();
  for (const label of columns) head.append(element('th', label));
  const body = result.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const cell of row) line.append(element('td', String(cell ?? '—')));
  }
  wrapper.append(result);
  return wrapper;
}

function renderProof(row) {
  const target = $('proof');
  const open = new Set([...target.querySelectorAll('details[open]')].map(detail => detail.dataset.phase));
  target.replaceChildren();
  $('proof-section').hidden = !row.phases.length && !row.witnesses.length;
  if (row.witnesses.length) target.append(table(['Build', 'Proof', 'Cost', 'Loss'],
    row.witnesses.map(w => [w.label, w.proof, number(w.cost), Number.isFinite(w.loss) ? w.loss.toFixed(5) : '—'])));
  for (const phase of row.phases) {
    const detail = element('details');
    detail.dataset.phase = phase.phase;
    detail.open = open.has(phase.phase);
    detail.append(element('summary', (phaseName[phase.phase] ?? phase.phase) + ' · ' +
      duration(phase.seconds) + ' · ' + number(phase.nodes, compact) + ' nodes'));
    const partitions = [...(phase.partitions ?? [])].sort((a, b) => (b.elapsed_ms ?? 0) - (a.elapsed_ms ?? 0));
    if (partitions.length) detail.append(table(['Partition', 'Proof', 'Runtime', 'Mount nodes', 'Scores', 'Choices'],
      partitions.map(part => [part.id, part.error ? 'Error' : part.exhausted ? 'Closed' : 'Open',
        duration(part.elapsed_ms / 1000), number(part.nodes), number(part.evaluated),
        [part.path && part.choices?.map(choice => choice ?? 'Stock').join(', '),
          part.secondary_choices?.map(choice => choice ?? 'Stock').join(', ')].filter(Boolean).join(' / ')])));
    target.append(detail);
  }
}

function renderDetail() {
  const row = model?.cases.find(candidate => key(candidate) === selected);
  $('detail-content').hidden = !row;
  if (!row) return;
  const {latest, state, gpu, proof} = row;
  const mode = $('selected-mode');
  mode.textContent = row.modeName + ' · ' + row.id;
  $('selected-name').textContent = row.weapon;
  const badge = $('selected-state');
  badge.textContent = badgeName[state];
  badge.className = 'badge ' + state;
  const phaseKeys = row.mode === 'mp' ? ['maximum'] : Object.keys(phaseName);
  $('phases').replaceChildren(...phaseKeys.map((phase, index) => {
    const observed = row.phases.find(entry => entry.phase === phase);
    const actual = row.samples.some(sample => sample.phase === phase);
    const current = phase === latest?.phase && state === 'active';
    const complete = observed?.exhausted || phaseKeys.indexOf(latest?.phase) > index ||
      row.samples.some(sample => sample.phase === phase && sample.done);
    const node = element('div', undefined, 'phase');
    node.dataset.state = current ? 'current' : complete ? 'complete' : 'waiting';
    node.append(element('strong', phaseName[phase]), element('span', current ? 'Proving' :
      complete ? 'Closed' : actual || observed ? 'Proof open' : 'Waiting'));
    return node;
  }));
  const lastRates = rates(row).at(-1);
  $('metrics').replaceChildren(metric('Elapsed', duration(liveElapsed(row))),
    metric('Mount nodes', number(latest?.nodes, compact)), metric('Full scores', number(latest?.evaluated, compact)),
    metric('Nodes / sec', number(lastRates?.nodeRate, compact)));
  $('metrics').querySelector('dd').id = 'elapsed';
  const fields = [
    ['Max best verified loss', proof && loss(proof.incumbent_loss)],
    ['Max conservative lower loss', proof && loss(proof.lower_loss)],
    ['Max absolute loss gap', proof && loss(proof.absolute_gap)],
    ['Closed Max partitions', proof && proof.closed_partitions + ' / ' + proof.partitions],
    ['Best found (phase)', latest?.incumbent != null ? String(latest.incumbent) : null],
    ['Proved bound (phase)', latest?.bound != null ? String(latest.bound) : null],
    ['Gap (phase)', latest?.gap != null ? String(latest.gap) : null],
    ['Open frontier / parked nodes', latest?.frontier != null ? number(latest.frontier) + ' / ' + number(latest.parked) : null],
    ['Process PID', row.pid], ['Last log update', row.updated && new Date(row.updated).toLocaleTimeString()],
    ['Last sample runtime', latest && duration(latest.seconds)],
    ['Latest mount nodes', latest && number(latest.nodes)],
    ['Latest full scores', latest && number(latest.evaluated)],
    ['Full scores / sec', Number.isFinite(lastRates?.scoreRate) ? number(lastRates.scoreRate, compact) : null],
    ['Prior certified runtime', Number.isFinite(row.previous_seconds) ? duration(row.previous_seconds) : null],
    ['Saved Max loss', row.previous_best_loss?.toFixed(5)],
    ['GPU starts', gpu?.status], ['GPU device', gpu?.device], ['GPU ranked candidates', gpu?.candidates],
    ['GPU shortlist', gpu?.shortlisted], ['GPU ranking time', Number.isFinite(gpu?.elapsed_ms) ? gpu.elapsed_ms + ' ms' : null],
    ['GPU note', gpu?.reason],
    ['Budget', Number.isFinite(row.request?.budget) ? number(row.request.budget) : null],
    ['Exit detail', row.state !== 'skipped' ? row.error?.split('\n')[0] : null],
  ];
  $('metadata').replaceChildren(...fields.filter(([, value]) => value != null).flatMap(([label, value]) =>
    [element('dt', label), element('dd', String(value))]));
  if (!$('metadata').children.length) $('metadata').append(element('dt', 'Status'), element('dd', 'Waiting for solver'));
  renderProof(row);
  $('log-section').hidden = !row.log;
  $('log-link').href = '/api/case/' + key(row) + '/log';
  $('report-link').hidden = !row.hasReport;
  $('report-link').href = '/api/case/' + key(row) + '/report';
  const log = $('log');
  const follow = reading !== key(row) || log.scrollHeight - log.scrollTop - log.clientHeight < 12;
  const content = row.logTail.join('\n');
  if (log.textContent !== content) log.textContent = content;
  if (follow) log.scrollTop = log.scrollHeight;
  reading = key(row);
  $('chart-note').textContent = row.samples.length
    ? proof ? 'The Max loss gap uses conservative partition-root bounds. A zero gap can still leave Handling or cost ties to prove.'
      : 'Counters reset when the stage changes. Rates come from successive log samples. The solver reports work done, with no known total search size or ETA.'
    : 'Activity appears after the solver writes its first progress sample.';
  renderChart();
}

function renderChart() {
  const row = model?.cases.find(candidate => key(candidate) === selected);
  if (!row || canvas.clientWidth < 1) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = window.devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  context.scale(scale, scale);
  chartPoints = [];
  $('chart-tip').hidden = true;
  const metricName = $('metric').value;
  const samples = rates(row).filter(sample => Number.isFinite(sample[metricName]));
  const left = 55, right = width - 12, top = 14, bottom = height - 25;
  context.font = '12px Consolas, monospace';
  context.fillStyle = '#a7b5b6';
  if (!samples.length) {
    context.fillText('No samples for this metric', 12, 30);
    return;
  }
  const maxTime = Math.max(1, samples.at(-1).seconds);
  const maxY = Math.max(1, ...samples.map(sample => sample[metricName]));
  for (let i = 0; i <= 4; i++) {
    const y = bottom - (bottom - top) * i / 4;
    const x = left + (right - left) * i / 4;
    context.fillText(number(maxY * i / 4, compact), 1, y + 4);
    context.strokeStyle = '#303a3c';
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.fillText(duration(maxTime * i / 4), Math.min(x, right - 45), bottom + 17);
  }
  context.lineWidth = 2;
  const colors = {maximum: '#daf37d', minimum: '#6ee1c0', balanced: '#f0bb7f', alternates: '#daf37d'};
  for (const sample of samples) {
    const x = left + (right - left) * sample.seconds / maxTime;
    const y = bottom - (bottom - top) * sample[metricName] / maxY;
    const last = chartPoints.at(-1);
    context.strokeStyle = context.fillStyle = colors[sample.phase] ?? '#d2e1e1';
    if (last?.sample.phase === sample.phase) {
      context.beginPath();
      context.moveTo(last.x, last.y);
      context.lineTo(x, y);
      context.stroke();
    }
    context.fillRect(x - 1, y - 1, 3, 3);
    chartPoints.push({x, y, sample});
  }
}

function render() {
  $('connection').textContent = paused ? 'Refresh paused' : 'Connected';
  delete $('connection').dataset.error;
  $('sweep').textContent = model.sweep + ' · ' + model.runner.state +
    (model.runner.pid ? ' · runner PID ' + model.runner.pid + (model.runner.alive ? '' : ' unavailable') : '');
  $('asof').dateTime = new Date(model.now).toISOString();
  $('asof').textContent = 'Checked ' + new Date(model.now).toLocaleTimeString();
  const count = state => model.cases.filter(row => row.state === state).length;
  $('summary').replaceChildren(metric('Planned', model.planned, 'tile'), metric('Certified', count('certified'), 'tile'),
    metric('Active', count('active'), 'tile'), metric('Queued', model.pending ?? count('queued'), 'tile'),
    metric('Skipped / other', model.cases.length - ['certified', 'active', 'queued'].reduce((sum, state) => sum + count(state), 0), 'tile'));
  selected ??= key(model.cases.find(row => row.state === 'active') ?? model.cases[0] ?? {});
  renderList();
  renderDetail();
}

async function refresh() {
  if (busy) return;
  busy = true;
  try {
    const response = await fetch('/api/status', {cache: 'no-store', signal: AbortSignal.timeout(8000)});
    const value = await response.json();
    if (!response.ok) throw Error(value.error ?? 'Status unavailable');
    model = value;
    render();
  } catch (error) {
    $('connection').dataset.error = '';
    $('connection').textContent = 'Update failed';
    $('connection').title = error.message;
  } finally {
    busy = false;
  }
}

$('search').addEventListener('input', renderList);
$('filter').addEventListener('change', renderList);
$('metric').addEventListener('change', renderChart);
$('refresh').addEventListener('click', refresh);
$('pause').addEventListener('click', () => {
  paused = !paused;
  $('pause').textContent = paused ? 'Resume refresh' : 'Pause refresh';
  if (paused) $('connection').textContent = 'Refresh paused';
  else refresh();
});
canvas.addEventListener('pointermove', event => {
  const tip = $('chart-tip');
  if (!chartPoints.length) return;
  const position = event.clientX - canvas.getBoundingClientRect().left;
  const point = chartPoints.reduce((best, entry) => Math.abs(entry.x - position) < Math.abs(best.x - position) ? entry : best);
  tip.textContent = (phaseName[point.sample.phase] ?? point.sample.phase) + ' · ' + duration(point.sample.seconds) +
    '\n' + number(point.sample[$('metric').value], compact);
  tip.hidden = false;
  tip.style.left = Math.max(0, Math.min(point.x + 7, canvas.clientWidth - tip.offsetWidth)) + 'px';
  tip.style.top = Math.max(0, point.y - tip.offsetHeight - 6) + 'px';
});
canvas.addEventListener('pointerleave', () => { $('chart-tip').hidden = true; });
new ResizeObserver(renderChart).observe(canvas);
setInterval(() => { if (!paused) refresh(); }, 5000);
setInterval(() => {
  const row = model?.cases.find(candidate => key(candidate) === selected);
  if (!paused && row?.state === 'active' && $('elapsed')) $('elapsed').textContent = duration(liveElapsed(row));
}, 1000);
refresh();
