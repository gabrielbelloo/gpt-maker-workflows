// Testes da identidade única do cliente (workflows/vendedor/src/identity.js, D-072). Tipo: mock, dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const I = require('../../workflows/vendedor/src/identity.js');

const c = (id, extra = {}) => ({ contact_id: id, person_id: null, phone: null, phone_key: null, email: null, name_key: null, now_key: `k-${id}`, work: true, ...extra });
const linked = (id, person, extra = {}) => c(id, { person_id: person, work: false, ...extra });
const rv = (id, a, b, status, reason = 'similar_name') => ({ review_id: id, a, b, status, reason });
const plan = (contacts, reviews = [], decisions = []) => I.identityPlan({ contacts, reviews }, decisions);
// Pessoa final de cada contato, depois de aplicar o plano.
const people = (contacts, r) => { const m = Object.fromEntries(contacts.map((x) => [x.contact_id, x.person_id])); for (const l of r.plan.links) m[l.contact_id] = l.person; return m; };
const pair = (r, a, b) => r.plan.reviews.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
const same = (id) => ({ review_id: id, decision: 'same', by: 'Ana', note: '' });
const different = (id) => ({ review_id: id, decision: 'different', by: 'Ana', note: '' });

test('contato sem coincidência vira uma pessoa só dele', () => {
  const list = [c('A'), c('B')];
  const r = plan(list);
  const p = people(list, r);
  assert.notEqual(p.A, p.B);
  assert.deepEqual(r.plan.links.map((l) => [l.method, l.by]), [['single', 'auto'], ['single', 'auto']]);
  assert.equal(r.plan.reviews.length, 0);
  assert.deepEqual(r.plan.evaluated, [{ contact_id: 'A', key: 'k-A' }, { contact_id: 'B', key: 'k-B' }]);
});

test('telefone ou e-mail idêntico vincula sozinho e deixa o par registrado', () => {
  const list = [linked('A', 'p1', { phone: '+5511900000001' }), c('B', { phone: '+5511900000001' }), linked('C', 'p2', { email: 'c@exemplo.com' }), c('D', { email: 'c@exemplo.com' })];
  const r = plan(list);
  const p = people(list, r);
  assert.equal(p.B, 'p1');
  assert.equal(p.D, 'p2');
  assert.deepEqual([pair(r, 'A', 'B').status, pair(r, 'A', 'B').reason, pair(r, 'C', 'D').reason], ['auto', 'exact_phone', 'exact_email']);
  assert.equal(r.count.auto_linked, 2);
});

test('nome ou telefone parecido só gera dúvida, uma por pessoa', () => {
  const list = [linked('A', 'p1', { name_key: 'maria silva', phone: '+551190000001', phone_key: '1190000001' }), linked('A2', 'p1', { name_key: 'maria silva' }),
    c('B', { name_key: 'maria silva', phone: '+5511990000001', phone_key: '1190000001' })];
  const r = plan(list);
  assert.notEqual(people(list, r).B, 'p1');
  assert.deepEqual(r.plan.reviews.map((p) => [p.a, p.b, p.reason, p.status]), [['B', 'A', 'similar_phone', 'pending']]);
});

test('contatos novos na mesma leva se encontram', () => {
  const list = [c('A', { phone: '+5511900000001' }), c('B', { phone: '+5511900000001' }), c('C', { phone: '+5511900000001' })];
  const p = people(list, plan(list));
  assert.equal(p.A, p.B);
  assert.equal(p.B, p.C);
});

test('avaliar de novo não muda nada', () => {
  const list = [linked('A', 'p1', { phone: '+5511900000001', work: true, name_key: 'ana lima' }), linked('B', 'p1', { phone: '+5511900000001', work: true }), linked('C', 'p2', { name_key: 'ana lima', work: true })];
  const r = plan(list, [rv(1, 'B', 'A', 'auto', 'exact_phone'), rv(2, 'C', 'A', 'pending')]);
  assert.deepEqual([r.plan.links, r.plan.reviews], [[], []]);
});

test('contato sozinho que ganha e-mail muda de pessoa; quem já tem grupo vira dúvida', () => {
  const lone = [linked('A', 'p1', { email: 'x@y.com' }), linked('B', 'p2', { email: 'x@y.com', work: true })];
  assert.equal(people(lone, plan(lone)).B, 'p1');
  const groups = [linked('A', 'p1', { email: 'x@y.com' }), linked('A2', 'p1'), linked('B', 'p2', { email: 'x@y.com', work: true }), linked('B2', 'p2')];
  const r = plan(groups);
  assert.equal(r.plan.links.length, 0);
  assert.deepEqual([pair(r, 'A', 'B').status, pair(r, 'A', 'B').reason], ['pending', 'exact_email']);
});

test('contato que casa com duas pessoas: telefone vincula, e-mail de outro grupo vira dúvida', () => {
  const list = [linked('A', 'p1', { phone: '+5511900000001' }), linked('B', 'p2', { email: 'b@y.com' }), linked('B2', 'p2'), c('D', { phone: '+5511900000001', email: 'b@y.com' })];
  const r = plan(list);
  assert.equal(people(list, r).D, 'p1');
  assert.equal(people(list, r).B, 'p2');
  assert.equal(pair(r, 'D', 'B').status, 'pending');
});

test('separados por uma pessoa nunca são juntados de novo pelo sistema', () => {
  const phone = '+5511900000001';
  const list = [linked('A', 'p1', { phone, work: true }), linked('B', 'p2', { phone, work: true })];
  const r = plan(list, [rv(1, 'B', 'A', 'different', 'exact_phone')]);
  assert.deepEqual([r.plan.links, r.plan.reviews], [[], []]);
  // Terceiro contato com o mesmo telefone: escolher um dos dois seria adivinhar.
  const more = [linked('A', 'p1', { phone }), linked('B', 'p2', { phone }), c('C', { phone })];
  const r2 = plan(more, [rv(1, 'B', 'A', 'different', 'exact_phone')]);
  assert.ok(!['p1', 'p2'].includes(people(more, r2).C));
  assert.deepEqual([pair(r2, 'C', 'A').status, pair(r2, 'C', 'B').status, r2.count.auto_linked], ['pending', 'pending', 0]);
});

test('decisão MESMA PESSOA leva o grupo inteiro', () => {
  const list = [linked('A', 'p1'), linked('B', 'p2'), linked('B2', 'p2')];
  const r = plan(list, [rv(7, 'B', 'A', 'pending')], [same(7)]);
  assert.deepEqual(people(list, r), { A: 'p1', B: 'p1', B2: 'p1' });
  assert.deepEqual(r.plan.links.map((l) => [l.method, l.by, l.review_a, l.review_b]), [['manual', 'Ana', 'B', 'A'], ['manual', 'Ana', 'B', 'A']]);
  assert.deepEqual([pair(r, 'A', 'B').status, pair(r, 'A', 'B').by, r.count.decisions_applied], ['same', 'Ana', 1]);
});

test('decisão PESSOAS DIFERENTES desfaz o vínculo e leva quem veio junto', () => {
  const list = [linked('A', 'p1', { phone: '1', work: true }), linked('B', 'p1', { phone: '1', work: true }), linked('C', 'p1')];
  const r = plan(list, [rv(1, 'B', 'A', 'auto', 'exact_phone'), rv(2, 'C', 'B', 'auto', 'exact_email')], [different(1)]);
  const p = people(list, r);
  assert.equal(p.A, 'p1');
  assert.notEqual(p.B, 'p1');
  assert.equal(p.C, p.B); // C só estava ligado por B
  assert.equal(pair(r, 'A', 'B').status, 'different');
});

test('separar quem continua ligado por outro contato: sai só ele', () => {
  const list = [linked('A', 'p1'), linked('B', 'p1'), linked('C', 'p1')];
  const r = plan(list, [rv(1, 'B', 'A', 'auto', 'exact_phone'), rv(2, 'C', 'B', 'auto', 'exact_email'), rv(3, 'C', 'A', 'auto', 'exact_phone')], [different(1)]);
  const p = people(list, r);
  assert.deepEqual([p.A, p.C], ['p1', 'p1']);
  assert.notEqual(p.B, 'p1');
  assert.equal(pair(r, 'B', 'C').status, 'pending');
});

test('decisão que contradiz outra é recusada; voltar atrás na mesma linha vale', () => {
  const list = [linked('A', 'p1'), linked('B', 'p2'), linked('C', 'p2')];
  const reviews = [rv(1, 'B', 'A', 'different'), rv(2, 'C', 'A', 'pending')];
  const r = plan(list, reviews, [same(2)]);
  assert.deepEqual([r.refused, r.plan.links, r.count.decisions_applied], [[{ review_id: '2', reason: 'conflict' }], [], 0]);
  assert.equal(people(list, plan(list, reviews, [same(1)])).B, 'p1');
  assert.deepEqual(plan(list, reviews, [same(99)]).refused, [{ review_id: '99', reason: 'not_found' }]);
});

// ---------------- planilha ----------------
const item = (id, extra = {}) => ({ review_id: id, reason: 'similar_name', status: 'pending', linked: false, decided_by: null, created_at: '2026-12-30T18:00:00Z',
  a: { name: 'Maria Silva', tail: '0001', channels: ['Z_API', 'WHATSAPP'] }, b: { name: null, tail: null, channels: ['WIDGET'] }, ...extra });
const sheet = (r, extra = {}) => ({ ...I.identityRow(r), decisao: '', responsavel: '', observacao: '', aviso: '', ...extra });

test('linha mostra nome, canal e só o final do telefone', () => {
  assert.deepEqual(I.identityRow(item(5)), { review_id: '5', criada_em: '30/12/2026 15:00', contato: 'Maria Silva · WhatsApp · final 0001', candidato: 'Sem nome · Site',
    motivo: 'Nome parecido', situacao: 'Aguardando decisão' });
  assert.match(I.identityRow(item(5, { reason: 'exact_email' })).motivo, /^E-mail igual, mas/);
  assert.equal(I.identityStatus({ status: 'different', decided_by: 'Ana' }), 'Pessoas diferentes, por Ana');
});

test('decisão válida, já aplicada, mudada e sem responsável', () => {
  const read = (r, extra) => I.evaluateIdentity([sheet(r, extra)], [r]);
  assert.deepEqual(read(item(5), { decisao: 'mesma pessoa', responsavel: ' Ana ', observacao: 'ok' }).decisions, [{ review_id: '5', decision: 'same', by: 'Ana', note: 'ok' }]);
  assert.deepEqual(read(item(5, { status: 'same', decided_by: 'Ana' }), { decisao: 'MESMA PESSOA', responsavel: 'Ana' }).decisions, []);
  assert.equal(read(item(5, { status: 'same', decided_by: 'Ana' }), { decisao: 'PESSOAS DIFERENTES', responsavel: 'Ana' }).decisions[0].decision, 'different');
  assert.equal(read(item(5, { status: 'auto' }), { decisao: 'PESSOAS DIFERENTES', responsavel: 'Ana' }).decisions[0].decision, 'different');
  for (const responsavel of ['', 'auto']) assert.match(read(item(5), { decisao: 'MESMA PESSOA', responsavel }).notes['5'], /Responsável/);
  assert.match(read(item(5), { decisao: 'talvez', responsavel: 'Ana' }).notes['5'], /desconhecida/);
  assert.deepEqual(read(item(5), {}).decisions, []);
});

test('linha adulterada ou repetida não decide', () => {
  const r = item(5);
  const bad = I.evaluateIdentity([sheet(r, { decisao: 'MESMA PESSOA', responsavel: 'Ana', candidato: 'Outra pessoa' })], [r]);
  assert.deepEqual([bad.decisions, bad.clear, bad.notes['5']], [[], ['5'], I.ID_NOTE_CHANGED]);
  const twice = I.evaluateIdentity([sheet(r, { decisao: 'MESMA PESSOA', responsavel: 'Ana' }), sheet(r)], [r]);
  assert.deepEqual([twice.decisions, twice.clear, twice.notes['5']], [[], ['5'], I.ID_NOTE_REPEATED]);
  assert.equal(I.evaluateIdentity([sheet(r, { aviso: I.ID_NOTE_CHANGED })], [r]).notes['5'], I.ID_NOTE_CHANGED);
});

test('gravação: avisos, limpeza e linhas que saem', () => {
  const [r, gone] = [item(5), item(6)];
  const e = I.evaluateIdentity([sheet(r, { decisao: 'MESMA PESSOA', responsavel: 'Ana', motivo: 'x' }), sheet(gone), sheet(item(7)), { ...sheet(item(8)), criada_em: 'anotação' }], [r, gone]);
  const w = I.identityWrite('WS1', e, [r], [{ review_id: '5', reason: 'conflict' }]);
  assert.deepEqual([w.workspace_id, w.tab, w.mode, w.delete_keys.sort()], ['WS1', 'identity', 'write', ['6', '7']]);
  assert.deepEqual([w.rows.length, w.rows[0]._clear, w.rows[0].aviso], [1, ['decisao'], I.ID_NOTE_CONFLICT]);
});

test('falha de banco: um evento por cliente, etapa e hora, sem dado pessoal', () => {
  const f = I.identityFailure('WS1', 'Gravar vinculos', { error: { message: 'valor +5511987654321 invalido' } }, Date.UTC(2026, 11, 30, 18, 5));
  assert.equal(f.execution.id, 'identity:WS1:Gravar vinculos:2026-12-30T18');
  assert.ok(!f.execution.error.message.includes('987654321'));
  assert.match(I.identityFailure('WS1', 'x', { error: { description: 'Connection refused' } }, 0).execution.error.message, /Connection refused/);
  assert.match(I.identityFailure('WS1', 'x', undefined, 0).execution.error.message, /sem resultado/);
});
