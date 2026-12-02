const fs = require('fs');
const path = require('path');
let PDFDocument = null;
function getPDFDocument() {
  if (!PDFDocument) PDFDocument = require('pdfkit');
  return PDFDocument;
}

const { loadBranding, readBadge } = require('./branding');

const ASSETS_DIR = path.join(__dirname, '..', 'assets', 'lspd');
// The encrypted deployment bundle injects an in-memory file system at startup; static assets never touch disk
const VIRTUAL_FILES = global.__LSPD_VFS__ || null;

function resolveAsset(name) {
  if (VIRTUAL_FILES) {
    const buffer = VIRTUAL_FILES[`/assets/lspd/${name}`];
    return buffer && buffer.length ? buffer : null;
  }
  const file = path.join(ASSETS_DIR, name);
  return fs.existsSync(file) ? file : null;
}
const SEAL_SIZE = 94.5; // Matches the 1200150 EMU badge size used in the template
const PAGE_LEFT = 56.65;
const PAGE_RIGHT = 531.53;

const CJK_FONT_CANDIDATES = [
  { file: 'C:/Windows/Fonts/msyh.ttc', family: 'Microsoft YaHei' },
  { file: 'C:/Windows/Fonts/msyh.ttf', family: null },
  { file: 'C:/Windows/Fonts/simhei.ttf', family: null },
  { file: 'C:/Windows/Fonts/simsun.ttc', family: 'SimSun' },
];

function registerCjkFont(doc) {
  for (const candidate of CJK_FONT_CANDIDATES) {
    if (!fs.existsSync(candidate.file)) continue;
    try {
      if (candidate.family) {
        doc.registerFont('cjk', candidate.file, candidate.family);
      } else {
        doc.registerFont('cjk', candidate.file);
      }
      doc.font('cjk');
      return true;
    } catch (err) {
      // Try the next candidate font
    }
  }
  return false;
}

function formatChineseDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

function createPromotionReportPdf({ submission, issuer }) {
  return new Promise((resolve, reject) => {
    const brand = loadBranding();
    const doc = new (getPDFDocument())({
      size: 'A4',
      margin: 0,
      info: {
        Title: `${brand.orgNameEn} - 晋升报告`,
        Author: brand.orgNameEn,
        Creator: brand.systemName,
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      if (!registerCjkFont(doc)) {
        throw new Error('未找到可用的中文字体，无法生成 PDF');
      }

      const data = submission.data || {};
      const name = data.name || '—';
      const currentRank = data.currentRank || '—';
      const targetRank = data.targetRank || '—';
      const bodyText = `经局长办公室决定，将${name}由${currentRank}晋升为${targetRank}`;
      const dateText = formatChineseDate(submission.createdAt);
      const station = (issuer && issuer.unit) || brand.orgName;

      const contentWidth = PAGE_RIGHT - PAGE_LEFT;

      const citySeal = resolveAsset('city-seal.png');
      const lspdSeal = readBadge('seal');

      if (citySeal) {
        doc.image(citySeal, PAGE_LEFT + 25, 64, { width: SEAL_SIZE });
      }
      if (lspdSeal) {
        doc.image(lspdSeal.buffer, PAGE_LEFT + 351, 64, { width: SEAL_SIZE });
      }

      doc
        .font('Times-Roman')
        .fontSize(18)
        .fillColor('#111111')
        .text(brand.orgNameEn, PAGE_LEFT, 190, {
          width: contentWidth,
          align: 'center',
        });

      doc
        .font('cjk')
        .fontSize(10)
        .fillColor('#111111')
        .text(dateText, PAGE_LEFT + 6, 244);

      doc.text(station, PAGE_LEFT + 6, 264);

      doc
        .fontSize(10.5)
        .text(bodyText, PAGE_LEFT + 12, 360, {
          width: contentWidth - 24,
          lineGap: 6,
        });

      const signerName =
        submission.submittedByName || (issuer && issuer.displayName) || '—';
      const signerRank =
        submission.submittedByRank || (issuer && issuer.rank) || '';

      doc
        .font('cjk')
        .fontSize(14)
        .fillColor('#111111')
        .text(signerName, PAGE_LEFT, 640, {
          width: contentWidth,
          align: 'right',
        });

      if (signerRank) {
        doc
          .fontSize(11)
          .fillColor('#444444')
          .text(signerRank, PAGE_LEFT, 664, {
            width: contentWidth,
            align: 'right',
          });
      }

      doc
        .font('cjk')
        .fontSize(14)
        .fillColor('#111111')
        .text('To Protect and to Serve', PAGE_LEFT, 720, {
          width: contentWidth,
          align: 'center',
        });
    } catch (err) {
      doc.end();
      reject(err);
      return;
    }

    doc.end();
  });
}

function createDisciplineReportPdf({ record }) {
  return new Promise((resolve, reject) => {
    const brand = loadBranding();
    const doc = new (getPDFDocument())({
      size: 'A4',
      margin: 0,
      info: {
        Title: `${brand.orgNameEn} - 内务处罚决定书`,
        Author: brand.orgNameEn,
        Creator: brand.systemName,
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      if (!registerCjkFont(doc)) {
        throw new Error('未找到可用的中文字体，无法生成 PDF');
      }

      const name = record.displayName || record.username || '—';
      const username = record.username || '—';
      const reason = record.reason || '—';
      const result = record.result || '—';
      const bodyText = `被处罚警员：${name}（警号 ${username}）\n处罚原因：${reason}\n处罚结果：${result}`;
      const dateText = formatChineseDate(record.createdAt);
      const station = `${brand.orgName} 内务部`;

      const contentWidth = PAGE_RIGHT - PAGE_LEFT;

      const citySeal = resolveAsset('city-seal.png');
      const lspdSeal = readBadge('seal');

      if (citySeal) {
        doc.image(citySeal, PAGE_LEFT + 25, 64, { width: SEAL_SIZE });
      }
      if (lspdSeal) {
        doc.image(lspdSeal.buffer, PAGE_LEFT + 351, 64, { width: SEAL_SIZE });
      }

      doc
        .font('Times-Roman')
        .fontSize(18)
        .fillColor('#111111')
        .text(brand.orgNameEn, PAGE_LEFT, 186, {
          width: contentWidth,
          align: 'center',
        });

      doc
        .font('cjk')
        .fontSize(15)
        .fillColor('#111111')
        .text('内务处罚决定书', PAGE_LEFT, 216, {
          width: contentWidth,
          align: 'center',
        });

      doc
        .font('cjk')
        .fontSize(10)
        .fillColor('#111111')
        .text(dateText, PAGE_LEFT + 6, 260);

      doc.text(station, PAGE_LEFT + 6, 280);

      doc
        .fontSize(10.5)
        .text(bodyText, PAGE_LEFT + 12, 350, {
          width: contentWidth - 24,
          lineGap: 8,
        });

      const signerName = record.actorName || record.actor || '—';
      const signerRank = record.actorRank || '';

      doc
        .font('cjk')
        .fontSize(14)
        .fillColor('#111111')
        .text(signerName, PAGE_LEFT, 640, {
          width: contentWidth,
          align: 'right',
        });

      if (signerRank) {
        doc
          .fontSize(11)
          .fillColor('#444444')
          .text(signerRank, PAGE_LEFT, 664, {
            width: contentWidth,
            align: 'right',
          });
      }

      doc
        .font('cjk')
        .fontSize(14)
        .fillColor('#111111')
        .text('To Protect and to Serve', PAGE_LEFT, 720, {
          width: contentWidth,
          align: 'center',
        });
    } catch (err) {
      doc.end();
      reject(err);
      return;
    }

    doc.end();
  });
}

function createTransferReportPdf({ record, issuer }) {
  return new Promise((resolve, reject) => {
    const brand = loadBranding();
    const doc = new (getPDFDocument())({
      size: 'A4',
      margin: 0,
      info: {
        Title: `${brand.orgNameEn} - 人事调遣令`,
        Author: brand.orgNameEn,
        Creator: brand.systemName,
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      if (!registerCjkFont(doc)) {
        throw new Error('未找到可用的中文字体，无法生成 PDF');
      }

      const name = record.displayName || record.username || '—';
      const username = record.username || '—';
      const from = record.from || '—';
      const to = record.to || '—';
      const note = record.note ? `\n调遣说明：${record.note}` : '';
      const bodyText = `经人事部决定，将${name}（警号 ${username}）由${from}调遣至${to}${note}`;
      const dateText = formatChineseDate(record.createdAt);
      const station = (issuer && issuer.unit) || brand.orgName;

      const contentWidth = PAGE_RIGHT - PAGE_LEFT;

      const citySeal = resolveAsset('city-seal.png');
      const lspdSeal = readBadge('seal');

      if (citySeal) {
        doc.image(citySeal, PAGE_LEFT + 25, 64, { width: SEAL_SIZE });
      }
      if (lspdSeal) {
        doc.image(lspdSeal.buffer, PAGE_LEFT + 351, 64, { width: SEAL_SIZE });
      }

      doc
        .font('Times-Roman')
        .fontSize(18)
        .fillColor('#111111')
        .text(brand.orgNameEn, PAGE_LEFT, 186, {
          width: contentWidth,
          align: 'center',
        });

      doc
        .font('cjk')
        .fontSize(15)
        .fillColor('#111111')
        .text('人事调遣令', PAGE_LEFT, 216, {
          width: contentWidth,
          align: 'center',
        });

      doc
        .fontSize(10)
        .fillColor('#111111')
        .text(dateText, PAGE_LEFT + 6, 260);

      doc.text(station, PAGE_LEFT + 6, 280);

      doc
        .fontSize(10.5)
        .text(bodyText, PAGE_LEFT + 12, 350, {
          width: contentWidth - 24,
          lineGap: 8,
        });

      const signerName =
        (issuer && issuer.displayName) || record.actorName || record.actor || '—';
      const signerRank = record.actorRank || (issuer && issuer.rank) || '';

      doc
        .font('cjk')
        .fontSize(14)
        .fillColor('#111111')
        .text(signerName, PAGE_LEFT, 640, {
          width: contentWidth,
          align: 'right',
        });

      if (signerRank) {
        doc
          .fontSize(11)
          .fillColor('#444444')
          .text(signerRank, PAGE_LEFT, 664, {
            width: contentWidth,
            align: 'right',
          });
      }

      doc
        .font('cjk')
        .fontSize(14)
        .fillColor('#111111')
        .text('To Protect and to Serve', PAGE_LEFT, 720, {
          width: contentWidth,
          align: 'center',
        });
    } catch (err) {
      doc.end();
      reject(err);
      return;
    }

    doc.end();
  });
}

module.exports = {
  createPromotionReportPdf,
  createDisciplineReportPdf,
  createTransferReportPdf,
};
