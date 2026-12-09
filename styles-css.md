* { -webkit-tap-highlight-color: transparent; }

body { background-color: #090d16; color: #f8fafc; font-family: 'Lato', system-ui, sans-serif; overscroll-behavior-y: none; -webkit-font-smoothing: antialiased; padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom); }

h1, h2, h3, h4, .font-display { font-family: 'Lato', system-ui, sans-serif; }

.glass-card { background: linear-gradient(180deg, rgba(24, 33, 50, 0.85) 0%, rgba(17, 24, 39, 0.95) 100%); border: 1px solid rgba(255, 255, 255, 0.07); box-shadow: 0 8px 24px -6px rgba(0, 0, 0, 0.45); }

.subtle-border { border-color: rgba(255, 255, 255, 0.07); }

.no-scrollbar::-webkit-scrollbar { display: none; }

.no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }

@keyframes slideUp { from { transform: translateY(100%); opacity: 0; } to { transform: translateY(0); opacity: 1; } }

.slide-up { animation: slideUp 0.24s cubic-bezier(0.16, 1, 0.3, 1) forwards; }

@keyframes fadeIn { from { opacity: 0; transform: scale(0.98); } to { opacity: 1; transform: scale(1); } }

.fade-in { animation: fadeIn 0.18s ease-out forwards; }