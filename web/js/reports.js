// Parsing and checking a report upload file. Pure logic, no DOM.

// Accepts a JSON array or JSON Lines. Returns { items, errs }.
export function parseReportFile(text) {
  const trimmed = text.replace(/^﻿/, '').trim();
  let items;
  if (trimmed.startsWith('[')) items = JSON.parse(trimmed);
  else {
    items = trimmed.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
      try { return JSON.parse(l); } catch { throw new Error(`Line ${i + 1} is not valid JSON.`); }
    });
  }
  const errs = [];
  const seen = new Set();
  items.forEach((it, i) => {
    const w = `Item ${i + 1}${it?.external_id ? ` (${it.external_id})` : ''}`;
    if (!it || typeof it !== 'object' || Array.isArray(it)) { errs.push(`${w}: not an object.`); return; }
    if (!it.external_id || typeof it.external_id !== 'string') errs.push(`${w}: missing "external_id".`);
    else if (seen.has(it.external_id)) errs.push(`${w}: duplicate external_id.`);
    seen.add(it.external_id);
    if (!it.title || typeof it.title !== 'string') errs.push(`${w}: missing "title".`);
    if (!it.body_md || typeof it.body_md !== 'string') errs.push(`${w}: missing "body_md".`);
    if (it.case_md != null && typeof it.case_md !== 'string') errs.push(`${w}: "case_md" must be a string.`);
    if (it.source != null) {
      if (typeof it.source !== 'object') errs.push(`${w}: "source" must be an object.`);
      else if (!['ai', 'dietitian', 'other'].includes(it.source.type)) errs.push(`${w}: source.type must be ai, dietitian or other.`);
    }
  });
  return { items, errs };
}
