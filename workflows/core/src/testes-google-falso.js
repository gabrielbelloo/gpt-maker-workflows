// Google Sheets falso, só para testes: responde aos três pedidos que src/sheets.js faz, sem rede.
// Usado em tests/workflows/sheets.test.mjs e em GPTM | CORE | TESTES | GOOGLE FALSO (que o build coloca no lugar
// dos nodes HTTP do Google nos workflows de teste). Nunca entra em workflow de produção.
// Segue o que está documentado: tudo ou nada, índices base 0 meio-abertos, vazios no fim omitidos na leitura.

function fakeGoogle(state, request) {
  const db = JSON.parse(JSON.stringify(state && Array.isArray(state.sheets) ? state : { sheets: [] }));
  const reply = (statusCode, body, next) => ({ state: next || state, response: { statusCode, body } });
  const fail = (code, message) => reply(code, { error: { code, message } });
  const op = request.body ? 'write' : /values:batchGet$/.test(request.path) ? 'values' : 'tabs';
  const fault = db.fault && db.fault.op === op ? db.fault : null;
  if (fault && !fault.applied) return fail(fault.status, 'falha simulada');
  if (db.id !== undefined && !request.path.startsWith(`/v4/spreadsheets/${db.id}`)) return fail(404, 'Requested entity was not found.');
  const byId = (id) => db.sheets.find((s) => s.sheetId === id);
  const blank = (v) => v === undefined || v === null || v === '';

  if (op === 'tabs') return reply(200, db.sheets.length ? { sheets: db.sheets.map((s) => ({ properties: { sheetId: s.sheetId, title: s.title, gridProperties: { rowCount: s.rowCount } } })) } : {});
  if (op === 'values') {
    const title = request.query.ranges.slice(1, -1).replace(/''/g, "'");
    const sheet = db.sheets.find((s) => s.title === title);
    if (!sheet) return fail(400, `Unable to parse range: ${title}`);
    const rows = sheet.rows.map((line) => { const l = line.map((c) => (blank(c && c.v) ? '' : c.v)); while (l.length && l[l.length - 1] === '') l.pop(); return l; });
    while (rows.length && !rows[rows.length - 1].length) rows.pop();
    return reply(200, { valueRanges: [Object.assign({ range: request.query.ranges, majorDimension: 'ROWS' }, rows.length ? { values: rows } : {})] });
  }

  const cellOf = (c, old) => {
    const u = (c && c.userEnteredValue) || {};
    if (u.formulaValue !== undefined) throw new Error('fórmula não esperada');
    return { v: u.stringValue !== undefined ? u.stringValue : u.numberValue, options: c && c.dataValidation ? c.dataValidation.condition.values.map((x) => x.userEnteredValue) : old && old.options };
  };
  const put = (sheet, r, c, cell) => {
    while (sheet.rows.length <= r) sheet.rows.push([]);
    while (sheet.rows[r].length <= c) sheet.rows[r].push({});
    sheet.rows[r][c] = cellOf(cell, sheet.rows[r][c]);
  };
  try {
    for (const item of request.body.requests) {
      const [[kind, q]] = Object.entries(item);
      if (kind === 'addSheet') {
        const p = q.properties;
        if (byId(p.sheetId) || db.sheets.some((s) => s.title === p.title)) throw new Error('aba já existe');
        db.sheets.push({ sheetId: p.sheetId, title: p.title, rowCount: p.gridProperties.rowCount, rows: [] });
        continue;
      }
      const target = kind === 'updateCells' ? (q.range || q.start).sheetId : kind === 'addProtectedRange' ? q.protectedRange.range.sheetId : q.range ? q.range.sheetId : q.sheetId;
      const sheet = byId(target);
      if (!sheet) throw new Error('aba inexistente');
      if (kind === 'updateCells') {
        if (!q.fields) throw new Error('fields obrigatório');
        if (q.start) q.rows.forEach((row, i) => row.values.forEach((c, j) => put(sheet, q.start.rowIndex + i, q.start.columnIndex + j, c)));
        else {
          for (let i = q.range.startRowIndex; i < q.range.endRowIndex; i += 1) {
            for (let j = q.range.startColumnIndex; j < q.range.endColumnIndex; j += 1) {
              const row = q.rows[i - q.range.startRowIndex];
              put(sheet, i, j, row && row.values[j - q.range.startColumnIndex]);
            }
          }
        }
      } else if (kind === 'appendCells') {
        if (!q.fields) throw new Error('fields obrigatório');
        let last = sheet.rows.length;
        while (last > 0 && sheet.rows[last - 1].every((c) => blank(c && c.v))) last -= 1;
        q.rows.forEach((row, i) => row.values.forEach((c, j) => put(sheet, last + i, j, c)));
        sheet.rowCount = Math.max(sheet.rowCount, sheet.rows.length);
      } else if (kind === 'deleteDimension') {
        const count = q.range.endIndex - q.range.startIndex;
        if (q.range.dimension !== 'ROWS' || sheet.rowCount - count < 2) throw new Error('não é possível excluir todas as linhas não congeladas');
        sheet.rows.splice(q.range.startIndex, count);
        sheet.rowCount -= count;
      } else if (kind === 'appendDimension') sheet.rowCount += q.length;
      else if (!['updateDimensionProperties', 'addProtectedRange'].includes(kind)) throw new Error(`pedido desconhecido: ${kind}`);
    }
  } catch (e) {
    return fail(400, `Invalid requests: ${e.message}`);
  }
  db.writes = (db.writes || 0) + 1;
  // fault.applied: grava, mas a resposta se perde (o pior caso para quem repete).
  return fault ? { state: db, response: { error: { message: 'timeout of 30000ms exceeded' } } } : reply(200, { replies: [] }, db);
}

if (typeof module !== 'undefined') module.exports = { fakeGoogle };
