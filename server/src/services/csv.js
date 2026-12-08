/**
 * RFC 4180 CSV with spreadsheet-formula neutralising:
 * cells starting with = + - @ are prefixed with ' so Excel never executes them.
 */
export function toCsv(rows) {
  return rows
    .map((r) =>
      r
        .map((v) => {
          let s = v == null ? '' : String(v);
          if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
          return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\r\n');
}

export function sendCsv(res, filename, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"`);
  res.send('﻿' + toCsv(rows)); // BOM so Excel reads UTF-8
}
