'use strict';

const { loadCases, FORM_TYPES, normalizeFormType } = require('./cases');
const { loadSubmissions } = require('./forms');
const { loadRecords } = require('./discipline');
const { loadTransfers } = require('./personnel');

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function timeValue(value) {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function sortByTime(items) {
  return items.sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));
}

// Check whether a text mentions the officer (by badge number or full name)
function mentionsOfficer(value, officer) {
  const raw = cleanText(value);
  if (!raw) return false;
  if (officer.username && raw.includes(officer.username)) return true;
  const name = cleanText(officer.displayName);
  return name.length >= 2 && raw.includes(name);
}

function collectCases(officer) {
  const items = [];

  for (const record of loadCases()) {
    const formType = normalizeFormType(record.formType);
    const roles = [];

    if (record.createdBy === officer.username) roles.push('建档人');
    const lead = formType === 'gang' ? record.leadDetective : record.lead;
    if (mentionsOfficer(lead, officer)) {
      roles.push(formType === 'gang' ? '调查负责人' : '主办警员');
    }
    if (mentionsOfficer(record.assistingOfficers, officer)) roles.push('协助警员');

    if (!roles.length) continue;

    const form = FORM_TYPES.find((entry) => entry.id === formType);
    items.push({
      id: record.id,
      formType,
      formName: form ? form.name : '案件档案',
      caseNo: record.caseNo || '—',
      title:
        formType === 'gang'
          ? record.gangName || '帮派统计'
          : (record.type || '案件') + '案件',
      status: record.status || '—',
      role: roles.join(' / '),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  return sortByTime(items);
}

function collectForms(officer, includeSensitive) {
  if (!includeSensitive) return [];

  const items = [];
  for (const record of loadSubmissions()) {
    const values =
      record.data && typeof record.data === 'object' ? Object.values(record.data) : [];
    const isRelated =
      record.submittedBy === officer.username ||
      values.some((value) => mentionsOfficer(value, officer));
    if (!isRelated) continue;

    items.push({
      id: record.id,
      templateName: record.templateName || '表单',
      data: record.data || {},
      submittedBy: record.submittedBy,
      submittedByName: record.submittedByName || record.submittedBy,
      createdAt: record.createdAt,
      pdfUrl: '/api/forms/' + encodeURIComponent(record.id) + '/pdf',
    });
  }

  return sortByTime(items);
}

function collectDiscipline(officer, includeSensitive) {
  if (!includeSensitive) return [];

  return sortByTime(
    loadRecords()
      .filter((record) => record.username === officer.username)
      .map((record) => ({
        id: record.id,
        type: record.type,
        reason: record.reason,
        actor: record.actor,
        actorRank: record.actorRank,
        createdAt: record.createdAt,
      }))
  );
}

function collectTransfers(officer) {
  return sortByTime(
    loadTransfers()
      .filter((record) => record.username === officer.username)
      .map((record) => ({
        id: record.id,
        from: record.from,
        to: record.to,
        note: record.note,
        actor: record.actor,
        actorRank: record.actorRank,
        createdAt: record.createdAt,
      }))
  );
}

function buildOfficerDocuments(officer, options) {
  const includeSensitive = Boolean(options && options.includeSensitive);
  return {
    cases: collectCases(officer),
    forms: collectForms(officer, includeSensitive),
    discipline: collectDiscipline(officer, includeSensitive),
    transfers: collectTransfers(officer),
  };
}

module.exports = {
  buildOfficerDocuments,
  mentionsOfficer,
};
