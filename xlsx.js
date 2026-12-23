'use strict';
// 엑셀(.xlsx) 만들기/읽기 - 외부 라이브러리 없이 브라우저에서 처리
const XLSXLITE = (() => {
  const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const NORMAL = 0, HEADER = 1, RED = 2, ORANGE = 3, YELLOW = 4, BOLD = 5;
  const enc = new TextEncoder();
  const xesc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD9E8F5"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF8C4C4"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFAD7B0"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2B3"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" xfId="0"/>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" applyFill="1" applyBorder="1" xfId="0"/>
<xf numFmtId="0" fontId="0" fillId="5" borderId="1" applyFill="1" applyBorder="1" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1" xfId="0"/>
</cellXfs></styleSheet>`;

  // ----- ZIP (압축 없이 저장) -----
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, central.reduce((a, p) => a + p.length, 0), true); e.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: MIME });
  }

  // ----- 쓰기 -----
  const colName = n => { let s = ''; n += 1; while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
  function sheetXml(widths, rows) {
    const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>'];
    widths.forEach((w, i) => out.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`));
    out.push('</cols><sheetData>');
    rows.forEach((row, r) => {
      out.push(`<row r="${r + 1}">`);
      row.forEach((cell, c) => {
        const [val, style] = Array.isArray(cell) ? cell : [cell, NORMAL], ref = colName(c) + (r + 1);
        if (val === null || val === undefined || val === '') { if (style !== NORMAL) out.push(`<c r="${ref}" s="${style}"/>`); }
        else if (typeof val === 'number') out.push(`<c r="${ref}" s="${style}"><v>${val}</v></c>`);
        else out.push(`<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xesc(val)}</t></is></c>`);
      });
      out.push('</row>');
    });
    out.push('</sheetData></worksheet>');
    return out.join('');
  }
  // sheets: [[시트이름, [열너비...], [[셀 또는 [값, 서식]], ...]]]
  function write(sheets) {
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', P = 'http://schemas.openxmlformats.org/';
    let ct = `${X}<Types xmlns="${P}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MIME}.main+xml"/>` +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
    let wb = `${X}<workbook xmlns="${P}spreadsheetml/2006/main" xmlns:r="${P}officeDocument/2006/relationships"><sheets>`;
    let rels = `${X}<Relationships xmlns="${P}package/2006/relationships">`;
    const files = [];
    sheets.forEach(([name, widths, rows], i) => {
      const n = i + 1;
      ct += `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;
      wb += `<sheet name="${xesc(name)}" sheetId="${n}" r:id="rId${n}"/>`;
      rels += `<Relationship Id="rId${n}" Type="${P}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`;
      files.push({ name: `xl/worksheets/sheet${n}.xml`, text: sheetXml(widths, rows) });
    });
    rels += `<Relationship Id="rId${sheets.length + 1}" Type="${P}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    return zip([
      { name: '[Content_Types].xml', text: ct + '</Types>' },
      { name: '_rels/.rels', text: `${X}<Relationships xmlns="${P}package/2006/relationships"><Relationship Id="rId1" Type="${P}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', text: wb + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', text: rels },
      { name: 'xl/styles.xml', text: STYLES },
      ...files,
    ]);
  }

  function download(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ----- 내보내기 4개 시트 -----
  const STAGE_LABEL = { expired: '만료', urgent: '긴급', alert: '경고', warn: '주의', ok: '정상' };
  const STAGE_STYLE = { expired: RED, urgent: RED, alert: ORANGE, warn: YELLOW, ok: NORMAL };
  const dday = d => (d < 0 ? `만료 ${-d}일 경과` : `D-${d}`);
  function exportState(S) {
    const sites = S.sites.filter(s => s.active), items = S.items.filter(i => i.active);
    const sname = {}, iname = {}, plan = {};
    S.sites.forEach(s => { sname[s.id] = s.name; });
    S.items.forEach(i => { iname[i.id] = i.name; });
    S.plan.forEach(p => { plan[p.site_id + '|' + p.item_id] = p; });
    const H = (...cells) => cells.map(c => [c, HEADER]);

    const s1 = [[[`현재 재고량 (${S.today} 기준)`, BOLD]], H('품목', ...sites.map(s => s.name), '합계')];
    items.forEach(it => { const qs = sites.map(s => plan[s.id + '|' + it.id].stock); s1.push([it.name, ...qs, qs.reduce((a, b) => a + b, 0)]); });
    s1.push([], [['로트별 상세', BOLD]], H('사업장', '품목', '로트', '유효기한', '남은 일수', '단계', '수량'));
    [...S.lots].sort((a, b) => a.site_id - b.site_id || a.item_id - b.item_id || (a.expiry < b.expiry ? -1 : 1)).forEach(l => {
      const st = STAGE_STYLE[l.stage];
      s1.push([sname[l.site_id], iname[l.item_id], l.lot_no, [l.expiry, st], [dday(l.days), st], [STAGE_LABEL[l.stage], st], l.qty]);
    });

    const basis = { auto: '자동 계산', manual: '수동 입력', none: '기준 없음' };
    const s2 = [H('사업장', '품목', '월평균 사용량', '적정 재고량', '산정 방식', '가용 재고', '상태')];
    const s3 = [H('사업장', '품목', '가용 재고', '적정 재고량', '발주 필요량', '타 사업장 여유 재고(이동 검토)')];
    sites.forEach(s => items.forEach(it => {
      const p = plan[s.id + '|' + it.id];
      s2.push([s.name, it.name, p.avg, p.optimal === null ? '-' : p.optimal, basis[p.basis], p.usable,
        [p.status, p.status === '부족' ? RED : p.status === '과잉' ? YELLOW : NORMAL]]);
      if (p.order > 0) s3.push([s.name, it.name, p.usable, p.optimal, [p.order, RED], p.sources.map(x => `${sname[x.site_id]} ${x.surplus}`).join(', ') || '없음']);
    }));

    const s4 = [H('사업장', '품목', '로트', '유효기한', '남은 일수', '단계', '수량', '권장 조치')];
    [...S.lots].sort((a, b) => a.days - b.days).filter(l => l.stage !== 'ok').forEach(l => {
      const st = STAGE_STYLE[l.stage], x = S.suggestions.find(g => g.lot_id === l.id);
      const act = l.days < 0 ? '폐기 등록 필요' : x && x.to_site_id ? `${sname[x.to_site_id]}(으)로 ${x.qty}개 이동 권장 (${x.why})`
        : x ? `기한 내 ${x.risk}개 소진 어려움 - 우선 사용` : '기한 내 소진 예상 - 우선 사용';
      s4.push([sname[l.site_id], iname[l.item_id], l.lot_no, [l.expiry, st], [dday(l.days), st], [STAGE_LABEL[l.stage], st], l.qty, act]);
    });
    const w = Array(12).fill(12);
    return write([
      ['현재 재고량', [14, 12, 14, 13, 16, 9, 9, ...w], s1], ['적정 재고량', [10, 14, 15, 13, 12, 11, 10], s2],
      ['발주 필요량', [10, 14, 11, 13, 13, 36], s3], ['유효기간 임박 품목', [10, 14, 14, 13, 16, 8, 8, 44], s4],
    ]);
  }
  const template = () => write([['재고 등록', [12, 14, 16, 14, 10], [
    ['사업장', '품목', '로트', '유효기한', '수량'].map(c => [c, HEADER]), ['기흥', '아박심', 'AV1234', '2027-12-31', 10]]]]);

  // ----- 읽기 -----
  async function unzip(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
    let e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('엑셀(.xlsx) 파일이 아닙니다.');
    const count = dv.getUint16(e + 10, true), files = {};
    let p = dv.getUint32(e + 16, true);
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('엑셀 파일이 손상되었습니다.');
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const n = dv.getUint16(p + 28, true), x = dv.getUint16(p + 30, true), c = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + n));
      if (usize > 30 * 1024 * 1024) throw new Error('파일이 너무 큽니다.');
      files[name] = { method, start: off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), csize };
      p += 46 + n + x + c;
    }
    return async name => {
      const f = files[name];
      if (!f) return null;
      const data = u8.subarray(f.start, f.start + f.csize);
      if (f.method === 0) return dec.decode(data);
      if (f.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('이 브라우저에서는 엑셀 파일을 읽을 수 없습니다. 최신 브라우저를 사용하세요.');
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return dec.decode(await new Response(stream).arrayBuffer());
    };
  }
  const tags = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
  async function read(buf) {
    const get = await unzip(buf), parse = t => new DOMParser().parseFromString(t, 'application/xml');
    const ssXml = await get('xl/sharedStrings.xml');
    const shared = ssXml ? tags(parse(ssXml), 'si').map(si => tags(si, 't').map(t => t.textContent).join('')) : [];
    const sheet = await get('xl/worksheets/sheet1.xml');
    if (!sheet) throw new Error('첫 번째 시트를 찾을 수 없습니다.');
    const rows = [];
    tags(parse(sheet), 'row').forEach(row => {
      const vals = [];
      tags(row, 'c').forEach(c => {
        const m = /^([A-Z]+)/.exec(c.getAttribute('r') || '');
        let idx = vals.length;
        if (m) { idx = 0; for (const ch of m[1]) idx = idx * 26 + ch.charCodeAt(0) - 64; idx -= 1; }
        while (vals.length <= idx) vals.push('');
        const t = c.getAttribute('t'), v = tags(c, 'v')[0];
        let val = '';
        if (t === 'inlineStr') val = tags(c, 't').map(x => x.textContent).join('');
        else if (!v) val = '';
        else if (t === 's') val = shared[Number(v.textContent)] || '';
        else if (t === 'str' || t === 'b' || t === 'e') val = v.textContent;
        else val = Number(v.textContent);
        vals[idx] = typeof val === 'string' ? val.trim() : val;
      });
      if (vals.some(x => x !== '')) rows.push(vals);
    });
    return rows;
  }
  function excelDate(v) {
    if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    const s = String(v).trim().replace(/[./]/g, '-');
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s) || /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (!m) return String(v);  // 서버에서 형식 오류로 안내
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  // 가져오기 양식(사업장·품목·로트·유효기한·수량)을 서버로 보낼 행으로 바꾼다.
  async function readImport(buf) {
    const rows = await read(buf);
    if (!rows.length) throw new Error('빈 파일입니다.');
    const head = rows[0].map(c => String(c).replace(/\s/g, '')), col = {};
    for (const k of ['사업장', '품목', '로트', '유효기한', '수량']) {
      col[k] = head.indexOf(k);
      if (col[k] < 0) throw new Error(`첫 줄에 '${k}' 열이 필요합니다. 양식 파일을 내려받아 사용하세요.`);
    }
    const out = rows.slice(1).map((r, i) => {
      const g = k => (r[col[k]] === undefined ? '' : r[col[k]]);
      return { row: i + 2, site: String(g('사업장')), item: String(g('품목')), lot_no: String(g('로트')), expiry: excelDate(g('유효기한')), qty: g('수량') };
    });
    if (!out.length) throw new Error('등록할 행이 없습니다.');
    return out;
  }

  return { write, read, readImport, exportState, template, download };
})();
