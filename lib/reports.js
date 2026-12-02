'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const REPORTS_FILE = path.join(DATA_DIR, 'reports.json');
const MAX_REPORTS = 1000;

const STATUSES = ['待审核', '已审核', '退回'];
const YES_NO = ['是', '否'];
const INJURY = ['无', '轻伤', '重伤', '死亡'];

// Report template registry: add a template here and the page renders it automatically.
// Field types: text, textarea, datetime, select. Every template also gets caseNo (optional link to a case).
const REPORT_TYPES = [
  {
    id: 'arrest',
    name: '逮捕报告',
    prefix: 'RA',
    fields: [
      { key: 'suspectName', label: '嫌疑人姓名', type: 'text', required: true, max: 60 },
      { key: 'suspectId', label: '嫌疑人证件号', type: 'text', max: 40 },
      { key: 'occurredAt', label: '逮捕时间', type: 'datetime', required: true },
      { key: 'location', label: '逮捕地点', type: 'text', required: true, max: 120 },
      { key: 'charges', label: '指控罪名', type: 'textarea', required: true, max: 1000 },
      { key: 'miranda', label: '已宣读米兰达权利', type: 'select', required: true, options: YES_NO },
      { key: 'evidence', label: '扣押物证', type: 'textarea', max: 2000 },
      { key: 'involvedOfficers', label: '在场警员', type: 'text', max: 200 },
      { key: 'narrative', label: '经过陈述', type: 'textarea', required: true, max: 5000 },
    ],
  },
  {
    id: 'incident',
    name: '事件报告',
    prefix: 'IR',
    fields: [
      { key: 'category', label: '事件类别', type: 'select', required: true, options: ['交通事故', '治安事件', '斗殴', '火警', '求助', '其他'] },
      { key: 'occurredAt', label: '发生时间', type: 'datetime', required: true },
      { key: 'location', label: '发生地点', type: 'text', required: true, max: 120 },
      { key: 'involved', label: '涉事人员', type: 'textarea', max: 1000 },
      { key: 'involvedOfficers', label: '处置警员', type: 'text', max: 200 },
      { key: 'narrative', label: '经过陈述', type: 'textarea', required: true, max: 5000 },
    ],
  },
  {
    id: 'uof',
    name: '武力使用报告',
    prefix: 'UF',
    fields: [
      { key: 'occurredAt', label: '发生时间', type: 'datetime', required: true },
      { key: 'location', label: '发生地点', type: 'text', required: true, max: 120 },
      { key: 'subjectName', label: '对象姓名', type: 'text', required: true, max: 60 },
      { key: 'forceLevel', label: '武力类型', type: 'select', required: true, options: ['徒手控制', '胡椒喷雾', '警棍', '电击枪', 'K9', '致命武力'] },
      { key: 'subjectInjury', label: '对象受伤情况', type: 'select', required: true, options: INJURY },
      { key: 'officerInjury', label: '警员受伤情况', type: 'select', required: true, options: INJURY },
      { key: 'reason', label: '使用武力的理由', type: 'textarea', required: true, max: 2000 },
      { key: 'involvedOfficers', label: '在场警员', type: 'text', max: 200 },
      { key: 'narrative', label: '经过陈述', type: 'textarea', required: true, max: 5000 },
    ],
  },
];

const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function getType(id) {
  return REPORT_TYPES.find((t) => t.id === id) || null;
}

function validateReport(type, input) {
  const source = input && typeof input === 'object' ? input : {};
  const values = {};
  for (const field of type.fields) {
    const value = typeof source[field.key] === 'string' ? source[field.key].trim() : '';
    if (!value && field.required) {
      throw Object.assign(new Error(`请填写${field.label}`), { status: 400 });
    }
    if (value && field.max && value.length > field.max) {
      throw Object.assign(new Error(`${field.label}不能超过 ${field.max} 个字符`), { status: 400 });
    }
    if (value && field.type === 'select' && !field.options.includes(value)) {
      throw Object.assign(new Error(`${field.label}选项无效`), { status: 400 });
    }
    if (value && field.type === 'datetime' && !DATETIME_RE.test(value)) {
      throw Object.assign(new Error(`${field.label}格式不正确`), { status: 400 });
    }
    values[field.key] = value;
  }
  const caseNo = typeof source.caseNo === 'string' ? source.caseNo.trim().toUpperCase() : '';
  values.caseNo = caseNo.slice(0, 20);
  return values;
}

function loadStore() {
  try {
    if (!fs.existsSync(REPORTS_FILE)) return { seq: {}, reports: [] };
    const parsed = JSON.parse(fs.readFileSync(REPORTS_FILE, 'utf8'));
    return {
      seq: parsed && parsed.seq && typeof parsed.seq === 'object' ? parsed.seq : {},
      reports: parsed && Array.isArray(parsed.reports) ? parsed.reports : [],
    };
  } catch {
    return { seq: {}, reports: [] };
  }
}

function saveStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  store.reports = store.reports.slice(0, MAX_REPORTS);
  const tmp = `${REPORTS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, REPORTS_FILE);
}

function loadReports() {
  return loadStore().reports;
}

function findReport(id) {
  return loadReports().find((r) => r.id === id) || null;
}

// author: publicUser of the filing officer; owner unit/division come from the author's assignment
function createReport(type, values, author) {
  const store = loadStore();
  const seq = (Number(store.seq[type.id]) || 0) + 1;
  store.seq[type.id] = seq;
  const now = new Date().toISOString();
  const record = {
    id: crypto.randomUUID(),
    type: type.id,
    reportNo: `${type.prefix}-${String(seq).padStart(5, '0')}`,
    ...values,
    status: '待审核',
    ownerUnit: author.unit && author.unit !== '待分配' ? author.unit : '',
    ownerDivision: author.division || '',
    author: author.username,
    authorName: author.displayName || author.username,
    authorRank: author.rank,
    review: null,
    createdAt: now,
    updatedAt: now,
  };
  store.reports.unshift(record);
  saveStore(store);
  return record;
}

function updateReport(id, values) {
  const store = loadStore();
  const target = store.reports.find((r) => r.id === id);
  if (!target) throw Object.assign(new Error('文书不存在'), { status: 404 });
  Object.assign(target, values, { status: '待审核', updatedAt: new Date().toISOString() });
  saveStore(store);
  return target;
}

function reviewReport(id, status, comment, reviewer) {
  if (status !== '已审核' && status !== '退回') {
    throw Object.assign(new Error('审核结果无效'), { status: 400 });
  }
  const store = loadStore();
  const target = store.reports.find((r) => r.id === id);
  if (!target) throw Object.assign(new Error('文书不存在'), { status: 404 });
  const now = new Date().toISOString();
  target.status = status;
  target.review = {
    by: reviewer.username,
    byName: reviewer.displayName || reviewer.username,
    byRank: reviewer.rank,
    comment: String(comment || '').trim().slice(0, 500),
    at: now,
  };
  target.updatedAt = now;
  saveStore(store);
  return target;
}

function removeReport(id) {
  const store = loadStore();
  const index = store.reports.findIndex((r) => r.id === id);
  if (index === -1) return null;
  const [removed] = store.reports.splice(index, 1);
  saveStore(store);
  return removed;
}

module.exports = {
  REPORT_TYPES,
  STATUSES,
  getType,
  validateReport,
  loadReports,
  findReport,
  createReport,
  updateReport,
  reviewReport,
  removeReport,
};
