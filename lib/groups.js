'use strict';

// Role groups: cross-department qualifications an officer can hold in addition to rank and unit.
// Add or remove entries here; ids are stored on user records, so do not rename an existing id.
const GROUPS = [
  { id: 'fto', name: 'FTO 带训官', short: 'FTO' },
  { id: 'swat', name: 'SWAT 特警队', short: 'SWAT' },
  { id: 'k9', name: 'K9 警犬队', short: 'K9' },
  { id: 'asd', name: '空中支援', short: 'ASD' },
  { id: 'motor', name: '摩托车队', short: 'MOTOR' },
  { id: 'traffic', name: '交通执法', short: 'TRAFFIC' },
  { id: 'recruitment', name: '招募组', short: 'RECRUIT' },
  { id: 'ia', name: '内务调查', short: 'IA' },
  { id: 'reserve', name: '预备警员', short: 'RESERVE' },
  { id: 'probation', name: '试用期警员', short: 'PROBIE' },
];

const GROUP_IDS = new Set(GROUPS.map((group) => group.id));

function isValidGroup(id) {
  return GROUP_IDS.has(id);
}

// Keep only known ids, deduplicated, in registry order
function normalizeGroups(input) {
  if (!Array.isArray(input)) return [];
  const wanted = new Set(input.filter((id) => typeof id === 'string'));
  return GROUPS.filter((group) => wanted.has(group.id)).map((group) => group.id);
}

function hasGroup(user, id) {
  return Boolean(user) && Array.isArray(user.groups) && user.groups.includes(id);
}

module.exports = {
  GROUPS,
  isValidGroup,
  normalizeGroups,
  hasGroup,
};
