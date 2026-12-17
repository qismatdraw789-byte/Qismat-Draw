import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type AppLanguage = 'en' | 'ur';

const STORAGE_KEY = 'qismatdraw_lang';

const TRANSLATIONS = {
  en: {
    // Navigation & Drawer
    'nav.win': 'Win',
    'nav.draws': 'Draws',
    'nav.winners': 'Winners',
    'nav.entries': 'Entries',
    'nav.rules': 'Rules',
    'nav.admin': 'Admin',
    'nav.cart': 'Cart',
    'nav.home': 'Home',
    'nav.wallet': 'Wallet',
    'nav.myWallet': 'My Wallet',
    'nav.profile': 'Profile',
    'nav.language': 'Language',
    'nav.rulesLegal': 'Rules & Legal',
    'nav.supportFaq': 'Support & FAQ',
    'nav.about': 'About',
    'nav.signIn': 'Sign In',
    'nav.login': 'Login',
    'nav.register': 'Register',
    'nav.signOut': 'Sign Out',
    'nav.update': 'Update',

    // Home Campaigns
    'home.activeCampaigns': 'Active Campaigns',
    'home.ticketsStartingFrom': 'Tickets starting from',
    'home.drawAutoAnnounced':
      'When all tickets for a campaign finish, the draw is automatically announced for 1 week later (next week).',
    'home.catalogSlow':
      'Campaign feed is taking longer than expected to load on this connection.',
    'home.retryConnection': 'Retry Connection',
    'home.category.All': 'All',
    'home.category.Cash': 'Cash',
    'home.category.Cash Prize': 'Cash Prize',
    'home.category.Electronics': 'Electronics',
    'home.category.Vehicles': 'Vehicles',
    'home.category.Gold': 'Gold',
    'home.category.Lifestyle': 'Lifestyle',

    // Prize Card
    'prize.sold': 'SOLD',
    'prize.available': 'AVAILABLE',
    'prize.outOf': 'Out of',
    'prize.max': 'Max',
    'prize.perUser': '/user',
    'prize.win': 'WIN',
    'prize.winner': 'WINNER',
    'prize.winnerAnnounced': 'WINNER ANNOUNCED',
    'prize.soldOutCountdown': 'SOLD OUT · DRAW COUNTDOWN',
    'prize.ticketsToBuy': 'Tickets to Buy',
    'prize.each': 'each',
    'prize.total': 'Total',
    'prize.buy': 'BUY',
    'prize.ticket': 'TICKET',
    'prize.tickets': 'TICKETS',
    'prize.officialWinner': 'Official Prize Winner',
    'prize.winnerName': 'Winner Name',
    'prize.ticketNo': 'Ticket No.',
    'prize.viewResult': 'WINNER ANNOUNCED · VIEW RESULT',
    'prize.viewNextDayDraw': 'ALL TICKETS SOLD · VIEW NEXT-WEEK DRAW',
    'prize.announced': 'Announced',
    'prize.drawCompleted': 'Draw Completed',
    'prize.drawDate': 'Draw Date',
    'prize.nextCalendarDay': '1 Week After 100% Sellout',
    'prize.campaignId': 'Campaign ID',

    // About Modal
    'about.badge': 'About Application',
    'about.title': 'QismatDraw Mobile App',
    'about.installedVersion': 'Installed App Version',
    'about.latestRelease': 'Latest Release',
    'about.checking': 'Checking...',
    'about.new': 'NEW',
    'about.upToDate': 'Up to date',
    'about.platform': 'Platform',
    'about.androidNative': 'Android Native App',
    'about.mobileWebApk': 'Mobile Web / Android APK',
    'about.iosNative': 'iOS Native App (iPhone / iPad)',
    'about.iosWebProfile': 'iOS App (Safari / Profile)',
    'about.supportedOs': 'OS Compatibility',
    'about.newVersionAvailable': 'New Version Available',
    'about.updateAppNow': 'Update App Now',
    'about.downloadingApk': 'Downloading Verified APK...',
    'about.downloadingIos': 'Downloading iOS App Profile...',
    'about.downloadingCurrent': 'Downloading Current Version...',
    'about.downloadCurrentVersion': 'Download Current Version',
    'about.updateSafeNote':
      'Tap once to automatically start downloading the APK update. Your account, tickets, and wallet balance stay safe.',
    'about.iosSafeNote':
      'Tap once to install or refresh the QismatDraw iOS app profile. Your account, tickets, and wallet balance stay safe.',
    'about.appUpToDateTitle': 'Your QismatDraw app is up to date',
    'about.runningVersion': 'Running version',
    'about.verifiedJustNow': 'Verified just now',
    'about.checkForUpdates': 'Check for Updates',
    'about.support': 'Support',
    'about.openDownloadNewTab': 'Open Download Page in New Tab',

    // Checkout Modal
    'checkout.title': 'QismatDraw Checkout',
    'checkout.orderConfirmed': 'Order Confirmed',
    'checkout.completePayment': 'Complete Payment',
    'checkout.verifiedReceipt': 'Verified Receipt',
    'checkout.secureCheckout': 'Safepay Secure Checkout',
    'checkout.paymentMethod': 'Payment Method',
    'checkout.autoVerify': 'Auto-Verify',
    'checkout.ticketSingular': 'Ticket',
    'checkout.ticketPlural': 'Tickets',
    'checkout.walletTitle': 'QismatDraw Wallet Balance',
    'checkout.walletSubtitle': 'Instant ticket confirmation · Zero fees',
    'checkout.availableWallet': 'Available Wallet Balance',
    'checkout.orderTotal': 'Order Total',
    'checkout.balanceAfter': 'Balance After Payment',
    'checkout.shortfallNeeded': 'Shortfall Needed',
    'checkout.confirmAndPay': 'Confirm & Pay',
    'checkout.payWallet': 'Pay Wallet',
    'checkout.payNow': 'Pay Now',
    'checkout.submit': 'Submit',
    'checkout.confirming': 'Confirming...',
    'checkout.opening': 'Opening...',
    'checkout.payWithWallet': 'Pay with Wallet Balance',
    'checkout.switchManual': 'Switch to Manual Transfer',
    'checkout.method.card': 'Card Payment',
    'checkout.method.google_pay': 'Google Pay',
    'checkout.method.jazzcash': 'JazzCash',
    'checkout.method.easypaisa': 'Easypaisa',
    'checkout.method.raast': 'Raast',
    'checkout.method.wallet': 'Wallet Balance',
    'checkout.method.bank_transfer': 'Bank Transfer',
    'checkout.method.cashmaal': 'CashMaal',
    'checkout.method.volzix': 'Volzix',
    'checkout.methodSub.card': 'Visa · Mastercard',
    'checkout.methodSub.google_pay': 'Fast Digital Pay',
    'checkout.methodSub.jazzcash': 'Mobile Wallet',
    'checkout.methodSub.easypaisa': 'Mobile Wallet',
    'checkout.methodSub.raast': 'Instant SBP Pay',
    'checkout.methodSub.wallet': 'QismatDraw PKR',
    'checkout.methodSub.bank_transfer': 'Pakistani Bank IBFT',
    'checkout.methodSub.cashmaal': 'Instant CashMaal PKR',
    'checkout.methodSub.volzix': 'Volzix Digital Gateway',

    // Dashboard & Profile
    'dash.participantAccount': 'Participant Account',
    'dash.welcome': 'Welcome',
    'dash.entries': 'Entries',
    'dash.wallet': 'Wallet',
    'dash.payments': 'Payments',
    'dash.upcomingDraws': 'Upcoming Draws',
    'dash.winnings': 'Winnings',
    'dash.alerts': 'Alerts',
    'dash.profile': 'Profile',
    'dash.walletBalance': 'Wallet Balance',
    'dash.confirmedTickets': 'Confirmed Tickets',
    'dash.personalProfile': 'Personal Profile & Delivery Information',
    'dash.fullName': 'Full Name',
    'dash.callingNumber': 'Calling Number — All Countries (For Winner Calls)',
    'dash.city': 'City',
    'dash.verifiedEmail': 'Verified Email',
    'dash.accountLoginMethod': 'Account Login Method',
    'dash.deliveryAddress': 'Prize Delivery Address',
    'dash.saveProfile': 'Save Profile',
    'dash.saving': 'Saving...',

    // Auth
    'auth.rememberMe': 'Remember me',

    // Footer
    'footer.pricesIn': 'Prices in',
    'footer.globalCards': 'Global Card Payments Accepted',
    'footer.rulesRefund': 'Rules & Refund Policy',
    'footer.mobileAppDownload': 'Mobile App Download',
    'footer.customerSupport': 'Customer Support:',
    'footer.shareWebsite': 'Share Website',
    'footer.shareApp': 'Share Mobile App',
    'footer.webTab': 'Website',
    'footer.appTab': 'Mobile App',
    'footer.copyLink': 'Copy Link',
    'footer.copied': 'Link Copied!',
    'footer.whatsappShare': 'WhatsApp',
    'footer.shareTagline': 'Invite friends & share QismatDraw website',
    'footer.shareAppTagline': 'Share Android & iOS mobile app download link',

    // Main Page App Download Strip
    'download.for': 'DOWNLOAD FOR',
    'download.android': 'Android',
    'download.ios': 'iOS',
    'download.downloadingAndroid': 'Downloading Android APK...',
    'download.downloadingIos': 'Downloading iOS App Profile...',
    'download.androidReady': 'Android APK download started — open the file to install.',
    'download.androidStepTitle': 'Complete Android Installation (2 Easy Ways)',
    'download.androidStep1':
      '1. Wait for the APK to save to Downloads, then tap Open (or open from Files / Chrome Downloads).',
    'download.androidStep2':
      '2. If Android asks, tap Settings → Allow from this source, then tap Install.',
    'download.androidOrPwa':
      'Or install directly with zero warning: tap Chrome menu (⋮) → Install app.',
    'download.androidInstantInstall': 'Install App Directly',
    'download.androidSecurityNote':
      'Android security always requires tapping Allow & Install once when installing an APK from a browser.',
    'download.androidRetryApk': 'Download APK Again',
    'download.iosReady':
      'iOS profile prompt opened — tap Allow, then Close, then open iPhone Settings → Profile Downloaded → Install.',
    'download.iosReturnedReady':
      'Profile downloaded! Open iPhone Settings → Profile Downloaded (near the top) → Install to add QismatDraw to your Home Screen.',
    'download.iosStepTitle': 'Complete iPhone Installation (2 Easy Ways)',
    'download.iosStep1': '1. Tap Allow on the popup, then tap Close when it says Profile Downloaded.',
    'download.iosStep2': '2. Open iPhone Settings → tap Profile Downloaded at the top → tap Install.',
    'download.iosOrShare': 'Or install directly without Settings: tap Safari Share → Add to Home Screen → Add.',
    'download.iosSecurityNote':
      'Apple iOS security always requires tapping Allow & Install (websites cannot silently auto-install on iPhone).',
    'download.iosRetryProfile': 'Download Profile Again',
    'download.saveNow': 'Save File Now',
    'download.openDownloadTab': 'Open Download Page in New Tab',
    'download.openApplication': 'Open Application',
    'download.downloadAgain': 'Download Again',
    'download.androidApp': 'ANDROID APP',
    'download.iosApp': 'IOS APP',
    'download.openFallbackMsg':
      'Tap the QismatDraw icon on your home screen to launch the app, or tap Download Again to reinstall.',
    'download.iosWebclipOpenMsg':
      'QismatDraw is installed on your iPhone Home Screen — tap the QismatDraw icon on your Home Screen to open it, or tap Download Again to reinstall.',
  },
  ur: {
    // Navigation & Drawer
    'nav.win': 'جیتیں',
    'nav.draws': 'قرعہ اندازی',
    'nav.winners': 'فاتحین',
    'nav.entries': 'ٹکٹس',
    'nav.rules': 'قوانین',
    'nav.admin': 'ایڈمن',
    'nav.cart': 'کارٹ',
    'nav.home': 'ہوم',
    'nav.wallet': 'والٹ',
    'nav.myWallet': 'میرا والٹ',
    'nav.profile': 'پروفائل',
    'nav.language': 'زبان',
    'nav.rulesLegal': 'قوانین اور شرائط',
    'nav.supportFaq': 'مدد اور سوالات',
    'nav.about': 'ایپ کے بارے میں',
    'nav.signIn': 'لاگ ان',
    'nav.login': 'لاگ ان',
    'nav.register': 'رجسٹر',
    'nav.signOut': 'لاگ آؤٹ',
    'nav.update': 'اپ ڈیٹ',

    // Home Campaigns
    'home.activeCampaigns': 'جاری مہمات',
    'home.ticketsStartingFrom': 'ٹکٹس کی شروعات',
    'home.drawAutoAnnounced':
      'جب کسی مہم کے تمام ٹکٹس فروخت ہو جائیں تو قرعہ اندازی خودکار طور پر 1 ہفتے بعد (اگلے ہفتے) مقرر ہو جاتی ہے۔',
    'home.catalogSlow':
      'اس کنکشن پر مہمات لوڈ ہونے میں معمول سے زیادہ وقت لگ رہا ہے۔',
    'home.retryConnection': 'دوبارہ کوشش کریں',
    'home.category.All': 'سب',
    'home.category.Cash': 'نقد انعام',
    'home.category.Cash Prize': 'نقد انعام',
    'home.category.Electronics': 'الیکٹرانکس',
    'home.category.Vehicles': 'گاڑیاں',
    'home.category.Gold': 'سونا',
    'home.category.Lifestyle': 'لائف اسٹائل',

    // Prize Card
    'prize.sold': 'فروخت',
    'prize.available': 'دستیاب',
    'prize.outOf': 'کل',
    'prize.max': 'حد',
    'prize.perUser': '/صارف',
    'prize.win': 'جیتیں',
    'prize.winner': 'فاتح',
    'prize.winnerAnnounced': 'فاتح کا اعلان ہو گیا',
    'prize.soldOutCountdown': 'ٹکٹس ختم · قرعہ اندازی کاؤنٹ ڈاؤن',
    'prize.ticketsToBuy': 'ٹکٹ خریدیں',
    'prize.each': 'فی ٹکٹ',
    'prize.total': 'کل',
    'prize.buy': 'خریدیں',
    'prize.ticket': 'ٹکٹ',
    'prize.tickets': 'ٹکٹس',
    'prize.officialWinner': 'آفیشل انعام فاتح',
    'prize.winnerName': 'فاتح کا نام',
    'prize.ticketNo': 'ٹکٹ نمبر',
    'prize.viewResult': 'فاتح کا اعلان · نتیجہ دیکھیں',
    'prize.viewNextDayDraw': 'تمام ٹکٹس فروخت · اگلے ہفتے کی قرعہ اندازی دیکھیں',
    'prize.announced': 'اعلان',
    'prize.drawCompleted': 'قرعہ اندازی مکمل',
    'prize.drawDate': 'قرعہ اندازی کی تاریخ',
    'prize.nextCalendarDay': '100% فروخت کے 1 ہفتے بعد',
    'prize.campaignId': 'مہم آئی ڈی',

    // About Modal
    'about.badge': 'ایپلی کیشن کی تفصیل',
    'about.title': 'قسمت ڈرا موبائل ایپ',
    'about.installedVersion': 'انسٹال شدہ ورژن',
    'about.latestRelease': 'تازہ ترین ورژن',
    'about.checking': 'چیک ہو رہا ہے...',
    'about.new': 'نیا',
    'about.upToDate': 'اپ ٹو ڈیٹ',
    'about.platform': 'پلیٹ فارم',
    'about.androidNative': 'اینڈرائیڈ ایپ',
    'about.mobileWebApk': 'موبائل ویب / اینڈرائیڈ APK',
    'about.iosNative': 'iOS ایپ (آئی فون / آئی پیڈ)',
    'about.iosWebProfile': 'iOS ایپ (سفاری / پروفائل)',
    'about.supportedOs': 'سپورٹ شدہ سسٹم',
    'about.newVersionAvailable': 'نیا ورژن دستیاب ہے',
    'about.updateAppNow': 'ابھی اپ ڈیٹ کریں',
    'about.downloadingApk': 'APK ڈاؤن لوڈ ہو رہی ہے...',
    'about.downloadingIos': 'iOS ایپ پروفائل ڈاؤن لوڈ ہو رہا ہے...',
    'about.downloadingCurrent': 'موجودہ ورژن ڈاؤن لوڈ ہو رہا ہے...',
    'about.downloadCurrentVersion': 'موجودہ ورژن ڈاؤن لوڈ کریں',
    'about.updateSafeNote':
      'APK اپ ڈیٹ خودکار طور پر ڈاؤن لوڈ کرنے کے لیے ایک بار ٹیپ کریں۔ آپ کا اکاؤنٹ، ٹکٹس اور والٹ بیلنس محفوظ رہیں گے۔',
    'about.iosSafeNote':
      'قسمت ڈرا iOS ایپ پروفائل انسٹال یا اپ ڈیٹ کرنے کے لیے ایک بار ٹیپ کریں۔ آپ کا اکاؤنٹ، ٹکٹس اور والٹ بیلنس محفوظ رہیں گے۔',
    'about.appUpToDateTitle': 'آپ کی قسمت ڈرا ایپ اپ ٹو ڈیٹ ہے',
    'about.runningVersion': 'موجودہ ورژن',
    'about.verifiedJustNow': 'ابھی تصدیق ہوئی',
    'about.checkForUpdates': 'اپ ڈیٹ چیک کریں',
    'about.support': 'مدد',
    'about.openDownloadNewTab': 'نئے ٹیب میں ڈاؤن لوڈ پیج کھولیں',

    // Checkout Modal
    'checkout.title': 'قسمت ڈرا چیک آؤٹ',
    'checkout.orderConfirmed': 'آرڈر کی تصدیق ہو گئی',
    'checkout.completePayment': 'ادائیگی مکمل کریں',
    'checkout.verifiedReceipt': 'تصدیق شدہ رسید',
    'checkout.secureCheckout': 'سیف پے محفوظ چیک آؤٹ',
    'checkout.paymentMethod': 'ادائیگی کا طریقہ',
    'checkout.autoVerify': 'خودکار تصدیق',
    'checkout.ticketSingular': 'ٹکٹ',
    'checkout.ticketPlural': 'ٹکٹس',
    'checkout.walletTitle': 'قسمت ڈرا والٹ بیلنس',
    'checkout.walletSubtitle': 'فوری ٹکٹ کی تصدیق · کوئی فیس نہیں',
    'checkout.availableWallet': 'دستیاب والٹ بیلنس',
    'checkout.orderTotal': 'کل رقم',
    'checkout.balanceAfter': 'ادائیگی کے بعد بیلنس',
    'checkout.shortfallNeeded': 'مزید درکار رقم',
    'checkout.confirmAndPay': 'تصدیق اور ادائیگی',
    'checkout.payWallet': 'والٹ سے ادائیگی',
    'checkout.payNow': 'ابھی ادائیگی کریں',
    'checkout.submit': 'جمع کروائیں',
    'checkout.confirming': 'تصدیق ہو رہی ہے...',
    'checkout.opening': 'کھل رہا ہے...',
    'checkout.payWithWallet': 'والٹ بیلنس سے ادائیگی کریں',
    'checkout.switchManual': 'مینوئل ٹرانسفر پر جائیں',
    'checkout.method.card': 'کارڈ ادائیگی',
    'checkout.method.google_pay': 'گوگل پے',
    'checkout.method.jazzcash': 'جیز کیش',
    'checkout.method.easypaisa': 'ایزی پیسہ',
    'checkout.method.raast': 'راست',
    'checkout.method.wallet': 'والٹ بیلنس',
    'checkout.method.bank_transfer': 'بینک ٹرانسفر',
    'checkout.method.cashmaal': 'کیش مال (CashMaal)',
    'checkout.method.volzix': 'وولزکس (Volzix)',
    'checkout.methodSub.card': 'ویزا · ماسٹر کارڈ',
    'checkout.methodSub.google_pay': 'تیز ڈیجیٹل ادائیگی',
    'checkout.methodSub.jazzcash': 'موبائل والٹ',
    'checkout.methodSub.easypaisa': 'موبائل والٹ',
    'checkout.methodSub.raast': 'فوری SBP ادائیگی',
    'checkout.methodSub.wallet': 'قسمت ڈرا PKR',
    'checkout.methodSub.bank_transfer': 'پاکستانی بینک IBFT',
    'checkout.methodSub.cashmaal': 'کیش مال فوری ادائیگی',
    'checkout.methodSub.volzix': 'وولزکس ڈیجیٹل گیٹ وے',

    // Dashboard & Profile
    'dash.participantAccount': 'صارف اکاؤنٹ',
    'dash.welcome': 'خوش آمدید',
    'dash.entries': 'ٹکٹس',
    'dash.wallet': 'والٹ',
    'dash.payments': 'ادائیگیاں',
    'dash.upcomingDraws': 'آنے والی قرعہ اندازی',
    'dash.winnings': 'انعامات',
    'dash.alerts': 'اطلاعات',
    'dash.profile': 'پروفائل',
    'dash.walletBalance': 'والٹ بیلنس',
    'dash.confirmedTickets': 'تصدیق شدہ ٹکٹس',
    'dash.personalProfile': 'ذاتی پروفائل اور ڈیلیوری معلومات',
    'dash.fullName': 'پورا نام',
    'dash.callingNumber': 'کالنگ نمبر — تمام ممالک (فاتح کال کے لیے)',
    'dash.city': 'شہر',
    'dash.verifiedEmail': 'تصدیق شدہ ای میل',
    'dash.accountLoginMethod': 'لاگ ان کا طریقہ',
    'dash.deliveryAddress': 'انعام کی ڈیلیوری کا پتہ',
    'dash.saveProfile': 'پروفائل محفوظ کریں',
    'dash.saving': 'محفوظ ہو رہا ہے...',

    // Auth
    'auth.rememberMe': 'مجھے یاد رکھیں',

    // Footer
    'footer.pricesIn': 'قیمتیں',
    'footer.globalCards': 'عالمی کارڈ ادائیگیاں قبول ہیں',
    'footer.rulesRefund': 'قوانین اور ریفنڈ پالیسی',
    'footer.mobileAppDownload': 'موبائل ایپ ڈاؤن لوڈ',
    'footer.customerSupport': 'کسٹمر سپورٹ:',
    'footer.shareWebsite': 'ویب سائٹ شیئر کریں',
    'footer.shareApp': 'موبائل ایپ شیئر کریں',
    'footer.webTab': 'ویب سائٹ',
    'footer.appTab': 'موبائل ایپ',
    'footer.copyLink': 'لنک کاپی کریں',
    'footer.copied': 'لنک کاپی ہو گیا!',
    'footer.whatsappShare': 'واٹس ایپ',
    'footer.shareTagline': 'دوستوں کو دعوت دیں اور قسمت ڈرا ویب سائٹ شیئر کریں',
    'footer.shareAppTagline': 'اینڈرائیڈ اور iOS موبائل ایپ ڈاؤن لوڈ لنک شیئر کریں',

    // Main Page App Download Strip
    'download.for': 'ڈاؤن لوڈ کریں',
    'download.android': 'Android',
    'download.ios': 'iOS',
    'download.downloadingAndroid': 'اینڈرائیڈ APK ڈاؤن لوڈ ہو رہی ہے...',
    'download.downloadingIos': 'iOS ایپ پروفائل ڈاؤن لوڈ ہو رہا ہے...',
    'download.androidReady': 'اینڈرائیڈ APK ڈاؤن لوڈ شروع ہو گیا — انسٹال کرنے کے لیے فائل کھولیں۔',
    'download.androidStepTitle': 'اینڈرائیڈ انسٹالیشن مکمل کریں (2 آسان طریقے)',
    'download.androidStep1':
      '1. Downloads میں APK محفوظ ہونے کا انتظار کریں، پھر Open پر ٹیپ کریں (یا Files / Chrome Downloads سے کھولیں)۔',
    'download.androidStep2':
      '2. اگر اینڈرائیڈ پوچھے تو Settings → Allow from this source آن کریں، پھر Install پر ٹیپ کریں۔',
    'download.androidOrPwa':
      'یا بغیر کسی وارننگ کے فوری انسٹال کریں: Chrome مینو (⋮) → Install app پر ٹیپ کریں۔',
    'download.androidInstantInstall': 'فوری ایپ انسٹال کریں',
    'download.androidSecurityNote':
      'اینڈرائیڈ سیکیورٹی کی وجہ سے براؤزر سے APK انسٹال کرتے وقت ایک بار Allow اور Install پر ٹیپ کرنا ضروری ہے۔',
    'download.androidRetryApk': 'APK دوبارہ ڈاؤن لوڈ کریں',
    'download.iosReady':
      'iOS پروفائل پاپ اپ کھل گیا — Allow اور Close پر ٹیپ کریں، پھر iPhone Settings → Profile Downloaded → Install کھولیں۔',
    'download.iosReturnedReady':
      'پروفائل ڈاؤن لوڈ ہو گیا! ہوم اسکرین پر ایپ لگانے کے لیے iPhone Settings → Profile Downloaded → Install کھولیں۔',
    'download.iosStepTitle': 'آئی فون انسٹالیشن مکمل کریں (2 آسان طریقے)',
    'download.iosStep1': '1. پاپ اپ پر Allow پر ٹیپ کریں، پھر Profile Downloaded پر Close دبائیں۔',
    'download.iosStep2': '2. iPhone Settings کھولیں → اوپر Profile Downloaded پر ٹیپ کریں → Install دبائیں۔',
    'download.iosOrShare': 'یا بغیر Settings کے انسٹال کریں: سفاری Share → Add to Home Screen → Add۔',
    'download.iosSecurityNote':
      'Apple iOS سیکیورٹی کی وجہ سے Allow اور Install پر خود ٹیپ کرنا ضروری ہے (ویب سائٹ خودکار انسٹال نہیں کر سکتی)۔',
    'download.iosRetryProfile': 'پروفائل دوبارہ ڈاؤن لوڈ کریں',
    'download.saveNow': 'ابھی فائل محفوظ کریں',
    'download.openDownloadTab': 'نئے ٹیب میں ڈاؤن لوڈ پیج کھولیں',
    'download.openApplication': 'ایپلیکیشن کھولیں',
    'download.downloadAgain': 'دوبارہ ڈاؤن لوڈ کریں',
    'download.androidApp': 'اینڈرائیڈ ایپ',
    'download.iosApp': 'iOS ایپ',
    'download.openFallbackMsg':
      'ایپ کھولنے کے لیے اپنی ہوم اسکرین پر QismatDraw آئیکن پر ٹیپ کریں، یا دوبارہ انسٹال کرنے کے لیے دوبارہ ڈاؤن لوڈ کریں۔',
    'download.iosWebclipOpenMsg':
      'QismatDraw آپ کے آئی فون کی ہوم اسکرین پر انسٹال ہے — کھولنے کے لیے ہوم اسکرین آئیکن پر ٹیپ کریں، یا دوبارہ ڈاؤن لوڈ کریں۔',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.en;

interface LanguageContextValue {
  lang: AppLanguage;
  isUrdu: boolean;
  setLang: (next: AppLanguage) => void;
  toggleLang: () => void;
  t: (key: TranslationKey) => string;
  translateCategory: (category: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'ur' || saved === 'en') return saved;
  } catch {
    // Ignore storage access errors in restricted webviews
  }
  return 'en';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(readInitialLanguage);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // Ignore storage access errors
    }
  }, [lang]);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next === 'ur' ? 'ur' : 'en');
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => (prev === 'ur' ? 'en' : 'ur'));
  }, []);

  const t = useCallback(
    (key: TranslationKey): string => {
      return TRANSLATIONS[lang][key] ?? TRANSLATIONS.en[key];
    },
    [lang]
  );

  const translateCategory = useCallback(
    (category: string): string => {
      const lookup = `home.category.${category}` as TranslationKey;
      if (lookup in TRANSLATIONS[lang]) {
        return TRANSLATIONS[lang][lookup];
      }
      return category;
    },
    [lang]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      isUrdu: lang === 'ur',
      setLang,
      toggleLang,
      t,
      translateCategory,
    }),
    [lang, setLang, toggleLang, t, translateCategory]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: 'en',
      isUrdu: false,
      setLang: () => {},
      toggleLang: () => {},
      t: (key) => TRANSLATIONS.en[key],
      translateCategory: (category) => category,
    };
  }
  return ctx;
}
