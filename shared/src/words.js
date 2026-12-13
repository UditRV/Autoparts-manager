// Amount in words, Indian numbering (thousand, lakh, crore). Input in paise.
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n) {
  const parts = [];
  if (n >= 100) { parts.push(ONES[Math.floor(n / 100)], 'Hundred'); n %= 100; }
  if (n >= 20) { parts.push(TENS[Math.floor(n / 10)]); n %= 10; }
  if (n > 0) parts.push(ONES[n]);
  return parts.join(' ');
}

function wordsEn(n) {
  if (n === 0) return 'Zero';
  const units = [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']];
  const out = [];
  for (const [v, name] of units) {
    if (n >= v) { out.push(`${below1000(Math.floor(n / v))} ${name}`); n %= v; }
  }
  if (n > 0) out.push(below1000(n));
  return out.join(' ');
}

// Marathi has a distinct word for every number 1-99.
const MR_1_99 = ['', 'एक', 'दोन', 'तीन', 'चार', 'पाच', 'सहा', 'सात', 'आठ', 'नऊ', 'दहा', 'अकरा', 'बारा', 'तेरा', 'चौदा',
  'पंधरा', 'सोळा', 'सतरा', 'अठरा', 'एकोणीस', 'वीस', 'एकवीस', 'बावीस', 'तेवीस', 'चोवीस', 'पंचवीस', 'सव्वीस', 'सत्तावीस',
  'अठ्ठावीस', 'एकोणतीस', 'तीस', 'एकतीस', 'बत्तीस', 'तेहतीस', 'चौतीस', 'पस्तीस', 'छत्तीस', 'सदतीस', 'अडतीस', 'एकोणचाळीस',
  'चाळीस', 'एक्केचाळीस', 'बेचाळीस', 'त्रेचाळीस', 'चव्वेचाळीस', 'पंचेचाळीस', 'सेहेचाळीस', 'सत्तेचाळीस', 'अठ्ठेचाळीस',
  'एकोणपन्नास', 'पन्नास', 'एक्कावन्न', 'बावन्न', 'त्रेपन्न', 'चोपन्न', 'पंचावन्न', 'छप्पन्न', 'सत्तावन्न', 'अठ्ठावन्न',
  'एकोणसाठ', 'साठ', 'एकसष्ट', 'बासष्ट', 'त्रेसष्ट', 'चौसष्ट', 'पासष्ट', 'सहासष्ट', 'सदुसष्ट', 'अडुसष्ट', 'एकोणसत्तर',
  'सत्तर', 'एकाहत्तर', 'बाहत्तर', 'त्र्याहत्तर', 'चौऱ्याहत्तर', 'पंच्याहत्तर', 'शहात्तर', 'सत्याहत्तर', 'अठ्ठ्याहत्तर',
  'एकोणऐंशी', 'ऐंशी', 'एक्क्याऐंशी', 'ब्याऐंशी', 'त्र्याऐंशी', 'चौऱ्याऐंशी', 'पंच्याऐंशी', 'शह्याऐंशी', 'सत्त्याऐंशी',
  'अठ्ठ्याऐंशी', 'एकोणनव्वद', 'नव्वद', 'एक्क्याण्णव', 'ब्याण्णव', 'त्र्याण्णव', 'चौऱ्याण्णव', 'पंच्याण्णव', 'शहाण्णव',
  'सत्त्याण्णव', 'अठ्ठ्याण्णव', 'नव्व्याण्णव'];
MR_1_99[41] = 'एक्केचाळीस';
MR_1_99[79] = 'एकोणऐंशी';

export const MR_NUMBER_TABLE = MR_1_99;

function below1000Mr(n) {
  const parts = [];
  if (n >= 100) { parts.push(`${MR_1_99[Math.floor(n / 100)]}शे`); n %= 100; }
  if (n > 0) parts.push(MR_1_99[n]);
  return parts.join(' ');
}

function wordsMr(n) {
  if (n === 0) return 'शून्य';
  const units = [[10000000, 'कोटी'], [100000, 'लाख'], [1000, 'हजार']];
  const out = [];
  for (const [v, name] of units) {
    if (n >= v) { out.push(`${below1000Mr(Math.floor(n / v))} ${name}`); n %= v; }
  }
  if (n > 0) out.push(below1000Mr(n));
  return out.join(' ');
}

export function amountInWords(paise, lang = 'en') {
  const p = Math.abs(Math.round(paise));
  const rupees = Math.floor(p / 100);
  const ps = p % 100;
  if (lang === 'mr') {
    let s = `${wordsMr(rupees)} रुपये`;
    if (ps) s += ` आणि ${wordsMr(ps)} पैसे`;
    return `${s} फक्त`;
  }
  let s = `Rupees ${wordsEn(rupees)}`;
  if (ps) s += ` and ${wordsEn(ps)} Paise`;
  return `${s} Only`;
}
