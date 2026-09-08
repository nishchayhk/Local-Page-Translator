// Chrome Translator API language list documented for Chrome 138+.
// Keep this list limited to language codes supported by Chrome's local model.
export const LANGUAGES = [
  ['ar', 'Arabic', 'العربية'],
  ['bg', 'Bulgarian', 'Български'],
  ['bn', 'Bengali', 'বাংলা'],
  ['cs', 'Czech', 'Čeština'],
  ['da', 'Danish', 'Dansk'],
  ['de', 'German', 'Deutsch'],
  ['el', 'Greek', 'Ελληνικά'],
  ['en', 'English', 'English'],
  ['es', 'Spanish', 'Español'],
  ['fi', 'Finnish', 'Suomi'],
  ['fr', 'French', 'Français'],
  ['he', 'Hebrew', 'עברית'],
  ['hi', 'Hindi', 'हिन्दी'],
  ['hr', 'Croatian', 'Hrvatski'],
  ['hu', 'Hungarian', 'Magyar'],
  ['id', 'Indonesian', 'Bahasa Indonesia'],
  ['it', 'Italian', 'Italiano'],
  ['ja', 'Japanese', '日本語'],
  ['kn', 'Kannada', 'ಕನ್ನಡ'],
  ['ko', 'Korean', '한국어'],
  ['lt', 'Lithuanian', 'Lietuvių'],
  ['mr', 'Marathi', 'मराठी'],
  ['nl', 'Dutch', 'Nederlands'],
  ['no', 'Norwegian', 'Norsk'],
  ['pl', 'Polish', 'Polski'],
  ['pt', 'Portuguese', 'Português'],
  ['ro', 'Romanian', 'Română'],
  ['ru', 'Russian', 'Русский'],
  ['sk', 'Slovak', 'Slovenčina'],
  ['sl', 'Slovenian', 'Slovenščina'],
  ['sv', 'Swedish', 'Svenska'],
  ['ta', 'Tamil', 'தமிழ்'],
  ['te', 'Telugu', 'తెలుగు'],
  ['th', 'Thai', 'ไทย'],
  ['tr', 'Turkish', 'Türkçe'],
  ['uk', 'Ukrainian', 'Українська'],
  ['vi', 'Vietnamese', 'Tiếng Việt'],
  ['zh', 'Chinese (Simplified)', '简体中文'],
  ['zh-Hant', 'Chinese (Traditional)', '繁體中文']
].map(([code, name, nativeName]) => ({ code, name, nativeName }));

export const LANGUAGE_CODES = new Set(LANGUAGES.map((language) => language.code));

export function normalizeLanguageCode(code = '') {
  const value = String(code).trim();
  if (!value) return '';
  if (/^(iw|he)(-|$)/i.test(value)) return 'he';
  if (/^zh-(tw|hk|mo|hant)(-|$)/i.test(value)) return 'zh-Hant';
  if (/^zh/i.test(value)) return 'zh';

  const exact = LANGUAGES.find((language) => language.code.toLowerCase() === value.toLowerCase());
  if (exact) return exact.code;

  const base = value.split('-')[0].toLowerCase();
  const baseMatch = LANGUAGES.find((language) => language.code.toLowerCase() === base);
  return baseMatch?.code || base;
}

export function languageName(code) {
  const normalized = normalizeLanguageCode(code);
  const language = LANGUAGES.find((item) => item.code === normalized);
  return language?.name || normalized || 'Unknown';
}
