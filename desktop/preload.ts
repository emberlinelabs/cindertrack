// All that the page can ask of this computer. It runs closed off from the page, which only gets these functions; `bridge.ts` checks who asks.
import { contextBridge, ipcRenderer } from 'electron';
import type { Desktop } from '../web/frame/desktop.ts';

const bridge: Desktop = {
  signIn: () => ipcRenderer.invoke('sign-in'),
  notify: (note) => ipcRenderer.invoke('notify', note),
  count: (count) => ipcRenderer.invoke('count', count),
  rings: (on) => ipcRenderer.invoke('rings', on),
  update: (wish) => ipcRenderer.invoke('update', wish),
  openFolder: (path) => ipcRenderer.invoke('open-folder', path),
  openInBrowser: (place) => ipcRenderer.invoke('open-in-browser', place),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
};
contextBridge.exposeInMainWorld('cindertrack', bridge);

// On a Mac the window has no frame of its own: the page leaves a strip free at its top, to hold the window by and for its three buttons.
if (process.platform === 'darwin') {
  let isFull = false;
  const say = () => document.documentElement?.classList.toggle('desktop-strip', !isFull);
  document.addEventListener('readystatechange', say, { once: true });
  ipcRenderer.on('full-screen', (_, full: boolean) => {
    isFull = full;
    say();
  });
}
