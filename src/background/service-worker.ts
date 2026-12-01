/**
 * Listens for the keyboard shortcuts defined in manifest.json. Toggles are written to settings
 * (pages pick them up instantly); the snapshot shortcut is forwarded to the active tab.
 */
import { loadSettings, patchSettings } from '../shared/settings';

chrome.commands.onCommand.addListener(async (command) => {
  const s = await loadSettings();
  switch (command) {
    case 'toggle-privacy': await patchSettings({ privacy: !s.privacy }); break;
    case 'toggle-freeze': await patchSettings({ freezeCamera: !s.freezeCamera }); break;
    case 'toggle-screen-freeze': await patchSettings({ screenFreeze: !s.screenFreeze }); break;
    case 'snapshot': {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab?.id !== undefined) chrome.tabs.sendMessage(tab.id, { type: 'snapshot' }).catch(() => {});
      break;
    }
  }
});
