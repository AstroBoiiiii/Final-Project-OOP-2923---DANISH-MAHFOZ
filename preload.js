/* ===== BEAUTIFY - PRELOAD BRIDGE =====
 * The only doorway between renderer and main. Every method below maps to one
 * named IPC channel. There is no generic `invoke` — a renderer cannot reach a
 * channel that is not spelled out here (CLAUDE.md §3).
 */

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (payload) => ipcRenderer.invoke(channel, payload);

/* ===== AI ===== */
contextBridge.exposeInMainWorld('beautify', {
    analyzeFace: call('gemini:analyzeFace'),
    chat: call('gemini:chat'),
    scoreProducts: call('gemini:scoreProducts'),
    reviewMakeup: call('gemini:reviewMakeup'),
    titleChat: call('gemini:titleChat')
});

/* ===== LOCAL STORE ===== */
contextBridge.exposeInMainWorld('beautifyStore', {
    readProfile: call('store:readProfile'),
    writeProfile: call('store:writeProfile'),
    saveScan: call('store:saveScan'),
    readFaces: call('store:readFaces'),
    deleteFaces: call('store:deleteFaces'),
    listChats: call('store:listChats'),
    readChat: call('store:readChat'),
    writeChat: call('store:writeChat'),
    deleteChat: call('store:deleteChat'),
    readWardrobe: call('store:readWardrobe'),
    writeWardrobe: call('store:writeWardrobe'),
    deleteAllData: call('store:deleteAllData')
});

/* ===== APP ===== */
contextBridge.exposeInMainWorld('beautifyApp', {
    info: call('app:info'),
    openDataFolder: call('app:openDataFolder'),
    openExternal: call('app:openExternal')
});
