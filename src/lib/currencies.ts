import type { PaymentSettings } from '../types/draw';

export interface CurrencyOption {
  code: string;
  name: string;
  symbol: string;
  country: string;
  pkrPerUnit: number;
  decimals: number;
}

/**
 * Comprehensive global ISO 4217 currency catalog covering countries worldwide.
 * `pkrPerUnit` is the approximate reference PKR value per 1 unit of the currency.
 */
export const WORLD_CURRENCIES: CurrencyOption[] = [
  { code: 'PKR', name: 'Pakistani Rupee', symbol: 'PKR', country: 'Pakistan', pkrPerUnit: 1, decimals: 0 },
  { code: 'USD', name: 'US Dollar', symbol: '$', country: 'United States', pkrPerUnit: 278.5, decimals: 2 },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED', country: 'United Arab Emirates', pkrPerUnit: 75.8, decimals: 2 },
  { code: 'SAR', name: 'Saudi Riyal', symbol: 'SAR', country: 'Saudi Arabia', pkrPerUnit: 74.2, decimals: 2 },
  { code: 'GBP', name: 'British Pound', symbol: '£', country: 'United Kingdom', pkrPerUnit: 354.0, decimals: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', country: 'European Union (Eurozone)', pkrPerUnit: 302.0, decimals: 2 },
  { code: 'QAR', name: 'Qatari Riyal', symbol: 'QAR', country: 'Qatar', pkrPerUnit: 76.5, decimals: 2 },
  { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'KWD', country: 'Kuwait', pkrPerUnit: 907.0, decimals: 3 },
  { code: 'OMR', name: 'Omani Rial', symbol: 'OMR', country: 'Oman', pkrPerUnit: 723.5, decimals: 3 },
  { code: 'BHD', name: 'Bahraini Dinar', symbol: 'BHD', country: 'Bahrain', pkrPerUnit: 738.8, decimals: 3 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', country: 'Canada', pkrPerUnit: 201.5, decimals: 2 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', country: 'Australia', pkrPerUnit: 182.0, decimals: 2 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', country: 'India', pkrPerUnit: 3.32, decimals: 2 },
  { code: 'BDT', name: 'Bangladeshi Taka', symbol: '৳', country: 'Bangladesh', pkrPerUnit: 2.33, decimals: 2 },
  { code: 'AFN', name: 'Afghan Afghani', symbol: 'AFN', country: 'Afghanistan', pkrPerUnit: 3.98, decimals: 2 },
  { code: 'ALL', name: 'Albanian Lek', symbol: 'ALL', country: 'Albania', pkrPerUnit: 3.05, decimals: 2 },
  { code: 'DZD', name: 'Algerian Dinar', symbol: 'DZD', country: 'Algeria', pkrPerUnit: 2.08, decimals: 2 },
  { code: 'AOA', name: 'Angolan Kwanza', symbol: 'AOA', country: 'Angola', pkrPerUnit: 0.31, decimals: 2 },
  { code: 'ARS', name: 'Argentine Peso', symbol: 'ARS', country: 'Argentina', pkrPerUnit: 0.28, decimals: 2 },
  { code: 'AMD', name: 'Armenian Dram', symbol: 'AMD', country: 'Armenia', pkrPerUnit: 0.72, decimals: 2 },
  { code: 'AWG', name: 'Aruban Florin', symbol: 'AWG', country: 'Aruba', pkrPerUnit: 154.7, decimals: 2 },
  { code: 'AZN', name: 'Azerbaijani Manat', symbol: 'AZN', country: 'Azerbaijan', pkrPerUnit: 163.8, decimals: 2 },
  { code: 'BSD', name: 'Bahamian Dollar', symbol: 'BSD', country: 'Bahamas', pkrPerUnit: 278.5, decimals: 2 },
  { code: 'BBD', name: 'Barbadian Dollar', symbol: 'BBD', country: 'Barbados', pkrPerUnit: 139.25, decimals: 2 },
  { code: 'BYN', name: 'Belarusian Ruble', symbol: 'BYN', country: 'Belarus', pkrPerUnit: 85.1, decimals: 2 },
  { code: 'BZD', name: 'Belize Dollar', symbol: 'BZD', country: 'Belize', pkrPerUnit: 139.25, decimals: 2 },
  { code: 'BMD', name: 'Bermudian Dollar', symbol: 'BMD', country: 'Bermuda', pkrPerUnit: 278.5, decimals: 2 },
  { code: 'BTN', name: 'Bhutanese Ngultrum', symbol: 'BTN', country: 'Bhutan', pkrPerUnit: 3.32, decimals: 2 },
  { code: 'BOB', name: 'Bolivian Boliviano', symbol: 'BOB', country: 'Bolivia', pkrPerUnit: 40.3, decimals: 2 },
  { code: 'BAM', name: 'Bosnia Convertible Mark', symbol: 'BAM', country: 'Bosnia & Herzegovina', pkrPerUnit: 154.4, decimals: 2 },
  { code: 'BWP', name: 'Botswana Pula', symbol: 'BWP', country: 'Botswana', pkrPerUnit: 20.6, decimals: 2 },
  { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', country: 'Brazil', pkrPerUnit: 48.2, decimals: 2 },
  { code: 'BND', name: 'Brunei Dollar', symbol: 'BND', country: 'Brunei', pkrPerUnit: 208.5, decimals: 2 },
  { code: 'BGN', name: 'Bulgarian Lev', symbol: 'BGN', country: 'Bulgaria', pkrPerUnit: 154.4, decimals: 2 },
  { code: 'BIF', name: 'Burundian Franc', symbol: 'BIF', country: 'Burundi', pkrPerUnit: 0.095, decimals: 0 },
  { code: 'KHR', name: 'Cambodian Riel', symbol: 'KHR', country: 'Cambodia', pkrPerUnit: 0.068, decimals: 0 },
  { code: 'CVE', name: 'Cape Verdean Escudo', symbol: 'CVE', country: 'Cabo Verde', pkrPerUnit: 2.74, decimals: 2 },
  { code: 'XAF', name: 'Central African CFA Franc', symbol: 'XAF', country: 'Cameroon & Central Africa', pkrPerUnit: 0.46, decimals: 0 },
  { code: 'KYD', name: 'Cayman Islands Dollar', symbol: 'KYD', country: 'Cayman Islands', pkrPerUnit: 334.2, decimals: 2 },
  { code: 'CLP', name: 'Chilean Peso', symbol: 'CLP', country: 'Chile', pkrPerUnit: 0.29, decimals: 0 },
  { code: 'CNY', name: 'Chinese Yuan (Renminbi)', symbol: '¥', country: 'China', pkrPerUnit: 38.6, decimals: 2 },
  { code: 'COP', name: 'Colombian Peso', symbol: 'COP', country: 'Colombia', pkrPerUnit: 0.064, decimals: 0 },
  { code: 'KMF', name: 'Comorian Franc', symbol: 'KMF', country: 'Comoros', pkrPerUnit: 0.61, decimals: 0 },
  { code: 'CDF', name: 'Congolese Franc', symbol: 'CDF', country: 'DR Congo', pkrPerUnit: 0.098, decimals: 0 },
  { code: 'CRC', name: 'Costa Rican Colón', symbol: 'CRC', country: 'Costa Rica', pkrPerUnit: 0.54, decimals: 2 },
  { code: 'CUP', name: 'Cuban Peso', symbol: 'CUP', country: 'Cuba', pkrPerUnit: 11.6, decimals: 2 },
  { code: 'CZK', name: 'Czech Koruna', symbol: 'CZK', country: 'Czech Republic', pkrPerUnit: 11.9, decimals: 2 },
  { code: 'DKK', name: 'Danish Krone', symbol: 'DKK', country: 'Denmark', pkrPerUnit: 40.5, decimals: 2 },
  { code: 'DJF', name: 'Djiboutian Franc', symbol: 'DJF', country: 'Djibouti', pkrPerUnit: 1.56, decimals: 0 },
  { code: 'DOP', name: 'Dominican Peso', symbol: 'DOP', country: 'Dominican Republic', pkrPerUnit: 4.63, decimals: 2 },
  { code: 'XCD', name: 'East Caribbean Dollar', symbol: 'XCD', country: 'Eastern Caribbean States', pkrPerUnit: 103.1, decimals: 2 },
  { code: 'EGP', name: 'Egyptian Pound', symbol: 'EGP', country: 'Egypt', pkrPerUnit: 5.65, decimals: 2 },
  { code: 'ERN', name: 'Eritrean Nakfa', symbol: 'ERN', country: 'Eritrea', pkrPerUnit: 18.56, decimals: 2 },
  { code: 'SZL', name: 'Swazi Lilangeni', symbol: 'SZL', country: 'Eswatini', pkrPerUnit: 15.6, decimals: 2 },
  { code: 'ETB', name: 'Ethiopian Birr', symbol: 'ETB', country: 'Ethiopia', pkrPerUnit: 2.3, decimals: 2 },
  { code: 'FJD', name: 'Fijian Dollar', symbol: 'FJD', country: 'Fiji', pkrPerUnit: 123.5, decimals: 2 },
  { code: 'GMD', name: 'Gambian Dalasi', symbol: 'GMD', country: 'Gambia', pkrPerUnit: 3.95, decimals: 2 },
  { code: 'GEL', name: 'Georgian Lari', symbol: 'GEL', country: 'Georgia', pkrPerUnit: 101.8, decimals: 2 },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: 'GHS', country: 'Ghana', pkrPerUnit: 17.8, decimals: 2 },
  { code: 'GIP', name: 'Gibraltar Pound', symbol: 'GIP', country: 'Gibraltar', pkrPerUnit: 354.0, decimals: 2 },
  { code: 'GTQ', name: 'Guatemalan Quetzal', symbol: 'GTQ', country: 'Guatemala', pkrPerUnit: 36.1, decimals: 2 },
  { code: 'GNF', name: 'Guinean Franc', symbol: 'GNF', country: 'Guinea', pkrPerUnit: 0.032, decimals: 0 },
  { code: 'GYD', name: 'Guyanese Dollar', symbol: 'GYD', country: 'Guyana', pkrPerUnit: 1.33, decimals: 2 },
  { code: 'HTG', name: 'Haitian Gourde', symbol: 'HTG', country: 'Haiti', pkrPerUnit: 2.11, decimals: 2 },
  { code: 'HNL', name: 'Honduran Lempira', symbol: 'HNL', country: 'Honduras', pkrPerUnit: 11.1, decimals: 2 },
  { code: 'HKD', name: 'Hong Kong Dollar', symbol: 'HK$', country: 'Hong Kong', pkrPerUnit: 35.8, decimals: 2 },
  { code: 'HUF', name: 'Hungarian Forint', symbol: 'HUF', country: 'Hungary', pkrPerUnit: 0.74, decimals: 0 },
  { code: 'ISK', name: 'Icelandic Króna', symbol: 'ISK', country: 'Iceland', pkrPerUnit: 2.01, decimals: 0 },
  { code: 'IDR', name: 'Indonesian Rupiah', symbol: 'Rp', country: 'Indonesia', pkrPerUnit: 0.0177, decimals: 0 },
  { code: 'IRR', name: 'Iranian Rial', symbol: 'IRR', country: 'Iran', pkrPerUnit: 0.0066, decimals: 0 },
  { code: 'IQD', name: 'Iraqi Dinar', symbol: 'IQD', country: 'Iraq', pkrPerUnit: 0.212, decimals: 0 },
  { code: 'ILS', name: 'Israeli New Shekel', symbol: 'ILS', country: 'Israel', pkrPerUnit: 75.2, decimals: 2 },
  { code: 'JMD', name: 'Jamaican Dollar', symbol: 'JMD', country: 'Jamaica', pkrPerUnit: 1.77, decimals: 2 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', country: 'Japan', pkrPerUnit: 1.82, decimals: 0 },
  { code: 'JOD', name: 'Jordanian Dinar', symbol: 'JOD', country: 'Jordan', pkrPerUnit: 392.8, decimals: 3 },
  { code: 'KZT', name: 'Kazakhstani Tenge', symbol: 'KZT', country: 'Kazakhstan', pkrPerUnit: 0.56, decimals: 2 },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KES', country: 'Kenya', pkrPerUnit: 2.16, decimals: 2 },
  { code: 'KGS', name: 'Kyrgyzstani Som', symbol: 'KGS', country: 'Kyrgyzstan', pkrPerUnit: 3.22, decimals: 2 },
  { code: 'LAK', name: 'Lao Kip', symbol: 'LAK', country: 'Laos', pkrPerUnit: 0.0127, decimals: 0 },
  { code: 'LBP', name: 'Lebanese Pound', symbol: 'LBP', country: 'Lebanon', pkrPerUnit: 0.0031, decimals: 0 },
  { code: 'LSL', name: 'Lesotho Loti', symbol: 'LSL', country: 'Lesotho', pkrPerUnit: 15.6, decimals: 2 },
  { code: 'LRD', name: 'Liberian Dollar', symbol: 'LRD', country: 'Liberia', pkrPerUnit: 1.44, decimals: 2 },
  { code: 'LYD', name: 'Libyan Dinar', symbol: 'LYD', country: 'Libya', pkrPerUnit: 57.6, decimals: 3 },
  { code: 'MOP', name: 'Macanese Pataca', symbol: 'MOP', country: 'Macau', pkrPerUnit: 34.7, decimals: 2 },
  { code: 'MGA', name: 'Malagasy Ariary', symbol: 'MGA', country: 'Madagascar', pkrPerUnit: 0.06, decimals: 0 },
  { code: 'MWK', name: 'Malawian Kwacha', symbol: 'MWK', country: 'Malawi', pkrPerUnit: 0.16, decimals: 2 },
  { code: 'MYR', name: 'Malaysian Ringgit', symbol: 'RM', country: 'Malaysia', pkrPerUnit: 63.2, decimals: 2 },
  { code: 'MVR', name: 'Maldivian Rufiyaa', symbol: 'MVR', country: 'Maldives', pkrPerUnit: 18.0, decimals: 2 },
  { code: 'MRU', name: 'Mauritanian Ouguiya', symbol: 'MRU', country: 'Mauritania', pkrPerUnit: 7.0, decimals: 2 },
  { code: 'MUR', name: 'Mauritian Rupee', symbol: 'MUR', country: 'Mauritius', pkrPerUnit: 6.0, decimals: 2 },
  { code: 'MXN', name: 'Mexican Peso', symbol: 'MX$', country: 'Mexico', pkrPerUnit: 13.8, decimals: 2 },
  { code: 'MDL', name: 'Moldovan Leu', symbol: 'MDL', country: 'Moldova', pkrPerUnit: 15.5, decimals: 2 },
  { code: 'MNT', name: 'Mongolian Tögrög', symbol: 'MNT', country: 'Mongolia', pkrPerUnit: 0.081, decimals: 0 },
  { code: 'MAD', name: 'Moroccan Dirham', symbol: 'MAD', country: 'Morocco', pkrPerUnit: 28.1, decimals: 2 },
  { code: 'MZN', name: 'Mozambican Metical', symbol: 'MZN', country: 'Mozambique', pkrPerUnit: 4.36, decimals: 2 },
  { code: 'MMK', name: 'Myanmar Kyat', symbol: 'MMK', country: 'Myanmar', pkrPerUnit: 0.132, decimals: 0 },
  { code: 'NAD', name: 'Namibian Dollar', symbol: 'NAD', country: 'Namibia', pkrPerUnit: 15.6, decimals: 2 },
  { code: 'NPR', name: 'Nepalese Rupee', symbol: 'NPR', country: 'Nepal', pkrPerUnit: 2.07, decimals: 2 },
  { code: 'NZD', name: 'New Zealand Dollar', symbol: 'NZ$', country: 'New Zealand', pkrPerUnit: 165.4, decimals: 2 },
  { code: 'NIO', name: 'Nicaraguan Córdoba', symbol: 'NIO', country: 'Nicaragua', pkrPerUnit: 7.56, decimals: 2 },
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', country: 'Nigeria', pkrPerUnit: 0.17, decimals: 2 },
  { code: 'MKD', name: 'Macedonian Denar', symbol: 'MKD', country: 'North Macedonia', pkrPerUnit: 4.9, decimals: 2 },
  { code: 'NOK', name: 'Norwegian Krone', symbol: 'NOK', country: 'Norway', pkrPerUnit: 25.4, decimals: 2 },
  { code: 'PAB', name: 'Panamanian Balboa', symbol: 'PAB', country: 'Panama', pkrPerUnit: 278.5, decimals: 2 },
  { code: 'PGK', name: 'Papua New Guinean Kina', symbol: 'PGK', country: 'Papua New Guinea', pkrPerUnit: 70.5, decimals: 2 },
  { code: 'PYG', name: 'Paraguayan Guaraní', symbol: 'PYG', country: 'Paraguay', pkrPerUnit: 0.036, decimals: 0 },
  { code: 'PEN', name: 'Peruvian Sol', symbol: 'PEN', country: 'Peru', pkrPerUnit: 73.9, decimals: 2 },
  { code: 'PHP', name: 'Philippine Peso', symbol: '₱', country: 'Philippines', pkrPerUnit: 4.8, decimals: 2 },
  { code: 'PLN', name: 'Polish Złoty', symbol: 'PLN', country: 'Poland', pkrPerUnit: 69.8, decimals: 2 },
  { code: 'RON', name: 'Romanian Leu', symbol: 'RON', country: 'Romania', pkrPerUnit: 60.7, decimals: 2 },
  { code: 'RUB', name: 'Russian Ruble', symbol: '₽', country: 'Russia', pkrPerUnit: 2.84, decimals: 2 },
  { code: 'RWF', name: 'Rwandan Franc', symbol: 'RWF', country: 'Rwanda', pkrPerUnit: 0.205, decimals: 0 },
  { code: 'WST', name: 'Samoan Tālā', symbol: 'WST', country: 'Samoa', pkrPerUnit: 100.8, decimals: 2 },
  { code: 'STN', name: 'São Tomé Dobra', symbol: 'STN', country: 'São Tomé & Príncipe', pkrPerUnit: 12.3, decimals: 2 },
  { code: 'RSD', name: 'Serbian Dinar', symbol: 'RSD', country: 'Serbia', pkrPerUnit: 2.58, decimals: 2 },
  { code: 'SCR', name: 'Seychellois Rupee', symbol: 'SCR', country: 'Seychelles', pkrPerUnit: 20.1, decimals: 2 },
  { code: 'SLE', name: 'Sierra Leonean Leone', symbol: 'SLE', country: 'Sierra Leone', pkrPerUnit: 12.3, decimals: 2 },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', country: 'Singapore', pkrPerUnit: 208.5, decimals: 2 },
  { code: 'SBD', name: 'Solomon Islands Dollar', symbol: 'SBD', country: 'Solomon Islands', pkrPerUnit: 33.1, decimals: 2 },
  { code: 'SOS', name: 'Somali Shilling', symbol: 'SOS', country: 'Somalia', pkrPerUnit: 0.49, decimals: 0 },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', country: 'South Africa', pkrPerUnit: 15.6, decimals: 2 },
  { code: 'KRW', name: 'South Korean Won', symbol: '₩', country: 'South Korea', pkrPerUnit: 0.2, decimals: 0 },
  { code: 'SSP', name: 'South Sudanese Pound', symbol: 'SSP', country: 'South Sudan', pkrPerUnit: 0.18, decimals: 2 },
  { code: 'LKR', name: 'Sri Lankan Rupee', symbol: 'LKR', country: 'Sri Lanka', pkrPerUnit: 0.94, decimals: 2 },
  { code: 'SDG', name: 'Sudanese Pound', symbol: 'SDG', country: 'Sudan', pkrPerUnit: 0.46, decimals: 2 },
  { code: 'SRD', name: 'Surinamese Dollar', symbol: 'SRD', country: 'Suriname', pkrPerUnit: 7.9, decimals: 2 },
  { code: 'SEK', name: 'Swedish Krona', symbol: 'SEK', country: 'Sweden', pkrPerUnit: 26.1, decimals: 2 },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF', country: 'Switzerland', pkrPerUnit: 317.0, decimals: 2 },
  { code: 'SYP', name: 'Syrian Pound', symbol: 'SYP', country: 'Syria', pkrPerUnit: 0.021, decimals: 0 },
  { code: 'TWD', name: 'New Taiwan Dollar', symbol: 'NT$', country: 'Taiwan', pkrPerUnit: 8.6, decimals: 2 },
  { code: 'TJS', name: 'Tajikistani Somoni', symbol: 'TJS', country: 'Tajikistan', pkrPerUnit: 26.1, decimals: 2 },
  { code: 'TZS', name: 'Tanzanian Shilling', symbol: 'TZS', country: 'Tanzania', pkrPerUnit: 0.105, decimals: 0 },
  { code: 'THB', name: 'Thai Baht', symbol: '฿', country: 'Thailand', pkrPerUnit: 8.15, decimals: 2 },
  { code: 'TOP', name: 'Tongan Paʻanga', symbol: 'TOP', country: 'Tonga', pkrPerUnit: 118.4, decimals: 2 },
  { code: 'TTD', name: 'Trinidad & Tobago Dollar', symbol: 'TTD', country: 'Trinidad & Tobago', pkrPerUnit: 41.0, decimals: 2 },
  { code: 'TND', name: 'Tunisian Dinar', symbol: 'TND', country: 'Tunisia', pkrPerUnit: 89.2, decimals: 3 },
  { code: 'TRY', name: 'Turkish Lira', symbol: '₺', country: 'Turkey', pkrPerUnit: 8.1, decimals: 2 },
  { code: 'TMT', name: 'Turkmenistan Manat', symbol: 'TMT', country: 'Turkmenistan', pkrPerUnit: 79.5, decimals: 2 },
  { code: 'UGX', name: 'Ugandan Shilling', symbol: 'UGX', country: 'Uganda', pkrPerUnit: 0.075, decimals: 0 },
  { code: 'UAH', name: 'Ukrainian Hryvnia', symbol: '₴', country: 'Ukraine', pkrPerUnit: 6.72, decimals: 2 },
  { code: 'UYU', name: 'Uruguayan Peso', symbol: 'UYU', country: 'Uruguay', pkrPerUnit: 6.6, decimals: 2 },
  { code: 'UZS', name: 'Uzbekistani Soʻm', symbol: 'UZS', country: 'Uzbekistan', pkrPerUnit: 0.0218, decimals: 0 },
  { code: 'VUV', name: 'Vanuatu Vatu', symbol: 'VUV', country: 'Vanuatu', pkrPerUnit: 2.34, decimals: 0 },
  { code: 'VES', name: 'Venezuelan Bolívar', symbol: 'VES', country: 'Venezuela', pkrPerUnit: 6.4, decimals: 2 },
  { code: 'VND', name: 'Vietnamese Dong', symbol: '₫', country: 'Vietnam', pkrPerUnit: 0.011, decimals: 0 },
  { code: 'XOF', name: 'West African CFA Franc', symbol: 'XOF', country: 'Senegal & West Africa', pkrPerUnit: 0.46, decimals: 0 },
  { code: 'YER', name: 'Yemeni Rial', symbol: 'YER', country: 'Yemen', pkrPerUnit: 1.11, decimals: 0 },
  { code: 'ZMW', name: 'Zambian Kwacha', symbol: 'ZMW', country: 'Zambia', pkrPerUnit: 10.4, decimals: 2 },
  { code: 'ZWG', name: 'Zimbabwe Gold', symbol: 'ZWG', country: 'Zimbabwe', pkrPerUnit: 10.8, decimals: 2 },
];

export const CURRENCY_BY_CODE: Record<string, CurrencyOption> = Object.fromEntries(
  WORLD_CURRENCIES.map((c) => [c.code, c])
);

/**
 * Full country-to-ISO-currency mapping covering all world countries (including Eurozone members).
 */
export const COUNTRY_CURRENCY_ENTRIES: Array<{ country: string; currencyCode: string }> = [
  { country: 'United Arab Emirates', currencyCode: 'AED' },
  { country: 'Saudi Arabia', currencyCode: 'SAR' },
  { country: 'United Kingdom', currencyCode: 'GBP' },
  { country: 'United States', currencyCode: 'USD' },
  { country: 'Pakistan', currencyCode: 'PKR' },
  { country: 'Canada', currencyCode: 'CAD' },
  { country: 'Qatar', currencyCode: 'QAR' },
  { country: 'Kuwait', currencyCode: 'KWD' },
  { country: 'Oman', currencyCode: 'OMR' },
  { country: 'Bahrain', currencyCode: 'BHD' },
  { country: 'Australia', currencyCode: 'AUD' },
  { country: 'Germany', currencyCode: 'EUR' },
  { country: 'France', currencyCode: 'EUR' },
  { country: 'Italy', currencyCode: 'EUR' },
  { country: 'Spain', currencyCode: 'EUR' },
  { country: 'Netherlands', currencyCode: 'EUR' },
  { country: 'Austria', currencyCode: 'EUR' },
  { country: 'Belgium', currencyCode: 'EUR' },
  { country: 'Finland', currencyCode: 'EUR' },
  { country: 'Greece', currencyCode: 'EUR' },
  { country: 'Ireland', currencyCode: 'EUR' },
  { country: 'Portugal', currencyCode: 'EUR' },
  { country: 'Luxembourg', currencyCode: 'EUR' },
  { country: 'Malta', currencyCode: 'EUR' },
  { country: 'Cyprus', currencyCode: 'EUR' },
  { country: 'Estonia', currencyCode: 'EUR' },
  { country: 'Latvia', currencyCode: 'EUR' },
  { country: 'Lithuania', currencyCode: 'EUR' },
  { country: 'Slovakia', currencyCode: 'EUR' },
  { country: 'Slovenia', currencyCode: 'EUR' },
  { country: 'Croatia', currencyCode: 'EUR' },
  { country: 'Switzerland', currencyCode: 'CHF' },
  { country: 'Norway', currencyCode: 'NOK' },
  { country: 'Sweden', currencyCode: 'SEK' },
  { country: 'Denmark', currencyCode: 'DKK' },
  { country: 'Poland', currencyCode: 'PLN' },
  { country: 'Czech Republic', currencyCode: 'CZK' },
  { country: 'Hungary', currencyCode: 'HUF' },
  { country: 'Romania', currencyCode: 'RON' },
  { country: 'Bulgaria', currencyCode: 'BGN' },
  { country: 'Turkey', currencyCode: 'TRY' },
  { country: 'India', currencyCode: 'INR' },
  { country: 'Bangladesh', currencyCode: 'BDT' },
  { country: 'Sri Lanka', currencyCode: 'LKR' },
  { country: 'Nepal', currencyCode: 'NPR' },
  { country: 'Maldives', currencyCode: 'MVR' },
  { country: 'Afghanistan', currencyCode: 'AFN' },
  { country: 'Malaysia', currencyCode: 'MYR' },
  { country: 'Singapore', currencyCode: 'SGD' },
  { country: 'Indonesia', currencyCode: 'IDR' },
  { country: 'Thailand', currencyCode: 'THB' },
  { country: 'Philippines', currencyCode: 'PHP' },
  { country: 'Vietnam', currencyCode: 'VND' },
  { country: 'Brunei', currencyCode: 'BND' },
  { country: 'Cambodia', currencyCode: 'KHR' },
  { country: 'Japan', currencyCode: 'JPY' },
  { country: 'South Korea', currencyCode: 'KRW' },
  { country: 'China', currencyCode: 'CNY' },
  { country: 'Hong Kong', currencyCode: 'HKD' },
  { country: 'Taiwan', currencyCode: 'TWD' },
  { country: 'New Zealand', currencyCode: 'NZD' },
  { country: 'Egypt', currencyCode: 'EGP' },
  { country: 'Jordan', currencyCode: 'JOD' },
  { country: 'Iraq', currencyCode: 'IQD' },
  { country: 'Lebanon', currencyCode: 'LBP' },
  { country: 'Morocco', currencyCode: 'MAD' },
  { country: 'Tunisia', currencyCode: 'TND' },
  { country: 'Algeria', currencyCode: 'DZD' },
  { country: 'Libya', currencyCode: 'LYD' },
  { country: 'South Africa', currencyCode: 'ZAR' },
  { country: 'Nigeria', currencyCode: 'NGN' },
  { country: 'Kenya', currencyCode: 'KES' },
  { country: 'Ghana', currencyCode: 'GHS' },
  { country: 'Ethiopia', currencyCode: 'ETB' },
  { country: 'Tanzania', currencyCode: 'TZS' },
  { country: 'Uganda', currencyCode: 'UGX' },
  { country: 'Rwanda', currencyCode: 'RWF' },
  { country: 'Senegal', currencyCode: 'XOF' },
  { country: 'Ivory Coast', currencyCode: 'XOF' },
  { country: 'Cameroon', currencyCode: 'XAF' },
  { country: 'Mauritius', currencyCode: 'MUR' },
  { country: 'Brazil', currencyCode: 'BRL' },
  { country: 'Mexico', currencyCode: 'MXN' },
  { country: 'Argentina', currencyCode: 'ARS' },
  { country: 'Chile', currencyCode: 'CLP' },
  { country: 'Colombia', currencyCode: 'COP' },
  { country: 'Peru', currencyCode: 'PEN' },
  { country: 'Uruguay', currencyCode: 'UYU' },
  { country: 'Costa Rica', currencyCode: 'CRC' },
  { country: 'Panama', currencyCode: 'PAB' },
  { country: 'Jamaica', currencyCode: 'JMD' },
  { country: 'Dominican Republic', currencyCode: 'DOP' },
  { country: 'Azerbaijan', currencyCode: 'AZN' },
  { country: 'Georgia', currencyCode: 'GEL' },
  { country: 'Kazakhstan', currencyCode: 'KZT' },
  { country: 'Uzbekistan', currencyCode: 'UZS' },
  { country: 'Kyrgyzstan', currencyCode: 'KGS' },
  { country: 'Tajikistan', currencyCode: 'TJS' },
  { country: 'Ukraine', currencyCode: 'UAH' },
  { country: 'Russia', currencyCode: 'RUB' },
  { country: 'Serbia', currencyCode: 'RSD' },
  { country: 'Albania', currencyCode: 'ALL' },
  { country: 'Iceland', currencyCode: 'ISK' },
  { country: 'Other Country', currencyCode: 'USD' },
];

export const ALL_COUNTRIES = COUNTRY_CURRENCY_ENTRIES.map((e) => e.country);

export const COUNTRY_TO_CURRENCY_CODE: Record<string, string> = Object.fromEntries(
  COUNTRY_CURRENCY_ENTRIES.map((e) => [e.country, e.currencyCode])
);

export function isValidCurrencyCode(code: string | undefined | null): code is string {
  return Boolean(code && CURRENCY_BY_CODE[code.toUpperCase()]);
}

export function getCurrencyOption(code?: string | null): CurrencyOption {
  const upper = (code || 'PKR').toUpperCase();
  return CURRENCY_BY_CODE[upper] || CURRENCY_BY_CODE.PKR;
}

export function getEffectivePkrRate(
  currencyCode: string,
  paymentSettings?: Pick<PaymentSettings, 'prizeCurrencyCode' | 'prizeCurrencyCustomRate'>
): number {
  const option = getCurrencyOption(currencyCode);
  if (
    paymentSettings?.prizeCurrencyCode?.toUpperCase() === option.code &&
    typeof paymentSettings.prizeCurrencyCustomRate === 'number' &&
    paymentSettings.prizeCurrencyCustomRate > 0
  ) {
    return paymentSettings.prizeCurrencyCustomRate;
  }
  return option.pkrPerUnit;
}

export function resolveAdminDefaultCurrencyCode(paymentSettings?: PaymentSettings): string {
  if (!paymentSettings?.prizeCurrencyEnabled) return 'PKR';
  const code = (paymentSettings.prizeCurrencyCode || 'PKR').toUpperCase();
  return CURRENCY_BY_CODE[code] ? code : 'PKR';
}

export function resolveActiveCurrencyCode(
  paymentSettings?: PaymentSettings,
  customerSelectedCode?: string | null
): string {
  if (
    paymentSettings?.showAllCountryCurrencies !== false &&
    customerSelectedCode &&
    isValidCurrencyCode(customerSelectedCode)
  ) {
    return customerSelectedCode.toUpperCase();
  }
  return resolveAdminDefaultCurrencyCode(paymentSettings);
}

export function convertPkrToCurrency(
  amountPkr: number,
  currencyCode: string,
  paymentSettings?: Pick<PaymentSettings, 'prizeCurrencyCode' | 'prizeCurrencyCustomRate'>
): number {
  const safePkr = Number.isFinite(amountPkr) ? amountPkr : 0;
  const code = getCurrencyOption(currencyCode).code;
  if (code === 'PKR') return Math.round(safePkr);
  const rate = getEffectivePkrRate(code, paymentSettings);
  return rate > 0 ? safePkr / rate : safePkr;
}

export function convertCurrencyToPkr(
  amountInCurrency: number,
  currencyCode: string,
  paymentSettings?: Pick<PaymentSettings, 'prizeCurrencyCode' | 'prizeCurrencyCustomRate'>
): number {
  const safeVal = Number.isFinite(amountInCurrency) ? amountInCurrency : 0;
  const code = getCurrencyOption(currencyCode).code;
  if (code === 'PKR') return Math.round(safeVal);
  const rate = getEffectivePkrRate(code, paymentSettings);
  return Math.round(safeVal * rate);
}

export function formatMoneyFromPkr(
  amountPkr: number,
  currencyCode?: string,
  paymentSettings?: Pick<PaymentSettings, 'prizeCurrencyCode' | 'prizeCurrencyCustomRate'>
): string {
  const option = getCurrencyOption(currencyCode);
  if (option.code === 'PKR') {
    const safe = Number.isFinite(amountPkr) ? Math.round(amountPkr) : 0;
    return `PKR ${safe.toLocaleString('en-PK')}`;
  }
  const converted = convertPkrToCurrency(amountPkr, option.code, paymentSettings);
  const decimals = converted >= 1000 ? 0 : option.decimals;
  const formatted = converted.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${option.code} ${formatted}`;
}
