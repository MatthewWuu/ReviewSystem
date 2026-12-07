// Parsing and checking a report upload file. Pure logic, no DOM.

// Report text as it is stored at submission: template guidance written as
// <!-- comments --> is removed and runs of blank lines collapsed. Mirrors
// submit_writing() in schema.sql.
export function cleanReportText(md) {
  return String(md || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

function parseItems(text) {
  const trimmed = text.replace(/^﻿/, '').trim();
  if (trimmed.startsWith('[')) return JSON.parse(trimmed);
  return trimmed.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l); } catch { throw new Error(`Line ${i + 1} is not valid JSON.`); }
  });
}

// Cases for dietitians to write reports for. Returns { items, errs }.
export function parseCaseFile(text) {
  const items = parseItems(text);
  const errs = [];
  const seen = new Set();
  items.forEach((it, i) => {
    const w = `Item ${i + 1}${it?.external_id ? ` (${it.external_id})` : ''}`;
    if (!it || typeof it !== 'object' || Array.isArray(it)) { errs.push(`${w}: not an object.`); return; }
    if (!it.external_id || typeof it.external_id !== 'string') errs.push(`${w}: missing "external_id".`);
    else if (seen.has(it.external_id)) errs.push(`${w}: duplicate external_id.`);
    seen.add(it.external_id);
    if (!it.title || typeof it.title !== 'string') errs.push(`${w}: missing "title".`);
    if (!it.case_md || typeof it.case_md !== 'string') errs.push(`${w}: missing "case_md".`);
    if (it.template_md != null && typeof it.template_md !== 'string') errs.push(`${w}: "template_md" must be a string.`);
    if (it.case_group != null && typeof it.case_group !== 'string') errs.push(`${w}: "case_group" must be a string.`);
    if (it.body_md != null) errs.push(`${w}: has "body_md"; this looks like a report file (use Admin → Reports).`);
  });
  return { items, errs };
}

// Accepts a JSON array or JSON Lines. Returns { items, errs }.
export function parseReportFile(text) {
  const items = parseItems(text);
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
