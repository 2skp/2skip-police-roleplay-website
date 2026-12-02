'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const MAIL_FILE = path.join(DATA_DIR, 'mail.json');
const MAX_MESSAGES = 2000;
const MAX_RECIPIENTS = 200;
const MAX_SUBJECT = 100;
const MAX_BODY = 5000;

function loadMail() {
  try {
    if (!fs.existsSync(MAIL_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(MAIL_FILE, 'utf8'));
    return parsed && Array.isArray(parsed.messages) ? parsed.messages : [];
  } catch {
    return [];
  }
}

function saveMail(messages) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Drop messages every party has deleted, then cap the store (newest first)
  const kept = messages
    .filter((m) => !(m.senderDeleted && m.to.every((u) => (m.deletedBy || []).includes(u))))
    .slice(0, MAX_MESSAGES);
  const tmp = `${MAIL_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ messages: kept }, null, 2), 'utf8');
  fs.renameSync(tmp, MAIL_FILE);
  return kept;
}

function canSee(message, username) {
  return (
    (message.from === username && !message.senderDeleted) ||
    (message.to.includes(username) && !(message.deletedBy || []).includes(username))
  );
}

function summarize(message, username) {
  return {
    id: message.id,
    from: message.from,
    fromName: message.fromName,
    toLabel: message.toLabel,
    toCount: message.to.length,
    subject: message.subject,
    body: message.body,
    createdAt: message.createdAt,
    unread: message.to.includes(username) && !(message.readBy || []).includes(username),
    readCount: (message.readBy || []).length,
  };
}

function listMail(username, box) {
  return loadMail()
    .filter((m) => canSee(m, username))
    .filter((m) => (box === 'sent' ? m.from === username : m.to.includes(username)))
    .map((m) => summarize(m, username));
}

function unreadCount(username) {
  return loadMail().filter(
    (m) => canSee(m, username) && m.to.includes(username) && !(m.readBy || []).includes(username)
  ).length;
}

function appendMail(message) {
  const messages = loadMail();
  messages.unshift(message);
  saveMail(messages);
  return message;
}

// action: 'read' marks read for a recipient; 'delete' hides it for the caller. Returns false if not visible.
function updateMail(id, username, action) {
  const messages = loadMail();
  const message = messages.find((m) => m.id === id);
  if (!message || !canSee(message, username)) return false;
  if (action === 'read' && message.to.includes(username)) {
    message.readBy = Array.from(new Set([...(message.readBy || []), username]));
  }
  if (action === 'delete') {
    if (message.from === username) message.senderDeleted = true;
    if (message.to.includes(username)) {
      message.deletedBy = Array.from(new Set([...(message.deletedBy || []), username]));
    }
  }
  saveMail(messages);
  return true;
}

module.exports = {
  MAX_RECIPIENTS,
  MAX_SUBJECT,
  MAX_BODY,
  listMail,
  unreadCount,
  appendMail,
  updateMail,
};
