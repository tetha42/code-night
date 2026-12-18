// bootstrap.js — Uygulama bağımlılıklarını kurar: API engine, tercihler, ortak UI (ctx.api / ctx.ui).
// main.js yalnız yönlendirme ve ekran çizimiyle ilgilenir.

import { createApiEngine } from '../api-engine/index.js';
import { getSharedAssetCache } from '../storage/shared-assets.js';
import { createPreferences } from '../storage/preferences.js';
import { uiHelpers } from './ui-helpers.js';
import { createStatusDialog } from './status-dialog.js';
import { demoBildirimiGoster } from './demo-banner.js';

export const preferences = createPreferences();

export const api = createApiEngine({
  mode: 'auto',
  assetCache: getSharedAssetCache(),
  // Yerel sürücü seçilirse (sunucu yok) uyarı şeridi gösterilir
  onDriverSelected: (name) => {
    if (name === 'local') {
      demoBildirimiGoster(async () => { await api.resetLocalData(); location.reload(); });
    }
  },
});

export const baseUi = {
  ...uiHelpers,
  openStatusDialog: createStatusDialog({ api, preferences }),
};
