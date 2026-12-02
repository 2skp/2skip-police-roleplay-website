'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CASES_FILE = path.join(DATA_DIR, 'cases.json');
const MAX_CASES = 500;

// Record form types
const FORM_TYPES = [
  { id: 'case', name: '案件归档表', prefix: 'PD' },
  { id: 'gang', name: '帮派统计', prefix: 'GB' },
];

// Case types
const CASE_TYPES = ['盗窃', '抢劫', '凶杀', '毒品', '诈骗', '交通肇事', '其他'];

// Record statuses
const CASE_STATUSES = ['侦办中', '已结案', '已归档'];
const DEFAULT_STATUS = '侦办中';

// Gang activity statuses
const OPERATIONAL_STATUS = ['活跃', '休眠', '解散', '未知'];

// Intelligence reliability levels
const INTELLIGENCE_RELIABILITY = ['高', '中', '低', '待核实'];

// Max length of text fields in the case archive form
const CASE_FIELD_LIMITS = {
  incidentAt: 40,
  location: 120,
  lead: 60,
  assistingOfficers: 200,
  involvedPersons: 500,
  victimInfo: 500,
  suspectInfo: 500,
  summary: 2000,
  evidence: 1000,
  witnessStatements: 1000,
  arrestInfo: 1000,
  charges: 500,
  useOfForce: 500,
  attachments: 500,
  followUp: 2000,
  disposition: 500,
  supervisorReview: 500,
};

// Max length of text fields in the gang statistics form
const GANG_FIELD_LIMITS = {
  gangName: 80,
  aliases: 200,
  leadDetective: 60,
  assignedDivision: 60,
  jurisdiction: 120,
  dateOpened: 40,
  organizationalBackground: 2000,
  gangAffiliation: 500,
  knownTerritory: 300,
  structureLeadership: 2000,
  associatedGangs: 500,
  confirmedMembers: 2000,
  unverifiedAssociates: 2000,
  keyMemberProfiles: 2000,
  membershipAssociations: 2000,
  suspectedActivities: 1000,
  confirmedActivities: 1000,
  relatedCaseNumbers: 500,
  weaponsNarcotics: 1000,
  violentIncidents: 1000,
  intelligenceSources: 1000,
  evidenceDocuments: 1000,
  witnessStatements: 1000,
  preliminaryFindings: 2000,
  unverifiedInformation: 1000,
  furtherActions: 2000,
  operationalStatus: 20,
  intelligenceReliability: 20,
  detectiveAssessment: 2000,
  disposition: 500,
  supervisorReview: 500,
  supervisorSignature: 60,
};

const FIELD_LIMITS = { case: CASE_FIELD_LIMITS, gang: GANG_FIELD_LIMITS };

function normalizeFormType(value) {
  return value === 'gang' ? 'gang' : 'case';
}

function isValidType(type) {
  return CASE_TYPES.includes(type);
}

function isValidStatus(status) {
  return CASE_STATUSES.includes(status);
}

function loadStore() {
  const emptySeq = { case: 0, gang: 0 };
  try {
    if (!fs.existsSync(CASES_FILE)) return { seq: emptySeq, cases: [] };
    const parsed = JSON.parse(fs.readFileSync(CASES_FILE, 'utf8'));
    if (!parsed || !Array.isArray(parsed.cases)) return { seq: emptySeq, cases: [] };

    const seq = { case: 0, gang: 0 };
    if (typeof parsed.seq === 'number' && parsed.seq > 0) {
      seq.case = parsed.seq;
    } else if (parsed.seq && typeof parsed.seq === 'object') {
      seq.case = Number.isInteger(parsed.seq.case) ? Math.max(0, parsed.seq.case) : 0;
      seq.gang = Number.isInteger(parsed.seq.gang) ? Math.max(0, parsed.seq.gang) : 0;
    }

    for (const item of parsed.cases) {
      const type = normalizeFormType(item.formType);
      const match = /^[A-Z]+-(\d+)$/.exec(String(item.caseNo || ''));
      if (match) seq[type] = Math.max(seq[type], Number(match[1]));
    }

    return { seq, cases: parsed.cases };
  } catch {
    return { seq: emptySeq, cases: [] };
  }
}

function saveStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const trimmed = store.cases.slice(0, MAX_CASES);
  const tmp = `${CASES_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ seq: store.seq, cases: trimmed }, null, 2), 'utf8');
  fs.renameSync(tmp, CASES_FILE);
  return trimmed;
}

function loadCases() {
  return loadStore().cases;
}

function findCase(id) {
  return loadCases().find((item) => item.id === id) || null;
}

function padNumber(value) {
  return String(value).padStart(5, '0');
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function localDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return (
    date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    'T' + pad(date.getHours()) + ':' + pad(date.getMinutes())
  );
}

function normalizeDateTime(value, label, required) {
  const raw = cleanText(value, 40);
  if (!raw) {
    if (required) throw Object.assign(new Error('请选择' + label), { status: 400 });
    return '';
  }
  const date = new Date(raw.replace(' ', 'T'));
  if (isNaN(date.getTime())) {
    throw Object.assign(new Error(label + '格式不正确'), { status: 400 });
  }
  return raw;
}

function buildValues(formType, input) {
  const source = input && typeof input === 'object' ? input : {};
  const limits = FIELD_LIMITS[formType];
  const values = {};
  for (const key of Object.keys(limits)) {
    values[key] = cleanText(source[key], limits[key]);
  }

  const status = cleanText(source.status, 12) || DEFAULT_STATUS;
  if (!isValidStatus(status)) {
    throw Object.assign(new Error('档案状态无效'), { status: 400 });
  }
  values.status = status;

  if (formType === 'case') {
    const type = cleanText(source.type, 12);
    if (!isValidType(type)) throw Object.assign(new Error('请选择案件类型'), { status: 400 });
    values.type = type;
    values.incidentAt = normalizeDateTime(source.incidentAt, '案发日期与时间', true);
    if (!values.location) throw Object.assign(new Error('请输入案发地点'), { status: 400 });
    if (!values.lead) throw Object.assign(new Error('请输入主办警员'), { status: 400 });
    if (!values.summary) throw Object.assign(new Error('请填写案件经过'), { status: 400 });
  } else {
    values.dateOpened = normalizeDateTime(
      values.dateOpened || localDateTime(new Date()),
      '建档日期',
      false
    ) || localDateTime(new Date());
    if (!values.gangName) throw Object.assign(new Error('请输入调查组织名称'), { status: 400 });
    if (!values.leadDetective) throw Object.assign(new Error('请输入调查负责人'), { status: 400 });
    if (values.operationalStatus && !OPERATIONAL_STATUS.includes(values.operationalStatus)) {
      throw Object.assign(new Error('组织活动状态无效'), { status: 400 });
    }
    if (
      values.intelligenceReliability &&
      !INTELLIGENCE_RELIABILITY.includes(values.intelligenceReliability)
    ) {
      throw Object.assign(new Error('情报可信度无效'), { status: 400 });
    }
  }

  return values;
}

// owner: { unit, division } already validated by the caller; '' means unassigned
function createCase(actor, formType, input, owner) {
  const type = normalizeFormType(formType);
  const values = buildValues(type, input);
  const form = FORM_TYPES.find((item) => item.id === type);
  const store = loadStore();
  const seq = store.seq[type] + 1;
  const now = new Date().toISOString();

  const record = {
    id: crypto.randomUUID(),
    formType: type,
    caseNo: form.prefix + '-' + padNumber(seq),
    ...values,
    ownerUnit: (owner && owner.unit) || '',
    ownerDivision: (owner && owner.division) || '',
    createdBy: actor.username,
    createdByName: actor.displayName || actor.username,
    createdByRank: actor.rank,
    createdAt: now,
    updatedAt: now,
  };

  store.seq[type] = seq;
  store.cases.unshift(record);
  saveStore(store);
  return record;
}

function updateCase(id, input) {
  const store = loadStore();
  const target = store.cases.find((item) => item.id === id);
  if (!target) throw Object.assign(new Error('档案不存在'), { status: 404 });

  const type = normalizeFormType(target.formType);
  const values = buildValues(type, input);
  Object.assign(target, values, { updatedAt: new Date().toISOString() });
  saveStore(store);
  return target;
}

function updateCaseStatus(id, status) {
  if (!isValidStatus(status)) {
    throw Object.assign(new Error('档案状态无效'), { status: 400 });
  }
  const store = loadStore();
  const target = store.cases.find((item) => item.id === id);
  if (!target) throw Object.assign(new Error('档案不存在'), { status: 404 });
  target.status = status;
  target.updatedAt = new Date().toISOString();
  saveStore(store);
  return target;
}

function updateCaseOwner(id, unit, division) {
  const store = loadStore();
  const target = store.cases.find((item) => item.id === id);
  if (!target) throw Object.assign(new Error('档案不存在'), { status: 404 });
  target.ownerUnit = unit || '';
  target.ownerDivision = division || '';
  target.updatedAt = new Date().toISOString();
  saveStore(store);
  return target;
}

function removeCase(id) {
  const store = loadStore();
  const index = store.cases.findIndex((item) => item.id === id);
  if (index === -1) return null;
  const [removed] = store.cases.splice(index, 1);
  saveStore(store);
  return removed;
}

module.exports = {
  FORM_TYPES,
  CASE_TYPES,
  CASE_STATUSES,
  DEFAULT_STATUS,
  OPERATIONAL_STATUS,
  INTELLIGENCE_RELIABILITY,
  normalizeFormType,
  isValidType,
  isValidStatus,
  loadCases,
  findCase,
  createCase,
  updateCase,
  updateCaseStatus,
  updateCaseOwner,
  removeCase,
};
