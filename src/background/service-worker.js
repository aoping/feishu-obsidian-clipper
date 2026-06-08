/* service-worker.js (MV3, module) */

const DOC_MATCHES = [
  'https://*.feishu.cn/*', 'https://*.feishu.net/*',
  'https://*.larksuite.com/*', 'https://*.larkoffice.com/*',
  'https://bytedance.larkoffice.com/*'
];

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.create({
      id: 'clip-feishu',
      title: '剪藏此飞书文档到 Obsidian',
      contexts: ['page'],
      documentUrlPatterns: DOC_MATCHES
    });
  } catch (e) {}
});

// Saving needs a user-gesture extension page (File System Access), so both the
// keyboard shortcut and the context menu simply open the action popup.
async function triggerPopup() {
  try {
    await chrome.action.openPopup();   // Chrome 127+
  } catch (e) {
    // Fallback: highlight the action so the user clicks it.
    try {
      await chrome.action.setBadgeText({ text: '●' });
      await chrome.action.setBadgeBackgroundColor({ color: '#7c5cff' });
      setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
    } catch (_) {}
  }
}

chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === 'clip-current-doc') triggerPopup();
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'clip-feishu') triggerPopup();
});
