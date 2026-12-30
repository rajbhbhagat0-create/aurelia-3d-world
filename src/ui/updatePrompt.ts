import { registerSW } from 'virtual:pwa-register';

/**
 * Registers the PWA Service Worker with prompt-based OTA updates.
 * Whenever a new version is pushed to GitHub and deployed, displays a sleek glassmorphic
 * "New Game Update Available — Tap to Update" popup that calls updateServiceWorker(true).
 */
export function setupPwaUpdatePrompt(container: HTMLElement): void {
  if (!('serviceWorker' in navigator)) return;

  const toast = document.createElement('div');
  toast.className = 'pwa-update-toast hidden';
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <span class="pwa-dot" aria-hidden="true"></span>
    <span class="pwa-msg">New Update Available — Tap to Refresh</span>
    <button type="button" class="pwa-update-btn">Update</button>
    <button type="button" class="pwa-dismiss-btn" aria-label="Dismiss update notification">×</button>
  `;
  container.appendChild(toast);

  const updateBtn = toast.querySelector('.pwa-update-btn') as HTMLButtonElement;
  const dismissBtn = toast.querySelector('.pwa-dismiss-btn') as HTMLButtonElement;

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      toast.classList.remove('hidden');
    },
    onOfflineReady() {
      console.info('[AURELIA PWA] App shell ready for offline play.');
    },
  });

  // Clicking the message or Update button triggers seamless OTA reload
  const applyUpdate = () => {
    updateBtn.textContent = 'Updating...';
    updateBtn.disabled = true;
    void updateSW(true);
  };

  updateBtn.addEventListener('click', applyUpdate);
  toast.querySelector('.pwa-msg')?.addEventListener('click', applyUpdate);
  dismissBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toast.classList.add('hidden');
  });
}
