'use strict';

const { loadBranding } = require('./branding');

let ExcelJS = null;
function getExcelJS() {
  if (!ExcelJS) ExcelJS = require('exceljs');
  return ExcelJS;
}

// Layout follows the LAPD-provided templates "LAPD_Case_Archive_Form.xlsx" and "LAPD_Gang_Investigation_File.xlsx"
const COLOR = {
  titleFill: 'FF1F3A5F',
  headerFill: 'FF42658A',
  groupFill: 'FFDCE6F1',
  altFill: 'FFF4F7FA',
  border: 'FFB7C3D0',
  white: 'FFFFFFFF',
  titleText: 'FF1F3A5F',
};

const BORDER = {
  top: { style: 'thin', color: { argb: COLOR.border } },
  left: { style: 'thin', color: { argb: COLOR.border } },
  bottom: { style: 'thin', color: { argb: COLOR.border } },
  right: { style: 'thin', color: { argb: COLOR.border } },
};

const CASE_LAYOUT = {
  title: '案件归档表',
  subtitle: 'CASE REPORT',
  groups: [
    {
      title: '一、案件基本信息 / CASE INFORMATION',
      fields: [
        { label: '案件编号', key: 'caseNo' },
        { label: '案件类型', key: 'type' },
        { label: '案件状态', key: 'status' },
        { label: '案发日期与时间', key: 'incidentAt', format: 'datetime' },
        { label: '案发地点', key: 'location' },
        { label: '主办警员', key: 'lead' },
        { label: '协助警员', key: 'assistingOfficers' },
      ],
    },
    {
      title: '二、涉案人员 / INVOLVED PERSONS',
      fields: [
        { label: '涉案人员', key: 'involvedPersons' },
        { label: '受害者信息', key: 'victimInfo' },
        { label: '嫌疑人信息', key: 'suspectInfo' },
      ],
    },
    {
      title: '三、案件经过及证据 / INCIDENT & EVIDENCE',
      fields: [
        { label: '案件经过', key: 'summary' },
        { label: '现场证据', key: 'evidence' },
        { label: '证人陈述', key: 'witnessStatements' },
        { label: '随附文件及照片', key: 'attachments' },
      ],
    },
    {
      title: '四、执法及调查记录 / ENFORCEMENT & INVESTIGATION',
      fields: [
        { label: '逮捕情况', key: 'arrestInfo' },
        { label: '涉及罪名', key: 'charges' },
        { label: '使用武力情况', key: 'useOfForce' },
        { label: '后续调查记录', key: 'followUp' },
      ],
    },
    {
      title: '五、案件处理及审核 / DISPOSITION & REVIEW',
      fields: [
        { label: '案件处理结果', key: 'disposition' },
        { label: '主管审核', key: 'supervisorReview' },
        { label: '归档警员', key: 'filedBy', auto: 'filedBy' },
        { label: '归档日期', key: 'filedAt', auto: 'filedAt' },
      ],
    },
  ],
};

const GANG_LAYOUT = {
  title: '帮派及毒品调查档案',
  subtitle: 'GANG & NARCOTICS INVESTIGATION RECORD',
  groups: [
    {
      title: '一、档案基本信息 / FILE INFORMATION',
      fields: [
        { label: '档案编号', key: 'caseNo' },
        { label: '调查组织名称', key: 'gangName' },
        { label: '组织别名', key: 'aliases' },
        { label: '调查负责人', key: 'leadDetective' },
        { label: '所属部门', key: 'assignedDivision' },
        { label: '管辖区域', key: 'jurisdiction' },
        { label: '档案状态', key: 'status' },
        { label: '建档日期', key: 'dateOpened', format: 'datetime' },
      ],
    },
    {
      title: '二、组织背景 / ORGANIZATIONAL BACKGROUND',
      fields: [
        { label: '组织历史及背景', key: 'organizationalBackground' },
        { label: '组织关联体系', key: 'gangAffiliation' },
        { label: '主要活动区域', key: 'knownTerritory' },
        { label: '组织架构及领导人员', key: 'structureLeadership' },
        { label: '关联组织', key: 'associatedGangs' },
      ],
    },
    {
      title: '三、成员信息 / MEMBER INFORMATION',
      fields: [
        { label: '已确认成员', key: 'confirmedMembers' },
        { label: '待核实人员', key: 'unverifiedAssociates' },
        { label: '核心成员档案', key: 'keyMemberProfiles' },
        { label: '成员关联记录', key: 'membershipAssociations' },
      ],
    },
    {
      title: '四、犯罪活动记录 / CRIMINAL ACTIVITY RECORD',
      fields: [
        { label: '涉嫌犯罪类型', key: 'suspectedActivities' },
        { label: '已确认犯罪活动', key: 'confirmedActivities' },
        { label: '关联刑事案件', key: 'relatedCaseNumbers' },
        { label: '武器及毒品相关记录', key: 'weaponsNarcotics' },
        { label: '暴力事件及帮派冲突', key: 'violentIncidents' },
      ],
    },
    {
      title: '五、证据及调查进展 / EVIDENCE & INVESTIGATIVE PROGRESS',
      fields: [
        { label: '情报来源', key: 'intelligenceSources' },
        { label: '证据及支持性文件', key: 'evidenceDocuments' },
        { label: '证人陈述', key: 'witnessStatements' },
        { label: '初步调查结果', key: 'preliminaryFindings' },
        { label: '待核实信息', key: 'unverifiedInformation' },
        { label: '后续调查计划', key: 'furtherActions' },
      ],
    },
    {
      title: '六、警探评估及档案处理 / DETECTIVE ASSESSMENT & DISPOSITION',
      fields: [
        { label: '组织活动状态', key: 'operationalStatus' },
        { label: '情报可信度', key: 'intelligenceReliability' },
        { label: '负责警探评估意见', key: 'detectiveAssessment' },
        { label: '档案处理意见', key: 'disposition' },
        { label: '主管审核', key: 'supervisorReview' },
      ],
    },
    {
      title: '七、签署信息 / SIGNATURE INFORMATION',
      fields: [
        { label: '报告编制人', key: 'preparedBy', auto: 'preparedBy' },
        { label: '职级', key: 'preparedRank', auto: 'preparedRank' },
        { label: '主管签署', key: 'supervisorSignature' },
        { label: '签署日期', key: 'signatureDate', auto: 'signatureDate' },
      ],
    },
  ],
};

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T'));
  if (isNaN(date.getTime())) return String(value);
  return (
    date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
    ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes())
  );
}

function formatOfficer(name, username) {
  if (name && username) return name + '（' + username + '）';
  return name || username || '';
}

function fieldValue(record, field) {
  if (field.auto === 'filedBy' || field.auto === 'preparedBy') {
    return formatOfficer(record.createdByName, record.createdBy);
  }
  if (field.auto === 'filedAt' || field.auto === 'signatureDate') {
    return formatDateTime(record.createdAt);
  }
  if (field.auto === 'preparedRank') {
    return record.createdByRank || '';
  }
  const value = record[field.key];
  if (value === undefined || value === null) return '';
  if (field.format === 'datetime') return formatDateTime(value);
  return String(value);
}

// Estimate row height from cell content so long text is not clipped by a fixed height
function estimateHeight(text) {
  const value = String(text || '');
  if (!value) return 28;
  let lines = 0;
  value.split(/\r?\n/).forEach((line) => {
    let units = 0;
    for (const char of line) {
      units += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(char) ? 2 : 1;
    }
    lines += Math.max(1, Math.ceil(units / 60));
  });
  return Math.max(28, Math.min(300, lines * 15 + 6));
}

function solidFill(argb) {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

async function createCaseXlsx(record) {
  const isGang = record.formType === 'gang';
  const baseLayout = isGang ? GANG_LAYOUT : CASE_LAYOUT;
  const brand = loadBranding();
  const layout = {
    ...baseLayout,
    title: `${brand.orgName} — ${baseLayout.title}`,
    subtitle: `${brand.orgNameEn.toUpperCase()} — ${baseLayout.subtitle}`,
  };

  const workbook = new (getExcelJS().Workbook)();
  workbook.creator = brand.systemName;
  workbook.lastModifiedBy = brand.orgName;
  workbook.company = brand.orgName;
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('归档表', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });
  sheet.columns = [{ width: 8 }, { width: 34 }, { width: 66 }, { width: 58 }];

  // Title
  sheet.mergeCells('A1:C1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = layout.title;
  titleCell.font = { name: 'Microsoft YaHei', size: 16, bold: true, color: { argb: COLOR.white } };
  titleCell.fill = solidFill(COLOR.titleFill);
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 32;

  sheet.mergeCells('A2:C2');
  const subtitleCell = sheet.getCell('A2');
  subtitleCell.value = layout.subtitle;
  subtitleCell.font = { name: 'Arial', size: 11, bold: true, color: { argb: COLOR.white } };
  subtitleCell.fill = solidFill(COLOR.titleFill);
  subtitleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(2).height = 24;

  // Header
  const headers = ['序号', '档案项目', '详细信息 / 备注'];
  headers.forEach((text, index) => {
    const cell = sheet.getCell(4, index + 1);
    cell.value = text;
    cell.font = {
      name: 'Microsoft YaHei',
      size: 11,
      bold: true,
      color: { argb: COLOR.white },
    };
    cell.fill = solidFill(COLOR.headerFill);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = BORDER;
  });
  sheet.getRow(4).height = 26;

  let rowNumber = 5;
  let counter = 0;

  layout.groups.forEach((group) => {
    // Group header row spanning A:D
    sheet.mergeCells('A' + rowNumber + ':D' + rowNumber);
    const groupCell = sheet.getCell(rowNumber, 1);
    groupCell.value = group.title;
    groupCell.font = {
      name: 'Microsoft YaHei',
      size: 11,
      bold: true,
      color: { argb: COLOR.titleText },
    };
    groupCell.fill = solidFill(COLOR.groupFill);
    groupCell.alignment = { horizontal: 'left', vertical: 'middle' };
    for (let column = 1; column <= 4; column += 1) {
      sheet.getCell(rowNumber, column).border = BORDER;
    }
    sheet.getRow(rowNumber).height = 23;
    rowNumber += 1;

    group.fields.forEach((field) => {
      counter += 1;
      const alternate = counter % 2 === 0;
      const value = fieldValue(record, field);

      const indexCell = sheet.getCell(rowNumber, 1);
      indexCell.value = counter;
      indexCell.font = { name: 'Arial', size: 10 };
      indexCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

      const labelCell = sheet.getCell(rowNumber, 2);
      labelCell.value = field.label;
      labelCell.font = { name: 'Microsoft YaHei', size: 10 };
      labelCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

      const valueCell = sheet.getCell(rowNumber, 3);
      valueCell.value = value;
      valueCell.font = { name: 'Microsoft YaHei', size: 10 };
      valueCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

      [indexCell, labelCell, valueCell].forEach((cell) => {
        cell.border = BORDER;
        if (alternate) cell.fill = solidFill(COLOR.altFill);
      });

      sheet.getRow(rowNumber).height = estimateHeight(value);
      rowNumber += 1;
    });
  });

  sheet.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    printArea: 'A1:D' + (rowNumber - 1),
  };

  return workbook.xlsx.writeBuffer();
}

module.exports = { createCaseXlsx };
