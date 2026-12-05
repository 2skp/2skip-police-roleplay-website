'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { getRanks, ADMIN_RANK_ID } = require('./ranks');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SUBMISSIONS_FILE = path.join(DATA_DIR, 'forms.json');
const MAX_SUBMISSIONS = 500;

// Read live from the rank registry: active, non-Admin rank names
function formRanks() {
  return getRanks().filter((rank) => rank.id !== ADMIN_RANK_ID && !rank.disabled).map((rank) => rank.name);
}

// Form template registry: add new templates here
const FORM_TEMPLATES = [
  {
    id: 'promotion',
    name: '晋升表单',
    description: '登记上级对下级的晋升报告',
    fields: [
      {
        key: 'username',
        label: '警员',
        type: 'officer',
        required: true,
        maxLength: 32,
        placeholder: '搜索警员姓名或警号',
      },
      {
        key: 'name',
        label: '姓名',
        type: 'text',
        required: true,
        readonly: true,
      },
      {
        key: 'currentRank',
        label: '现任职级',
        type: 'text',
        required: true,
        readonly: true,
      },
      {
        key: 'targetRank',
        label: '晋升职级',
        type: 'select',
        required: true,
        get options() {
          return formRanks();
        },
      },
    ],
  },
];

function listTemplates() {
  return FORM_TEMPLATES;
}

function getTemplate(id) {
  return FORM_TEMPLATES.find((template) => template.id === id) || null;
}

function validateSubmission(template, input) {
  const source = input && typeof input === 'object' ? input : {};
  const values = {};
  for (const field of template.fields) {
    let value = source[field.key];
    value = typeof value === 'string' ? value.trim() : '';
    if (!value && field.required) {
      throw Object.assign(new Error(`请填写${field.label}`), { status: 400 });
    }
    if (field.maxLength && value.length > field.maxLength) {
      throw Object.assign(new Error(`${field.label}长度不能超过 ${field.maxLength} 个字符`), {
        status: 400,
      });
    }
    if (field.type === 'select' && value && !field.options.includes(value)) {
      throw Object.assign(new Error(`${field.label}选项无效`), { status: 400 });
    }
    values[field.key] = value;
  }
  return values;
}

function loadSubmissions() {
  try {
    if (!fs.existsSync(SUBMISSIONS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(SUBMISSIONS_FILE, 'utf8'));
    return parsed && Array.isArray(parsed.submissions) ? parsed.submissions : [];
  } catch {
    return [];
  }
}

function saveSubmissions(submissions) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const trimmed = submissions.slice(0, MAX_SUBMISSIONS);
  const tmp = `${SUBMISSIONS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ submissions: trimmed }, null, 2), 'utf8');
  fs.renameSync(tmp, SUBMISSIONS_FILE);
  return trimmed;
}

function appendSubmission(record) {
  const submissions = loadSubmissions();
  submissions.unshift(record);
  saveSubmissions(submissions);
  return record;
}

function removeSubmission(id) {
  const submissions = loadSubmissions();
  const index = submissions.findIndex((item) => item.id === id);
  if (index === -1) return null;
  const [removed] = submissions.splice(index, 1);
  saveSubmissions(submissions);
  return removed;
}

function createSubmission(template, values, actor) {
  return {
    id: crypto.randomUUID(),
    templateId: template.id,
    templateName: template.name,
    data: values,
    submittedBy: actor.username,
    submittedByName: actor.displayName || actor.username,
    submittedByRank: actor.rank,
    createdAt: new Date().toISOString(),
  };
}

module.exports = {
  FORM_TEMPLATES,
  listTemplates,
  getTemplate,
  validateSubmission,
  loadSubmissions,
  appendSubmission,
  removeSubmission,
  createSubmission,
};
