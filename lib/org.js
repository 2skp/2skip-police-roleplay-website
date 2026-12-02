'use strict';

// Organisation tree: 局 (unit, see personnel.js UNITS) -> 分局/处 (division) -> 科组 (section).
// Edit this list to add or rename divisions; officers whose saved division no longer exists fall back to none.
const ORG = {
  '局长办公室': [
    { name: '参谋处', sections: ['秘书组', '法务组'] },
  ],
  '行政服务局': [
    { name: '通讯调度处', sections: ['接警组', '调度组'] },
    { name: '档案处', sections: ['文书档案组', '证物管理组'] },
  ],
  '专业标准局': [
    { name: '内务处', sections: ['投诉调查组', '刑事调查组'] },
    { name: '风纪审查处', sections: ['武力审查组', '纪律审查组'] },
  ],
  '人事部': [
    { name: '人事处', sections: ['招聘组', '人事档案组'] },
  ],
  '警探局': [
    { name: '抢劫凶杀处', sections: ['凶杀组', '抢劫组'] },
    { name: '帮派与毒品处', sections: ['帮派组', '缉毒组'] },
    { name: '商业犯罪处', sections: ['诈骗组', '车辆盗窃组'] },
    { name: '特别调查处', sections: ['监视组', '重案组'] },
  ],
  '反恐与特种作战局': [
    { name: '特种行动处', sections: ['SWAT 组', 'K9 组'] },
    { name: '空中支援处', sections: ['飞行组', '维修组'] },
    { name: '反恐情报处', sections: ['情报组', '排爆组'] },
  ],
  '培训局': [
    { name: '警察学院', sections: ['新警培训组', 'FTO 管理组'] },
    { name: '在职培训处', sections: ['射击训练组', '驾驶训练组'] },
  ],
  '公共关系局': [
    { name: '媒体关系处', sections: ['新闻组', '社区关系组'] },
  ],
  '中央行动局': [
    { name: '任务街分局', sections: ['巡逻组', '交通组', '值班指挥组'] },
    { name: '维斯普奇分局', sections: ['巡逻组', '交通组', '值班指挥组'] },
    { name: '戴维斯分局', sections: ['巡逻组', '交通组', '值班指挥组'] },
    { name: '罗克福德山分局', sections: ['巡逻组', '交通组', '值班指挥组'] },
    { name: '藤木分局', sections: ['巡逻组', '交通组', '值班指挥组'] },
    { name: '拉梅萨分局', sections: ['巡逻组', '交通组', '值班指挥组'] },
  ],
  '后勤服务部': [
    { name: '装备处', sections: ['装备组', '车辆组'] },
  ],
};

function findDivision(unit, division) {
  return (ORG[unit] || []).find((d) => d.name === division) || null;
}

// Returns a valid { division, section } for the unit; anything unknown becomes ''.
function normalizeAssignment(unit, division, section) {
  const div = findDivision(unit, typeof division === 'string' ? division : '');
  if (!div) return { division: '', section: '' };
  const sec = typeof section === 'string' && div.sections.includes(section) ? section : '';
  return { division: div.name, section: sec };
}

function isValidAssignment(unit, division, section) {
  const n = normalizeAssignment(unit, division, section);
  return n.division === (division || '') && n.section === (section || '');
}

function formatAssignment(user) {
  return [user.unit, user.division, user.section].filter(Boolean).join(' · ');
}

module.exports = { ORG, findDivision, normalizeAssignment, isValidAssignment, formatAssignment };
