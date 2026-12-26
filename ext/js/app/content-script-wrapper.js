/*
 * Copyright (C) 2023-2025  Yomitan Authors
 * Copyright (C) 2019-2022  Yomichan Authors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

(async () => {
    // Firefox crashes the whole tab when a frame navigates away while import() is loading its modules
    // (JS::FinishLoadingImportedModuleFailed, seen in 148 and 151). An empty frame usually does navigate:
    // ours always goes on to popup.html, so it is left alone; others get time to settle. The timer
    // dies with the empty document, so nothing starts in a frame that has moved on.
    if (window !== window.top && location.href === 'about:blank') {
        let isPopup = false;
        try {
            isPopup = window.frameElement?.classList.contains('yomitan-popup') === true;
        } catch (e) {
            // NOP
        }
        if (isPopup) { return; }
        await new Promise((resolve) => { setTimeout(resolve, 500); });
    }

    const src = chrome.runtime.getURL('js/app/content-script-main.js');
    // eslint-disable-next-line no-unsanitized/method
    await import(src);
})();
