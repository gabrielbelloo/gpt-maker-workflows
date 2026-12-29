// Testes (mock) da planilha e da fila de aprovação: workflows/core/src/sheets.js, approvals.js e a linha semanal de
// workflows/estrategico/src/credits-sheet.js. O Google é simulado por testes-google-falso.js; dados fictícios.
// Uso: node --test tests/workflows/sheets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../../workflows/core/src/sheets.js');
const P = require('../../workflows/core/src/approvals.js');
const C = require('../../workflows/estrategico/src/credits.js');
const { creditSheetWrite } = require('../../workflows/estrategico/src/credits-sheet.js');
const { fakeGoogle } = require('../../workflows/core/src/testes-google-falso.js');

const ID = 'planilha-ficticia-0001';
const ROW = { status: 'active', config: { sheets: { spreadsheet_id: ID } } };
const WS = 'WS1';

// Mesma sequência do workflow SAIDA | SHEETS.
function run(google, input, row = ROW) {
  const call = (state) => { const r = fakeGoogle(google.state, state.request); google.state = r.state; google.calls += 1; return r.response; };
  let s = S.sheetPrepare(input, row);
  if (s.next === 'request') s = S.sheetLocate(s, call(s));
  if (s.next === 'rows') s = S.sheetPlan(s, call(s));
  else if (s.next === 'plan') s = S.sheetPlan(s, null);
  if (s.next === 'write') { google.last = s.request.body.requests; s = S.sheetWritten(s, call(s)); }
  return S.sheetResult(s);
}
const google = (extra) => ({ state: { id: ID, sheets: [], ...extra }, calls: 0 });
const approvals = (g) => g.state.sheets.find((s) => s.sheetId === 1000001);
const col = (key) => S.SHEET_TABS.approvals.columns.findIndex((c) => c.key === key);
const set = (g, line, key, v) => { const r = approvals(g).rows[line]; while (r.length <= col(key)) r.push({}); r[col(key)] = { ...r[col(key)], v }; };
const get = (g, line, key) => (approvals(g).rows[line]?.[col(key)] || {}).v ?? '';

const action = (id, extra) => ({ action_id: id, check: `abcdef0${id}`, action_type: 'send_message', status: 'pending_approval', overdue: false,
  created_at: '2026-12-29T12:00:00Z', expires_at: '2027-01-01T12:00:00Z', body: { message: `Olá, mensagem ${id}\nsegunda linha` }, contact_name: 'Cliente Ficticio', chat_tail: '0001', ...extra });

// Mesma sequência do APROVACAO | LEITURA, com o banco simulado (só a decisão válida muda o status).
function cycle(g, actions) {
  const read = run(g, { workspace_id: WS, tab: 'approvals', mode: 'read' });
  if (!read.ok) return { read };
  const ev = P.evaluateApprovals(WS, read.rows, actions);
  const applied = ev.decisions.map((d) => {
    const a = actions.find((x) => x.action_id === d.action_id);
    const why = d.check !== a.check ? 'check_mismatch' : a.status !== 'pending_approval' ? `not_pending:${a.status}` : a.overdue ? 'expired' : null;
    if (!why) Object.assign(a, { status: d.decision === 'approve' ? 'approved' : 'rejected', approved_by: d.approver });
    return { action_id: String(d.action_id), workspace_id: WS, ignored_reason: why };
  });
  const write = run(g, P.approvalWrite(WS, ev, actions, applied));
  return { read, ev, applied, write };
}

test('primeira gravação cria a aba, com cabeçalho, lista de decisões e proteção com aviso; repetir não muda nada', () => {
  const g = google();
  const a = [action(1), action(2)];
  const r = cycle(g, a).write;
  assert.deepEqual([r.ok, r.created_tab, r.appended, r.updated, r.deleted], [true, true, 2, 0, 0]);
  assert.deepEqual(approvals(g).rows[0].map((c) => c.v), S.SHEET_TABS.approvals.columns.map((c) => c.header));
  assert.equal(get(g, 1, 'conteudo'), 'Olá, mensagem 1\nsegunda linha', 'quem aprova vê a mensagem inteira');
  assert.equal(get(g, 1, 'destino'), 'Cliente Ficticio (final 0001)');
  assert.equal(get(g, 1, 'criada_em'), '29/12/2026 09:00');
  assert.deepEqual(approvals(g).rows[1][col('decisao')].options, ['APROVAR', 'REJEITAR']);
  assert.ok(g.last.some((q) => q.addProtectedRange && q.addProtectedRange.protectedRange.warningOnly === true));
  const calls = g.calls;
  const again = cycle(g, a).write;
  assert.deepEqual([again.appended, again.updated, again.deleted, again.created_tab], [0, 0, 0, false]);
  assert.equal(g.calls - calls, 4, 'sem diferença: só leituras');
  assert.equal(g.state.writes, 1);
});

test('decisão válida é aplicada uma vez, mesmo lida várias vezes', () => {
  const g = google();
  const a = [action(1), action(2)];
  cycle(g, a);
  set(g, 1, 'decisao', 'APROVAR'); set(g, 1, 'responsavel', 'Pessoa Teste'); set(g, 1, 'observacao', 'ok');
  set(g, 2, 'decisao', 'REJEITAR'); set(g, 2, 'responsavel', 'Pessoa Teste');
  const one = cycle(g, a);
  assert.deepEqual(one.ev.decisions.map((d) => [d.action_id, d.decision, d.approver, d.note]), [[1, 'approve', 'Pessoa Teste', 'ok'], [2, 'reject', 'Pessoa Teste', '']]);
  assert.equal(get(g, 1, 'situacao'), 'Aprovada por Pessoa Teste');
  assert.equal(get(g, 2, 'situacao'), 'Rejeitada por Pessoa Teste');
  const two = cycle(g, a);
  assert.deepEqual(two.ev.decisions, [], 'segunda leitura não decide de novo');
  assert.equal(get(g, 1, 'decisao'), 'APROVAR', 'o que a pessoa escreveu fica');
  a[0].status = 'executed'; a[0].executed_at = '2026-12-29T13:05:00Z';
  cycle(g, a);
  assert.equal(get(g, 1, 'situacao'), 'Executada em 29/12/2026 10:05');
  set(g, 1, 'decisao', 'REJEITAR');
  assert.deepEqual(cycle(g, a).ev.decisions, []);
  assert.equal(get(g, 1, 'aviso'), P.NOTE_LATE);
});

test('linha alterada é recusada, restaurada e precisa de nova decisão', () => {
  for (const [key, value] of [['conteudo', 'outra mensagem'], ['codigo', '00000000'], ['destino', 'Outra pessoa'], ['vence_em', '01/01/2030 00:00'], ['tipo', 'Alerta'], ['criada_em', 46000.5]]) {
    const g = google();
    const a = [action(1)];
    cycle(g, a);
    const original = get(g, 1, key);
    set(g, 1, key, value); set(g, 1, 'decisao', 'APROVAR'); set(g, 1, 'responsavel', 'Pessoa Teste');
    const r = cycle(g, a);
    assert.deepEqual(r.ev.decisions, [], key);
    assert.equal(a[0].status, 'pending_approval', key);
    assert.equal(get(g, 1, key), original, `${key} restaurado`);
    assert.equal(get(g, 1, 'decisao'), '', 'decisão limpa');
    assert.equal(get(g, 1, 'aviso'), P.NOTE_CHANGED);
    cycle(g, a);
    assert.equal(get(g, 1, 'aviso'), P.NOTE_CHANGED, 'aviso fica até a nova decisão');
    set(g, 1, 'decisao', 'APROVAR');
    assert.equal(cycle(g, a).ev.decisions.length, 1);
    assert.equal(get(g, 1, 'aviso'), '');
  }
});

test('trocar os IDs de duas linhas não aprova a ação errada', () => {
  const g = google();
  const a = [action(1), action(2)];
  cycle(g, a);
  set(g, 1, 'action_id', '2'); set(g, 2, 'action_id', '1');
  set(g, 1, 'decisao', 'APROVAR'); set(g, 1, 'responsavel', 'Pessoa Teste');
  cycle(g, a);
  assert.deepEqual(a.map((x) => x.status), ['pending_approval', 'pending_approval']);
});

test('linhas repetidas, sem ID ou com ID desconhecido não decidem e são removidas; anotação de pessoa fica', () => {
  const g = google();
  const a = [action(1)];
  cycle(g, a);
  const sheet = approvals(g);
  const copy = (id) => { const l = JSON.parse(JSON.stringify(sheet.rows[1])); l[0] = { v: id }; l[col('decisao')] = { v: 'APROVAR' }; l[col('responsavel')] = { v: 'Pessoa Teste' }; return l; };
  sheet.rows.push(copy('1'), copy('999'), copy(''), copy('abc'), [{ v: 'minha anotação' }]);
  const r = cycle(g, a);
  assert.deepEqual(r.ev.decisions, []);
  assert.equal(r.write.deleted, 4);
  assert.equal(get(g, 1, 'aviso'), P.NOTE_REPEATED);
  assert.deepEqual(approvals(g).rows.slice(1).map((l) => l[0].v), ['1', 'minha anotação']);
  assert.equal(a[0].status, 'pending_approval');
});

test('decisão sem responsável, desconhecida ou fora do prazo avisa na linha', () => {
  const g = google();
  const a = [action(1), action(2, { overdue: true }), action(3), action(4)];
  cycle(g, a);
  set(g, 1, 'decisao', 'APROVAR');
  set(g, 2, 'decisao', 'APROVAR'); set(g, 2, 'responsavel', 'Pessoa Teste');
  set(g, 3, 'decisao', 'talvez'); set(g, 3, 'responsavel', 'Pessoa Teste');
  set(g, 4, 'decisao', 'aprovado'); set(g, 4, 'responsavel', 'policy:alert');
  cycle(g, a);
  assert.match(get(g, 1, 'aviso'), /responsável obrigatório/);
  assert.match(get(g, 2, 'aviso'), /prazo venceu/);
  assert.match(get(g, 3, 'aviso'), /decisão desconhecida/);
  assert.match(get(g, 4, 'aviso'), /responsável inválido/);
  assert.ok(a.every((x) => x.status === 'pending_approval'));
});

test('linha sai da planilha quando a ação sai da fila; apagada por engano, volta', () => {
  const g = google();
  const a = [action(1), action(2)];
  cycle(g, a);
  approvals(g).rowCount = 3; // planilha enxuta: o Google recusa apagar todas as linhas
  assert.equal(cycle(g, []).write.deleted, 2);
  assert.equal(approvals(g).rows.length, 1);
  assert.equal(cycle(g, a).write.appended, 2);
  approvals(g).rows.splice(1, 1);
  assert.equal(cycle(g, a).write.appended, 1);
});

test('coluna mudada de lugar e aba renomeada funcionam; cabeçalho estragado para tudo', () => {
  const g = google();
  const a = [action(1)];
  cycle(g, a);
  approvals(g).title = "Fila d'aprovação";
  for (const line of approvals(g).rows) line.reverse();
  const width = approvals(g).rows[0].length;
  approvals(g).rows[1][width - 1 - col('decisao')].v = 'APROVAR';
  approvals(g).rows[1][width - 1 - col('responsavel')].v = 'Pessoa Teste';
  assert.equal(cycle(g, a).ev.decisions.length, 1);
  assert.equal(approvals(g).rows[1][width - 1 - col('situacao')].v, 'Aprovada por Pessoa Teste');
  approvals(g).rows[0][width - 1].v = 'Outro';
  const r = cycle(g, a).read;
  assert.deepEqual([r.ok, r.error_class, r.error_code], [false, 'permanent', 'header_mismatch']);
});

test('texto que parece fórmula vai como texto', () => {
  const g = google();
  cycle(g, [action(1, { body: { message: '=IMPORTXML("https://exemplo.com")' } })]);
  const append = g.last.find((q) => q.appendCells).appendCells.rows[0].values[col('conteudo')];
  assert.deepEqual(append.userEnteredValue, { stringValue: '=IMPORTXML("https://exemplo.com")' });
});

test('falha do Google é classificada; resposta perdida depois de gravar não duplica', () => {
  const code = (fault) => { const r = run(google({ fault }), { workspace_id: WS, tab: 'approvals', mode: 'read' }); return [r.error_class, r.error_code]; };
  assert.deepEqual(code({ op: 'tabs', status: 503 }), ['transient', 'google_unavailable']);
  assert.deepEqual(code({ op: 'tabs', status: 429 }), ['transient', 'google_rate_limit']);
  assert.deepEqual(code({ op: 'tabs', status: 401 }), ['permanent', 'google_auth']);
  assert.deepEqual(code({ op: 'tabs', status: 403 }), ['permanent', 'google_forbidden']);
  assert.equal(run({ state: { id: 'outra', sheets: [] }, calls: 0 }, { workspace_id: WS, tab: 'approvals', mode: 'read' }).error_code, 'spreadsheet_not_found');
  assert.equal(S.googleResult({ error: { message: 'The credential token was not refreshed: invalid_grant' } }).error_code, 'google_auth');
  assert.equal(S.googleResult(undefined).error_code, 'google_unreachable');
  const a = [action(1)];
  const g = google({ fault: { op: 'write', applied: true } });
  assert.equal(cycle(g, a).write.error_code, 'google_unreachable');
  delete g.state.fault;
  assert.equal(cycle(g, a).write.appended, 0, 'a releitura encontra a linha');
  assert.equal(approvals(g).rows.length, 2);
});

test('entrada ou configuração inválida é recusada antes de qualquer chamada', () => {
  const g = google();
  const code = (input, row = ROW) => run(g, { workspace_id: WS, tab: 'credits', rows: [{ semana: '2026-12-21' }], ...input }, row).error_code;
  assert.equal(code({ tab: 'x' }), 'invalid_input');
  assert.equal(code({ tab: 'constructor' }), 'invalid_input');
  assert.equal(code({ workspace_id: 'a b' }), 'invalid_input');
  assert.equal(code({ rows: [{ creditos: 1 }] }), 'invalid_input');
  assert.equal(code({ rows: [{ semana: 'a' }, { semana: 'a' }] }), 'invalid_input');
  assert.equal(code({ tab: 'approvals', rows: [{ action_id: '1', decisao: 'APROVAR' }] }), 'invalid_input', 'o sistema nunca preenche a decisão');
  assert.equal(code({}, null), 'tenant_not_active');
  assert.equal(code({}, { status: 'paused', config: ROW.config }), 'tenant_not_active');
  assert.equal(code({}, { status: 'active', config: { sheets: { spreadsheet_id: null } } }), 'config_missing');
  assert.equal(code({}, { status: 'active', config: '{"sheets":{"spreadsheet_id":"../x"}}' }), 'config_invalid');
  assert.equal(g.calls, 0);
  const r = run(g, { workspace_id: WS, tab: 'credits', rows: [{ semana: '2026-12-21', creditos: 1 }] });
  assert.ok(r.ok && !JSON.stringify(r).includes(ID), 'o id da planilha não sai no resultado');
});

test('relatório semanal: uma linha por semana; saldo e projeção ficam como na criação', () => {
  const now = Date.parse('2026-12-28T11:30:00Z');
  const usages = Array.from({ length: 27 }, (_, i) => ({ agent_id: 'AG1', agent_name: 'Agente ficticio', model: 'M1', day: `2026-12-${String(i + 1).padStart(2, '0')}`, credits: i === 23 ? 500 : 100 }));
  const row = { workspace_id: WS, name: 'Ficticio', credit_rules: null, usages, first_days: [{ agent_id: 'AG1', day: '2026-12-01' }], balance: 5000, balance_at: '2026-12-28T11:00:00Z', plan_status: 'TRIAL' };
  const g = google();
  const write = (r, at) => run(g, creditSheetWrite(C.weeklyReport(r, at)));
  assert.equal(write(row, now).appended, 1);
  const line = () => Object.fromEntries(S.SHEET_TABS.credits.columns.map((c, i) => [c.key, (g.state.sheets[0].rows[1][i] || {}).v]));
  assert.deepEqual([line().semana, line().periodo, line().creditos, line().semana_anterior, line().variacao, line().saldo, line().plano], ['2026-12-21', '21/12 a 27/12', 1100, 700, 57, 5000, 'TRIAL']);
  assert.match(line().fora_do_padrao, /24\/12 Total: 500/);
  assert.equal(line().agentes, 'Agente ficticio: 1.100');
  const again = write({ ...row, balance: 4000, balance_at: '2026-12-30T11:00:00Z', usages: usages.map((u) => (u.day === '2026-12-27' ? { ...u, credits: 150 } : u)) }, now + 2 * 86400000);
  assert.deepEqual([again.appended, again.updated], [0, 1], 'mesma semana: atualiza a linha');
  assert.deepEqual([line().creditos, line().saldo], [1150, 5000]);
  assert.equal(write({ ...row, usages: [], first_days: [], balance: null }, now + 7 * 86400000).appended, 1, 'semana sem dados também entra');
});

test('falha vira evento mascarado, com a hora no id', () => {
  const e = S.sheetFailure('GPTM | CORE | APROVACAO | LEITURA', { ok: false, workspace_id: WS, tab: 'approvals', error_class: 'transient', error_code: 'google_unavailable', error: '503: fulano@exemplo.com' }, Date.parse('2026-12-29T12:34:00Z'));
  assert.equal(e.execution.id, 'sheets:WS1:approvals:google_unavailable:2026-12-29T12');
  assert.match(e.execution.error.message, /^SHEETS transient google_unavailable - ws=WS1: aba approvals: 503: \[email\]$/);
  const { classify } = require('../../workflows/core/src/error-handler.js');
  assert.equal(classify(e.execution.error.message), 'transient');
  assert.equal(classify('SHEETS permanent google_auth - ws=WS1: aba approvals: 401: timeout'), 'permanent');
  assert.equal(S.sheetFailure('W', undefined, 0, { workspace_id: WS, tab: 'credits' }).workspace_id, WS);
});
