// GST state / UT codes with English and Marathi names.
export const STATES = [
  ['01', 'Jammu and Kashmir', 'जम्मू आणि काश्मीर'], ['02', 'Himachal Pradesh', 'हिमाचल प्रदेश'],
  ['03', 'Punjab', 'पंजाब'], ['04', 'Chandigarh', 'चंदीगड'], ['05', 'Uttarakhand', 'उत्तराखंड'],
  ['06', 'Haryana', 'हरियाणा'], ['07', 'Delhi', 'दिल्ली'], ['08', 'Rajasthan', 'राजस्थान'],
  ['09', 'Uttar Pradesh', 'उत्तर प्रदेश'], ['10', 'Bihar', 'बिहार'], ['11', 'Sikkim', 'सिक्कीम'],
  ['12', 'Arunachal Pradesh', 'अरुणाचल प्रदेश'], ['13', 'Nagaland', 'नागालँड'], ['14', 'Manipur', 'मणिपूर'],
  ['15', 'Mizoram', 'मिझोराम'], ['16', 'Tripura', 'त्रिपुरा'], ['17', 'Meghalaya', 'मेघालय'],
  ['18', 'Assam', 'आसाम'], ['19', 'West Bengal', 'पश्चिम बंगाल'], ['20', 'Jharkhand', 'झारखंड'],
  ['21', 'Odisha', 'ओडिशा'], ['22', 'Chhattisgarh', 'छत्तीसगड'], ['23', 'Madhya Pradesh', 'मध्य प्रदेश'],
  ['24', 'Gujarat', 'गुजरात'], ['26', 'Dadra and Nagar Haveli and Daman and Diu', 'दादरा आणि नगर हवेली व दमण आणि दीव'],
  ['27', 'Maharashtra', 'महाराष्ट्र'], ['28', 'Andhra Pradesh (before division)', 'आंध्र प्रदेश (विभाजनापूर्वी)'],
  ['29', 'Karnataka', 'कर्नाटक'], ['30', 'Goa', 'गोवा'], ['31', 'Lakshadweep', 'लक्षद्वीप'],
  ['32', 'Kerala', 'केरळ'], ['33', 'Tamil Nadu', 'तमिळनाडू'], ['34', 'Puducherry', 'पुडुचेरी'],
  ['35', 'Andaman and Nicobar Islands', 'अंदमान आणि निकोबार बेटे'], ['36', 'Telangana', 'तेलंगणा'],
  ['37', 'Andhra Pradesh', 'आंध्र प्रदेश'], ['38', 'Ladakh', 'लडाख'],
].map(([code, en, mr]) => ({ code, en, mr }));

export const stateName = (code, lang = 'en') => {
  const s = STATES.find((x) => x.code === String(code));
  return s ? s[lang === 'mr' ? 'mr' : 'en'] : String(code ?? '');
};
export const isStateCode = (c) => STATES.some((s) => s.code === String(c));
