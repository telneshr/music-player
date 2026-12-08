// The mini player in the language chosen in telnes (kept in this app's storage by the main window).
I18N.watch(document);
try { I18N.setLang(localStorage.getItem('lang') || 'en'); } catch { /* (no storage) */ }
