export interface CountryCallingOption {
  iso: string;
  name: string;
  dialCode: string;
  example: string;
  keepLeadingZero?: boolean;
}

/**
 * Comprehensive global country calling codes (ITU-T E.164) covering all countries worldwide.
 */
export const COUNTRY_CALLING_CODES: CountryCallingOption[] = [
  { iso: 'PK', name: 'Pakistan', dialCode: '92', example: '300 1234567' },
  { iso: 'AE', name: 'United Arab Emirates', dialCode: '971', example: '50 123 4567' },
  { iso: 'SA', name: 'Saudi Arabia', dialCode: '966', example: '50 123 4567' },
  { iso: 'GB', name: 'United Kingdom', dialCode: '44', example: '7700 900123' },
  { iso: 'US', name: 'United States', dialCode: '1', example: '415 555 0134', keepLeadingZero: true },
  { iso: 'CA', name: 'Canada', dialCode: '1', example: '416 555 0148', keepLeadingZero: true },
  { iso: 'QA', name: 'Qatar', dialCode: '974', example: '3312 3456' },
  { iso: 'KW', name: 'Kuwait', dialCode: '965', example: '5001 2345' },
  { iso: 'OM', name: 'Oman', dialCode: '968', example: '9212 3456' },
  { iso: 'BH', name: 'Bahrain', dialCode: '973', example: '3600 1234' },
  { iso: 'IN', name: 'India', dialCode: '91', example: '98765 43210' },
  { iso: 'BD', name: 'Bangladesh', dialCode: '880', example: '1712 345678' },
  { iso: 'AF', name: 'Afghanistan', dialCode: '93', example: '70 123 4567' },
  { iso: 'AL', name: 'Albania', dialCode: '355', example: '67 123 4567' },
  { iso: 'DZ', name: 'Algeria', dialCode: '213', example: '551 23 45 67' },
  { iso: 'AD', name: 'Andorra', dialCode: '376', example: '312 345' },
  { iso: 'AO', name: 'Angola', dialCode: '244', example: '923 123 456' },
  { iso: 'AG', name: 'Antigua & Barbuda', dialCode: '1268', example: '464 1234' },
  { iso: 'AR', name: 'Argentina', dialCode: '54', example: '11 2345 6789' },
  { iso: 'AM', name: 'Armenia', dialCode: '374', example: '77 123456' },
  { iso: 'AU', name: 'Australia', dialCode: '61', example: '412 345 678' },
  { iso: 'AT', name: 'Austria', dialCode: '43', example: '664 123456' },
  { iso: 'AZ', name: 'Azerbaijan', dialCode: '994', example: '50 123 45 67' },
  { iso: 'BS', name: 'Bahamas', dialCode: '1242', example: '359 1234' },
  { iso: 'BB', name: 'Barbados', dialCode: '1246', example: '250 1234' },
  { iso: 'BY', name: 'Belarus', dialCode: '375', example: '29 491 19 11' },
  { iso: 'BE', name: 'Belgium', dialCode: '32', example: '470 12 34 56' },
  { iso: 'BZ', name: 'Belize', dialCode: '501', example: '622 1234' },
  { iso: 'BJ', name: 'Benin', dialCode: '229', example: '90 01 12 34' },
  { iso: 'BT', name: 'Bhutan', dialCode: '975', example: '17 12 34 56' },
  { iso: 'BO', name: 'Bolivia', dialCode: '591', example: '71234567' },
  { iso: 'BA', name: 'Bosnia & Herzegovina', dialCode: '387', example: '61 123 456' },
  { iso: 'BW', name: 'Botswana', dialCode: '267', example: '71 123 456' },
  { iso: 'BR', name: 'Brazil', dialCode: '55', example: '11 91234 5678' },
  { iso: 'BN', name: 'Brunei', dialCode: '673', example: '712 3456' },
  { iso: 'BG', name: 'Bulgaria', dialCode: '359', example: '88 123 4567' },
  { iso: 'BF', name: 'Burkina Faso', dialCode: '226', example: '70 12 34 56' },
  { iso: 'BI', name: 'Burundi', dialCode: '257', example: '79 56 12 34' },
  { iso: 'KH', name: 'Cambodia', dialCode: '855', example: '12 345 678' },
  { iso: 'CM', name: 'Cameroon', dialCode: '237', example: '6 71 23 45 67' },
  { iso: 'CV', name: 'Cape Verde', dialCode: '238', example: '991 12 34' },
  { iso: 'CF', name: 'Central African Republic', dialCode: '236', example: '70 01 23 45' },
  { iso: 'TD', name: 'Chad', dialCode: '235', example: '63 01 23 45' },
  { iso: 'CL', name: 'Chile', dialCode: '56', example: '9 6123 4567' },
  { iso: 'CN', name: 'China', dialCode: '86', example: '131 2345 6789' },
  { iso: 'CO', name: 'Colombia', dialCode: '57', example: '321 1234567' },
  { iso: 'KM', name: 'Comoros', dialCode: '269', example: '321 23 45' },
  { iso: 'CG', name: 'Congo', dialCode: '242', example: '06 123 4567' },
  { iso: 'CD', name: 'DR Congo', dialCode: '243', example: '991 234 567' },
  { iso: 'CR', name: 'Costa Rica', dialCode: '506', example: '8312 3456' },
  { iso: 'HR', name: 'Croatia', dialCode: '385', example: '91 234 5678' },
  { iso: 'CU', name: 'Cuba', dialCode: '53', example: '5 1234567' },
  { iso: 'CY', name: 'Cyprus', dialCode: '357', example: '96 123456' },
  { iso: 'CZ', name: 'Czech Republic', dialCode: '420', example: '601 123 456' },
  { iso: 'DK', name: 'Denmark', dialCode: '45', example: '32 12 34 56' },
  { iso: 'DJ', name: 'Djibouti', dialCode: '253', example: '77 83 10 01' },
  { iso: 'DM', name: 'Dominica', dialCode: '1767', example: '225 1234' },
  { iso: 'DO', name: 'Dominican Republic', dialCode: '1809', example: '234 5678' },
  { iso: 'EC', name: 'Ecuador', dialCode: '593', example: '99 123 4567' },
  { iso: 'EG', name: 'Egypt', dialCode: '20', example: '100 123 4567' },
  { iso: 'SV', name: 'El Salvador', dialCode: '503', example: '7012 3456' },
  { iso: 'GQ', name: 'Equatorial Guinea', dialCode: '240', example: '222 123 456' },
  { iso: 'ER', name: 'Eritrea', dialCode: '291', example: '7 123 456' },
  { iso: 'EE', name: 'Estonia', dialCode: '372', example: '512 3456' },
  { iso: 'SZ', name: 'Eswatini', dialCode: '268', example: '7612 3456' },
  { iso: 'ET', name: 'Ethiopia', dialCode: '251', example: '91 123 4567' },
  { iso: 'FJ', name: 'Fiji', dialCode: '679', example: '701 2345' },
  { iso: 'FI', name: 'Finland', dialCode: '358', example: '41 2345678' },
  { iso: 'FR', name: 'France', dialCode: '33', example: '6 12 34 56 78' },
  { iso: 'GA', name: 'Gabon', dialCode: '241', example: '06 03 12 34' },
  { iso: 'GM', name: 'Gambia', dialCode: '220', example: '301 2345' },
  { iso: 'GE', name: 'Georgia', dialCode: '995', example: '555 12 34 56' },
  { iso: 'DE', name: 'Germany', dialCode: '49', example: '151 23456789' },
  { iso: 'GH', name: 'Ghana', dialCode: '233', example: '23 123 4567' },
  { iso: 'GR', name: 'Greece', dialCode: '30', example: '691 234 5678' },
  { iso: 'GD', name: 'Grenada', dialCode: '1473', example: '403 1234' },
  { iso: 'GT', name: 'Guatemala', dialCode: '502', example: '5123 4567' },
  { iso: 'GN', name: 'Guinea', dialCode: '224', example: '601 12 34 56' },
  { iso: 'GW', name: 'Guinea-Bissau', dialCode: '245', example: '955 012 345' },
  { iso: 'GY', name: 'Guyana', dialCode: '592', example: '609 1234' },
  { iso: 'HT', name: 'Haiti', dialCode: '509', example: '34 10 1234' },
  { iso: 'HN', name: 'Honduras', dialCode: '504', example: '9123 4567' },
  { iso: 'HK', name: 'Hong Kong', dialCode: '852', example: '5123 4567' },
  { iso: 'HU', name: 'Hungary', dialCode: '36', example: '20 123 4567' },
  { iso: 'IS', name: 'Iceland', dialCode: '354', example: '611 1234' },
  { iso: 'ID', name: 'Indonesia', dialCode: '62', example: '812 345 6789' },
  { iso: 'IR', name: 'Iran', dialCode: '98', example: '912 345 6789' },
  { iso: 'IQ', name: 'Iraq', dialCode: '964', example: '790 123 4567' },
  { iso: 'IE', name: 'Ireland', dialCode: '353', example: '85 123 4567' },
  { iso: 'IL', name: 'Israel', dialCode: '972', example: '50 234 5678' },
  { iso: 'IT', name: 'Italy', dialCode: '39', example: '312 345 6789', keepLeadingZero: true },
  { iso: 'CI', name: 'Ivory Coast', dialCode: '225', example: '01 23 45 67 89' },
  { iso: 'JM', name: 'Jamaica', dialCode: '1876', example: '210 1234' },
  { iso: 'JP', name: 'Japan', dialCode: '81', example: '90 1234 5678' },
  { iso: 'JO', name: 'Jordan', dialCode: '962', example: '7 9012 3456' },
  { iso: 'KZ', name: 'Kazakhstan', dialCode: '7', example: '771 000 9998' },
  { iso: 'KE', name: 'Kenya', dialCode: '254', example: '712 123456' },
  { iso: 'KI', name: 'Kiribati', dialCode: '686', example: '7200 1234' },
  { iso: 'XK', name: 'Kosovo', dialCode: '383', example: '43 201 234' },
  { iso: 'KG', name: 'Kyrgyzstan', dialCode: '996', example: '700 123 456' },
  { iso: 'LA', name: 'Laos', dialCode: '856', example: '20 23 123 456' },
  { iso: 'LV', name: 'Latvia', dialCode: '371', example: '21 234 567' },
  { iso: 'LB', name: 'Lebanon', dialCode: '961', example: '71 123 456' },
  { iso: 'LS', name: 'Lesotho', dialCode: '266', example: '5012 3456' },
  { iso: 'LR', name: 'Liberia', dialCode: '231', example: '77 012 3456' },
  { iso: 'LY', name: 'Libya', dialCode: '218', example: '91 2345678' },
  { iso: 'LI', name: 'Liechtenstein', dialCode: '423', example: '660 234 567' },
  { iso: 'LT', name: 'Lithuania', dialCode: '370', example: '612 34567' },
  { iso: 'LU', name: 'Luxembourg', dialCode: '352', example: '628 123 456' },
  { iso: 'MO', name: 'Macau', dialCode: '853', example: '6612 3456' },
  { iso: 'MG', name: 'Madagascar', dialCode: '261', example: '32 12 345 67' },
  { iso: 'MW', name: 'Malawi', dialCode: '265', example: '991 23 45 67' },
  { iso: 'MY', name: 'Malaysia', dialCode: '60', example: '12 345 6789' },
  { iso: 'MV', name: 'Maldives', dialCode: '960', example: '771 2345' },
  { iso: 'ML', name: 'Mali', dialCode: '223', example: '65 01 23 45' },
  { iso: 'MT', name: 'Malta', dialCode: '356', example: '9696 1234' },
  { iso: 'MH', name: 'Marshall Islands', dialCode: '692', example: '235 1234' },
  { iso: 'MR', name: 'Mauritania', dialCode: '222', example: '22 12 34 56' },
  { iso: 'MU', name: 'Mauritius', dialCode: '230', example: '5251 2345' },
  { iso: 'MX', name: 'Mexico', dialCode: '52', example: '222 123 4567' },
  { iso: 'FM', name: 'Micronesia', dialCode: '691', example: '350 1234' },
  { iso: 'MD', name: 'Moldova', dialCode: '373', example: '621 12 345' },
  { iso: 'MC', name: 'Monaco', dialCode: '377', example: '6 12 34 56 78' },
  { iso: 'MN', name: 'Mongolia', dialCode: '976', example: '8812 3456' },
  { iso: 'ME', name: 'Montenegro', dialCode: '382', example: '67 622 901' },
  { iso: 'MA', name: 'Morocco', dialCode: '212', example: '650 123456' },
  { iso: 'MZ', name: 'Mozambique', dialCode: '258', example: '82 123 4567' },
  { iso: 'MM', name: 'Myanmar', dialCode: '95', example: '9 212 3456' },
  { iso: 'NA', name: 'Namibia', dialCode: '264', example: '81 123 4567' },
  { iso: 'NR', name: 'Nauru', dialCode: '674', example: '555 1234' },
  { iso: 'NP', name: 'Nepal', dialCode: '977', example: '984 1234567' },
  { iso: 'NL', name: 'Netherlands', dialCode: '31', example: '6 12345678' },
  { iso: 'NZ', name: 'New Zealand', dialCode: '64', example: '21 123 4567' },
  { iso: 'NI', name: 'Nicaragua', dialCode: '505', example: '8123 4567' },
  { iso: 'NE', name: 'Niger', dialCode: '227', example: '93 12 34 56' },
  { iso: 'NG', name: 'Nigeria', dialCode: '234', example: '802 123 4567' },
  { iso: 'KP', name: 'North Korea', dialCode: '850', example: '192 123 4567' },
  { iso: 'MK', name: 'North Macedonia', dialCode: '389', example: '72 345 678' },
  { iso: 'NO', name: 'Norway', dialCode: '47', example: '406 12 345' },
  { iso: 'PW', name: 'Palau', dialCode: '680', example: '620 1234' },
  { iso: 'PS', name: 'Palestine', dialCode: '970', example: '599 123 456' },
  { iso: 'PA', name: 'Panama', dialCode: '507', example: '6123 4567' },
  { iso: 'PG', name: 'Papua New Guinea', dialCode: '675', example: '7012 3456' },
  { iso: 'PY', name: 'Paraguay', dialCode: '595', example: '961 456789' },
  { iso: 'PE', name: 'Peru', dialCode: '51', example: '912 345 678' },
  { iso: 'PH', name: 'Philippines', dialCode: '63', example: '905 123 4567' },
  { iso: 'PL', name: 'Poland', dialCode: '48', example: '512 345 678' },
  { iso: 'PT', name: 'Portugal', dialCode: '351', example: '912 345 678' },
  { iso: 'RO', name: 'Romania', dialCode: '40', example: '712 034 567' },
  { iso: 'RU', name: 'Russia', dialCode: '7', example: '912 345 67 89' },
  { iso: 'RW', name: 'Rwanda', dialCode: '250', example: '720 123 456' },
  { iso: 'KN', name: 'Saint Kitts & Nevis', dialCode: '1869', example: '765 2917' },
  { iso: 'LC', name: 'Saint Lucia', dialCode: '1758', example: '284 5678' },
  { iso: 'VC', name: 'Saint Vincent & Grenadines', dialCode: '1784', example: '430 1234' },
  { iso: 'WS', name: 'Samoa', dialCode: '685', example: '72 12345' },
  { iso: 'SM', name: 'San Marino', dialCode: '378', example: '66 66 12 12' },
  { iso: 'ST', name: 'São Tomé & Príncipe', dialCode: '239', example: '981 1234' },
  { iso: 'SN', name: 'Senegal', dialCode: '221', example: '70 123 45 67' },
  { iso: 'RS', name: 'Serbia', dialCode: '381', example: '60 1234567' },
  { iso: 'SC', name: 'Seychelles', dialCode: '248', example: '2 510 123' },
  { iso: 'SL', name: 'Sierra Leone', dialCode: '232', example: '25 123456' },
  { iso: 'SG', name: 'Singapore', dialCode: '65', example: '8123 4567' },
  { iso: 'SK', name: 'Slovakia', dialCode: '421', example: '912 123 456' },
  { iso: 'SI', name: 'Slovenia', dialCode: '386', example: '31 234 567' },
  { iso: 'SB', name: 'Solomon Islands', dialCode: '677', example: '74 21234' },
  { iso: 'SO', name: 'Somalia', dialCode: '252', example: '7 1123456' },
  { iso: 'ZA', name: 'South Africa', dialCode: '27', example: '71 123 4567' },
  { iso: 'KR', name: 'South Korea', dialCode: '82', example: '10 2000 0000' },
  { iso: 'SS', name: 'South Sudan', dialCode: '211', example: '977 123 456' },
  { iso: 'ES', name: 'Spain', dialCode: '34', example: '612 34 56 78' },
  { iso: 'LK', name: 'Sri Lanka', dialCode: '94', example: '71 234 5678' },
  { iso: 'SD', name: 'Sudan', dialCode: '249', example: '91 123 1234' },
  { iso: 'SR', name: 'Suriname', dialCode: '597', example: '741 2345' },
  { iso: 'SE', name: 'Sweden', dialCode: '46', example: '70 123 45 67' },
  { iso: 'CH', name: 'Switzerland', dialCode: '41', example: '78 123 45 67' },
  { iso: 'SY', name: 'Syria', dialCode: '963', example: '944 567 890' },
  { iso: 'TW', name: 'Taiwan', dialCode: '886', example: '912 345 678' },
  { iso: 'TJ', name: 'Tajikistan', dialCode: '992', example: '917 12 3456' },
  { iso: 'TZ', name: 'Tanzania', dialCode: '255', example: '621 234 567' },
  { iso: 'TH', name: 'Thailand', dialCode: '66', example: '81 234 5678' },
  { iso: 'TL', name: 'Timor-Leste', dialCode: '670', example: '7721 2345' },
  { iso: 'TG', name: 'Togo', dialCode: '228', example: '90 11 23 45' },
  { iso: 'TO', name: 'Tonga', dialCode: '676', example: '771 5123' },
  { iso: 'TT', name: 'Trinidad & Tobago', dialCode: '1868', example: '291 1234' },
  { iso: 'TN', name: 'Tunisia', dialCode: '216', example: '20 123 456' },
  { iso: 'TR', name: 'Turkey', dialCode: '90', example: '501 234 56 78' },
  { iso: 'TM', name: 'Turkmenistan', dialCode: '993', example: '66 123456' },
  { iso: 'TV', name: 'Tuvalu', dialCode: '688', example: '901234' },
  { iso: 'UG', name: 'Uganda', dialCode: '256', example: '712 345678' },
  { iso: 'UA', name: 'Ukraine', dialCode: '380', example: '50 123 4567' },
  { iso: 'UY', name: 'Uruguay', dialCode: '598', example: '94 231 234' },
  { iso: 'UZ', name: 'Uzbekistan', dialCode: '998', example: '91 234 56 78' },
  { iso: 'VU', name: 'Vanuatu', dialCode: '678', example: '591 2345' },
  { iso: 'VA', name: 'Vatican City', dialCode: '379', example: '06 6981 2345', keepLeadingZero: true },
  { iso: 'VE', name: 'Venezuela', dialCode: '58', example: '412 1234567' },
  { iso: 'VN', name: 'Vietnam', dialCode: '84', example: '91 234 56 78' },
  { iso: 'YE', name: 'Yemen', dialCode: '967', example: '712 345 678' },
  { iso: 'ZM', name: 'Zambia', dialCode: '260', example: '95 5123456' },
  { iso: 'ZW', name: 'Zimbabwe', dialCode: '263', example: '71 234 5678' },
];

export const COUNTRY_BY_ISO: Record<string, CountryCallingOption> = Object.fromEntries(
  COUNTRY_CALLING_CODES.map((c) => [c.iso, c])
);

const COUNTRIES_BY_DIAL_DESC = [...COUNTRY_CALLING_CODES].sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

const TIMEZONE_TO_ISO: Record<string, string> = {
  'Asia/Karachi': 'PK',
  'Asia/Dubai': 'AE',
  'Asia/Riyadh': 'SA',
  'Asia/Qatar': 'QA',
  'Asia/Kuwait': 'KW',
  'Asia/Muscat': 'OM',
  'Asia/Bahrain': 'BH',
  'Europe/London': 'GB',
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
  'America/Toronto': 'CA',
  'America/Vancouver': 'CA',
  'Asia/Kolkata': 'IN',
  'Asia/Calcutta': 'IN',
  'Asia/Dhaka': 'BD',
  'Australia/Sydney': 'AU',
  'Australia/Melbourne': 'AU',
  'Europe/Berlin': 'DE',
  'Europe/Paris': 'FR',
  'Europe/Rome': 'IT',
  'Europe/Madrid': 'ES',
  'Europe/Istanbul': 'TR',
  'Asia/Kuala_Lumpur': 'MY',
  'Asia/Singapore': 'SG',
};

export function detectDefaultCountryIso(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && TIMEZONE_TO_ISO[tz]) {
      return TIMEZONE_TO_ISO[tz];
    }
    if (typeof navigator !== 'undefined' && navigator.language) {
      const parts = navigator.language.split('-');
      const region = parts[1]?.toUpperCase();
      if (region && COUNTRY_BY_ISO[region]) {
        return region;
      }
    }
  } catch {
    // Fallback to PK
  }
  return 'PK';
}

export function matchCountryFromE164Digits(
  digits: string,
  preferredIso?: string
): CountryCallingOption | null {
  if (!digits) return null;
  if (preferredIso && COUNTRY_BY_ISO[preferredIso]) {
    const pref = COUNTRY_BY_ISO[preferredIso];
    if (digits.startsWith(pref.dialCode)) {
      return pref;
    }
  }
  for (const country of COUNTRIES_BY_DIAL_DESC) {
    if (digits.startsWith(country.dialCode)) {
      return country;
    }
  }
  return null;
}

export function parsePhoneToCountryAndNational(
  rawPhone: string,
  fallbackIso = 'PK'
): { iso: string; national: string } {
  const trimmed = (rawPhone || '').trim();
  const safeFallback = COUNTRY_BY_ISO[fallbackIso] ? fallbackIso : 'PK';
  if (!trimmed) {
    return { iso: safeFallback, national: '' };
  }

  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    if (digits.startsWith('00')) {
      digits = digits.slice(2);
    }
    const matched = matchCountryFromE164Digits(digits, safeFallback);
    if (matched) {
      return {
        iso: matched.iso,
        national: digits.slice(matched.dialCode.length),
      };
    }
  }

  if (digits.length === 11 && digits.startsWith('03')) {
    return { iso: 'PK', national: digits.slice(1) };
  }

  return { iso: safeFallback, national: digits };
}

export function buildInternationalCallingNumber(
  countryIso: string,
  rawInput: string
): { e164: string; digits: string; detectedIso: string } {
  const trimmed = (rawInput || '').trim();
  let selected = COUNTRY_BY_ISO[countryIso] || COUNTRY_BY_ISO.PK;
  let nationalDigits = trimmed.replace(/\D/g, '');

  // If user pasted a full international number (+... or 00...), match its dial code
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    const intlDigits = nationalDigits.startsWith('00')
      ? nationalDigits.slice(2)
      : nationalDigits;
    const matched = matchCountryFromE164Digits(intlDigits, selected.iso);
    if (matched) {
      selected = matched;
      nationalDigits = intlDigits.slice(matched.dialCode.length);
    }
  } else if (
    nationalDigits.startsWith(selected.dialCode) &&
    nationalDigits.length - selected.dialCode.length >= 7
  ) {
    // Strip accidental redundant dial code prefix if remaining local digits look complete
    nationalDigits = nationalDigits.slice(selected.dialCode.length);
  }

  if (!selected.keepLeadingZero) {
    nationalDigits = nationalDigits.replace(/^0+/, '');
  }

  if (!nationalDigits) {
    return { e164: '', digits: '', detectedIso: selected.iso };
  }

  const fullDigits = `${selected.dialCode}${nationalDigits}`;
  return {
    e164: `+${fullDigits}`,
    digits: fullDigits,
    detectedIso: selected.iso,
  };
}

export function validateInternationalCallingNumber(
  countryIso: string,
  rawInput: string
): { e164: string; digits: string; detectedIso: string } {
  const result = buildInternationalCallingNumber(countryIso, rawInput);
  const country = COUNTRY_BY_ISO[result.detectedIso] || COUNTRY_BY_ISO.PK;
  const nationalLength = result.digits.length - country.dialCode.length;

  if (
    !result.digits ||
    nationalLength < 5 ||
    result.digits.length < 7 ||
    result.digits.length > 15
  ) {
    throw new Error(
      `Please enter a valid calling number for ${country.name} (+${country.dialCode}, e.g. +${country.dialCode} ${country.example}).`
    );
  }

  if (result.e164.length > 24) {
    throw new Error('Calling number cannot exceed 24 characters.');
  }

  return result;
}
