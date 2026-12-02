'use strict';

// Ranks are ordered from highest to lowest; a lower index means a higher rank
const RANKS = [
  'Admin',
  'Chief of Police',
  'Deputy Chief II',
  'Deputy Chief I',
  'Commander',
  'Captain',
  'Lieutenant',
  'Detective III',
  'Sergeant II',
  'Detective II',
  'Sergeant I',
  'Detective I',
  'Police Officer I+1',
  'Police Officer III',
  'Police Officer II',
  'Police Officer',
];

// Rank exclusive to admin accounts; never assignable to any other account
const EXCLUSIVE_RANK = 'Admin';
const DEFAULT_RANK = 'Police Officer';
// Deputy Chief I and above have management privileges
const ADMIN_RANK = 'Deputy Chief I';
const ADMIN_MIN_INDEX = RANKS.indexOf(ADMIN_RANK);
// Lieutenant and above may initiate transfers and fill out management forms
const SUPERVISORY_RANK = 'Lieutenant';

function rankIndex(rank) {
  return RANKS.indexOf(rank);
}

function isSupervisoryRank(user) {
  if (!user) return false;
  const index = rankIndex(user.rank);
  return index !== -1 && index <= rankIndex(SUPERVISORY_RANK);
}

function isValidRank(rank) {
  return rankIndex(rank) !== -1;
}

function isSystemAdmin(user) {
  return Boolean(user) && user.role === 'admin';
}

function isRankAdmin(user) {
  if (!user || user.role === 'admin') return false;
  if (user.rank === EXCLUSIVE_RANK) return false;
  return rankIndex(user.rank) !== -1 && rankIndex(user.rank) <= ADMIN_MIN_INDEX;
}

function isAdmin(user) {
  return isSystemAdmin(user) || isRankAdmin(user);
}

// Admin accounts always hold the Admin rank; a rank admin may only manage accounts ranking strictly below their own
function canManageUser(actor, target) {
  if (!isAdmin(actor) || !target) return false;
  if (target.role === 'admin' || target.rank === EXCLUSIVE_RANK) return false;
  if (isSystemAdmin(actor)) return true;
  return rankIndex(target.rank) > rankIndex(actor.rank);
}

// Assignable ranks: Admin is never offered; the system admin may assign all other ranks
function assignableRanks(actor) {
  if (!actor) return [];
  if (isSystemAdmin(actor)) return RANKS.filter((rank) => rank !== EXCLUSIVE_RANK);
  if (!isRankAdmin(actor)) return [];
  return RANKS.slice(rankIndex(actor.rank) + 1);
}

function canAssignRank(actor, rank) {
  if (rank === EXCLUSIVE_RANK) return false;
  return assignableRanks(actor).includes(rank);
}

module.exports = {
  RANKS,
  EXCLUSIVE_RANK,
  DEFAULT_RANK,
  ADMIN_RANK,
  ADMIN_MIN_INDEX,
  SUPERVISORY_RANK,
  rankIndex,
  isSupervisoryRank,
  isValidRank,
  isSystemAdmin,
  isRankAdmin,
  isAdmin,
  canManageUser,
  assignableRanks,
  canAssignRank,
};
